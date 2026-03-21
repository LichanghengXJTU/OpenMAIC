import { createLogger } from '@/lib/logger';
import {
  markResearchJobFailed,
  markResearchJobRunning,
  markResearchJobSucceeded,
  readResearchJob,
} from '@/lib/server/research-job-store';
import {
  runPreparedResearchPlanJob,
  type PreparedResearchPlanExecution,
} from '@/lib/research/run-plan-service';

const log = createLogger('ResearchJobRunner');
const runningJobs = new Map<string, Promise<void>>();

export function runResearchPlanJob(
  jobId: string,
  execution: PreparedResearchPlanExecution,
): Promise<void> {
  const existing = runningJobs.get(jobId);
  if (existing) {
    return existing;
  }

  const jobPromise = (async () => {
    try {
      await markResearchJobRunning(jobId, {
        phase: 'running',
        message:
          execution.language === 'zh-CN'
            ? '研究工作流已开始执行。'
            : 'The research workflow has started.',
      });
      const result = await runPreparedResearchPlanJob(execution, jobId);
      const latest = await readResearchJob(jobId);
      if (latest?.job.status === 'cancelled') {
        return;
      }
      await markResearchJobSucceeded(jobId, {
        result: {
          plan: result.plan,
          taskRuns: result.taskRuns,
          workspacePatch: result.workspacePatch,
          researchContext: result.researchContext,
        },
        resultSummary:
          result.taskRuns.find((run) => run.summary)?.summary ||
          (execution.language === 'zh-CN'
            ? '研究工作流已完成。'
            : 'The research workflow completed.'),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.error(`research job ${jobId} failed:`, error);
      const latest = await readResearchJob(jobId);
      if (latest?.job.status === 'cancelled') {
        return;
      }
      await markResearchJobFailed(jobId, message);
    } finally {
      runningJobs.delete(jobId);
    }
  })();

  runningJobs.set(jobId, jobPromise);
  return jobPromise;
}
