import { NextRequest } from 'next/server';
import { createLogger } from '@/lib/logger';
import { runResearchTask } from '@/lib/research/run';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { resolveModelFromHeaders } from '@/lib/server/resolve-model';
import { resolveWebSearchApiKey } from '@/lib/server/provider-config';
import type {
  PaperClaimCandidate,
  PaperContext,
  ResearchRepoTarget,
  ResearchSourceSummary,
  ResearchTaskSelection,
  ResearchTaskKind,
  ResearchWorkspace,
  ToolPolicy,
} from '@/lib/types/generation';

const log = createLogger('ResearchRun');

type Language = 'zh-CN' | 'en-US';

interface ResearchRunRequest {
  language: Language;
  task: ResearchTaskKind;
  workspace?: ResearchWorkspace;
  selection?: ResearchTaskSelection;
  toolPolicy?: Partial<ToolPolicy>;
  paperContext?: PaperContext;
  claims?: PaperClaimCandidate[];
  query?: string;
  researchSources?: ResearchSourceSummary[];
  repoTarget?: ResearchRepoTarget;
  targetEvidenceRefIds?: string[];
}

export const maxDuration = 120;

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as ResearchRunRequest;
    const language: Language = body.language === 'en-US' ? 'en-US' : 'zh-CN';

    if (!body.task) {
      return apiError('MISSING_REQUIRED_FIELD', 400, 'task is required');
    }

    if (body.task === 'repo_read' && !body.repoTarget?.path) {
      return apiError('MISSING_REQUIRED_FIELD', 400, 'repoTarget.path is required for repo_read');
    }

    let resolvedModel = null;
    if (body.task === 'claim_verify') {
      resolvedModel = resolveModelFromHeaders(req);
    } else if (body.task === 'derivation_check' || body.task === 'repo_read') {
      try {
        resolvedModel = resolveModelFromHeaders(req);
      } catch (error) {
        log.warn('optional research model resolution failed:', error);
      }
    }
    const webSearchApiKey = resolveWebSearchApiKey(req.headers.get('x-web-search-api-key') || undefined);

    const result = await runResearchTask({
      language,
      task: body.task,
      workspace: body.workspace,
      selection: body.selection,
      toolPolicy: body.toolPolicy,
      paperContext: body.paperContext,
      claims: body.claims,
      query: body.query,
      researchSources: body.researchSources,
      repoTarget: body.repoTarget,
      targetEvidenceRefIds: body.targetEvidenceRefIds,
      model: resolvedModel?.model,
      modelString: resolvedModel?.modelString,
      maxOutputTokens: resolvedModel?.modelInfo?.outputWindow,
      webSearchApiKey,
    });

    return apiSuccess({
      artifact: result.artifact,
      workspacePatch: result.workspacePatch,
      taskMeta: result.taskMeta,
      ...(result.claimVerifications
        ? { claimVerifications: result.claimVerifications }
        : {}),
      ...(result.researchSources ? { researchSources: result.researchSources } : {}),
      ...(result.researchContext ? { researchContext: result.researchContext } : {}),
    });
  } catch (error) {
    log.error('research/run failed:', error);
    return apiError(
      'INTERNAL_ERROR',
      500,
      error instanceof Error ? error.message : 'research/run failed',
    );
  }
}
