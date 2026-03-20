import { NextRequest } from 'next/server';
import { createLogger } from '@/lib/logger';
import {
  buildResearchWorkflowPlan,
  runResearchWorkflowPlan,
} from '@/lib/research/workflow';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { resolveModelFromHeaders } from '@/lib/server/resolve-model';
import { resolveWebSearchApiKey } from '@/lib/server/provider-config';
import type {
  GenerationMode,
  PaperClaimCandidate,
  ResearchPlanIntent,
  ResearchRepoTarget,
  ResearchTaskSelection,
  ResearchWorkflowTrigger,
  ResearchWorkspace,
  ToolPolicy,
} from '@/lib/types/generation';

const log = createLogger('ResearchRunPlan');

type Language = 'zh-CN' | 'en-US';

interface ResearchRunPlanRequest {
  language: Language;
  intent: ResearchPlanIntent;
  trigger?: ResearchWorkflowTrigger;
  mode?: GenerationMode;
  workspace?: ResearchWorkspace;
  selection?: ResearchTaskSelection;
  toolPolicy?: Partial<ToolPolicy>;
  query?: string;
  claims?: PaperClaimCandidate[];
  repoTarget?: ResearchRepoTarget;
  researchContext?: string;
}

export const maxDuration = 120;

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as ResearchRunPlanRequest;
    const language: Language = body.language === 'en-US' ? 'en-US' : 'zh-CN';

    if (!body.intent) {
      return apiError('MISSING_REQUIRED_FIELD', 400, 'intent is required');
    }

    const plan = buildResearchWorkflowPlan({
      language,
      intent: body.intent,
      trigger: body.trigger,
      mode: body.mode,
      workspace: body.workspace,
      selection: body.selection,
      toolPolicy: body.toolPolicy,
      query: body.query,
      claims: body.claims,
      repoTarget: body.repoTarget,
    });

    let resolvedModel = null;
    const requiresStrictModel = plan.steps.some((step) => step.task === 'claim_verify');
    const usesOptionalModel = plan.steps.some(
      (step) => step.task === 'derivation_check' || step.task === 'repo_read',
    );

    if (requiresStrictModel) {
      resolvedModel = resolveModelFromHeaders(req);
    } else if (usesOptionalModel) {
      try {
        resolvedModel = resolveModelFromHeaders(req);
      } catch (error) {
        log.warn('optional workflow model resolution failed:', error);
      }
    }

    const webSearchApiKey = resolveWebSearchApiKey(req.headers.get('x-web-search-api-key') || undefined);

    const result = await runResearchWorkflowPlan({
      language,
      intent: body.intent,
      trigger: body.trigger,
      mode: body.mode,
      workspace: body.workspace,
      selection: body.selection,
      toolPolicy: body.toolPolicy,
      query: body.query,
      claims: body.claims,
      repoTarget: body.repoTarget,
      researchContext: body.researchContext,
      model: resolvedModel?.model,
      modelString: resolvedModel?.modelString,
      maxOutputTokens: resolvedModel?.modelInfo?.outputWindow,
      webSearchApiKey,
    });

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
