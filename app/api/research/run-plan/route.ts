import { after, NextRequest } from 'next/server';
import { createLogger } from '@/lib/logger';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { buildRequestOrigin } from '@/lib/server/classroom-storage';
import { runResearchPlanJob } from '@/lib/server/research-job-runner';
import {
  createPreparedResearchBackgroundJob,
  executePreparedResearchPlan,
  prepareResearchPlanExecution,
  type ResearchRunPlanRequest,
} from '@/lib/research/run-plan-service';
import { resolveModelFromHeaders } from '@/lib/server/resolve-model';
import { resolveWebSearchApiKey } from '@/lib/server/provider-config';

const log = createLogger('ResearchRunPlan');

export const maxDuration = 120;

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as ResearchRunPlanRequest;
    if (!body.intent) {
      return apiError('MISSING_REQUIRED_FIELD', 400, 'intent is required');
    }

    let localModel = null;
    try {
      localModel = resolveModelFromHeaders(req);
    } catch (error) {
      log.warn('research/run-plan local model resolution failed:', error);
    }

    const execution = prepareResearchPlanExecution({
      body,
      headers: req.headers,
      localModel,
      webSearchApiKey: resolveWebSearchApiKey(req.headers.get('x-web-search-api-key') || undefined),
    });

    if (execution.executionMode === 'background') {
      const background = await createPreparedResearchBackgroundJob({
        execution,
        baseUrl: buildRequestOrigin(req),
      });
      after(() => runResearchPlanJob(background.job.id, execution));

      return apiSuccess(
        {
          plan: background.plan,
          job: background.job,
        },
        202,
      );
    }

    const result = await executePreparedResearchPlan(execution);
    return apiSuccess({
      plan: result.plan,
      taskRuns: result.taskRuns,
      workspacePatch: result.workspacePatch,
      researchContext: result.researchContext,
    });
  } catch (error) {
    log.error('research/run-plan failed:', error);
    return apiError(
      'INTERNAL_ERROR',
      500,
      error instanceof Error ? error.message : 'research/run-plan failed',
    );
  }
}
