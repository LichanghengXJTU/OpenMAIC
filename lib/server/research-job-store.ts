import { promises as fs } from 'node:fs';
import path from 'node:path';
import type {
  ResearchExecutionMode,
  ResearchExecutionProvider,
  ResearchJob,
  ResearchPlanIntent,
  ResearchWorkflowPlan,
  ResearchWorkflowRun,
  ResearchWorkspacePatch,
} from '@/lib/types/generation';
import { writeJsonFileAtomic } from '@/lib/server/classroom-storage';

const RESEARCH_JOBS_DIR = path.join(process.cwd(), 'data', 'research-jobs');
const STALE_JOB_TIMEOUT_MS = 30 * 60 * 1000;

export interface ResearchJobRecord {
  job: ResearchJob;
  result?: {
    plan?: ResearchWorkflowPlan;
    taskRuns?: ResearchWorkflowRun[];
    workspacePatch?: ResearchWorkspacePatch;
    researchContext?: string;
  };
}

function jobFilePath(jobId: string): string {
  return path.join(RESEARCH_JOBS_DIR, `${jobId}.json`);
}

async function ensureResearchJobsDir() {
  await fs.mkdir(RESEARCH_JOBS_DIR, { recursive: true });
}

const jobLocks = new Map<string, Promise<void>>();

async function withJobLock<T>(jobId: string, fn: () => Promise<T>): Promise<T> {
  const prev = jobLocks.get(jobId) ?? Promise.resolve();
  let resolve: () => void;
  const next = new Promise<void>((r) => {
    resolve = r;
  });
  jobLocks.set(jobId, next);
  try {
    await prev;
    return await fn();
  } finally {
    resolve!();
    if (jobLocks.get(jobId) === next) {
      jobLocks.delete(jobId);
    }
  }
}

function markStaleIfNeeded(record: ResearchJobRecord): ResearchJobRecord {
  if (record.job.status !== 'running') {
    return record;
  }

  if (Date.now() - record.job.updatedAt <= STALE_JOB_TIMEOUT_MS) {
    return record;
  }

  return {
    ...record,
    job: {
      ...record.job,
      status: 'failed',
      message: 'Research job appears stale (no update for 30 minutes)',
      error: 'Stale job: the process may have restarted during execution',
      updatedAt: Date.now(),
      completedAt: Date.now(),
    },
  };
}

export function isValidResearchJobId(jobId: string): boolean {
  return /^[a-zA-Z0-9_-]+$/.test(jobId);
}

export async function createResearchJob(params: {
  id: string;
  intent: ResearchPlanIntent;
  provider: ResearchExecutionProvider;
  executionMode: ResearchExecutionMode;
  selectionLabel?: string;
  planSignature?: string;
  pollUrl: string;
  cancelUrl: string;
  message: string;
}): Promise<ResearchJobRecord> {
  const now = Date.now();
  const record: ResearchJobRecord = {
    job: {
      id: params.id,
      intent: params.intent,
      provider: params.provider,
      executionMode: params.executionMode,
      status: 'queued',
      message: params.message,
      createdAt: now,
      updatedAt: now,
      pollUrl: params.pollUrl,
      cancelUrl: params.cancelUrl,
      canCancel: true,
      selectionLabel: params.selectionLabel,
      planSignature: params.planSignature,
    },
  };

  await ensureResearchJobsDir();
  await writeJsonFileAtomic(jobFilePath(params.id), record);
  return record;
}

export async function readResearchJob(jobId: string): Promise<ResearchJobRecord | null> {
  try {
    const content = await fs.readFile(jobFilePath(jobId), 'utf-8');
    return markStaleIfNeeded(JSON.parse(content) as ResearchJobRecord);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

export async function updateResearchJob(
  jobId: string,
  patch: {
    job?: Partial<ResearchJob>;
    result?: ResearchJobRecord['result'];
  },
): Promise<ResearchJobRecord> {
  return withJobLock(jobId, async () => {
    const existing = await readResearchJob(jobId);
    if (!existing) {
      throw new Error(`Research job not found: ${jobId}`);
    }

    const nextJob = patch.job
      ? {
          ...existing.job,
          ...patch.job,
          updatedAt: patch.job.updatedAt || Date.now(),
        }
      : {
          ...existing.job,
          updatedAt: Date.now(),
        };
    const updated: ResearchJobRecord = {
      ...existing,
      ...patch,
      job: nextJob,
    };
    await writeJsonFileAtomic(jobFilePath(jobId), updated);
    return updated;
  });
}

export async function markResearchJobRunning(
  jobId: string,
  params?: {
    message?: string;
    phase?: string;
  },
): Promise<ResearchJobRecord> {
  return updateResearchJob(jobId, {
    job: {
      status: 'running',
      message: params?.message || 'Research workflow started',
      phase: params?.phase,
    },
  });
}

export async function updateResearchJobProgress(
  jobId: string,
  params: {
    message: string;
    phase?: string;
    responseId?: string;
    canCancel?: boolean;
  },
): Promise<ResearchJobRecord> {
  return updateResearchJob(jobId, {
    job: {
      status: 'running',
      message: params.message,
      phase: params.phase,
      responseId: params.responseId,
      canCancel: params.canCancel ?? true,
    },
  });
}

export async function markResearchJobSucceeded(
  jobId: string,
  params: {
    result: NonNullable<ResearchJobRecord['result']>;
    message?: string;
    resultSummary?: string;
  },
): Promise<ResearchJobRecord> {
  return updateResearchJob(jobId, {
    result: params.result,
    job: {
      status: 'succeeded',
      message: params.message || 'Research workflow completed',
      canCancel: false,
      completedAt: Date.now(),
      resultSummary: params.resultSummary,
    },
  });
}

export async function markResearchJobFailed(
  jobId: string,
  error: string,
  params?: {
    message?: string;
    phase?: string;
  },
): Promise<ResearchJobRecord> {
  return updateResearchJob(jobId, {
    job: {
      status: 'failed',
      message: params?.message || 'Research workflow failed',
      phase: params?.phase,
      canCancel: false,
      error,
      completedAt: Date.now(),
    },
  });
}

export async function markResearchJobCancelled(
  jobId: string,
  params?: {
    message?: string;
  },
): Promise<ResearchJobRecord> {
  return updateResearchJob(jobId, {
    job: {
      status: 'cancelled',
      message: params?.message || 'Research workflow cancelled',
      canCancel: false,
      completedAt: Date.now(),
    },
  });
}
