import { NextRequest } from 'next/server';
import { createLogger } from '@/lib/logger';
import { runResearchTask } from '@/lib/research/run';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { resolveModelFromHeaders } from '@/lib/server/resolve-model';
import type {
  ClaimVerificationMode,
  PaperClaimCandidate,
  PaperContext,
  ResearchTaskSelection,
  ResearchSourceSummary,
  ResearchWorkspace,
  ToolPolicy,
} from '@/lib/types/generation';

const log = createLogger('CitationVerify');

type Language = 'zh-CN' | 'en-US';

interface CitationVerifyRequest {
  language: Language;
  workspace?: ResearchWorkspace;
  selection?: ResearchTaskSelection;
  paperContext?: PaperContext;
  claims?: PaperClaimCandidate[];
  strategy?: ClaimVerificationMode;
  toolPolicy?: Partial<ToolPolicy>;
  researchSources?: ResearchSourceSummary[];
}

export const maxDuration = 120;

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as CitationVerifyRequest;
    const language: Language = body.language === 'en-US' ? 'en-US' : 'zh-CN';

    const { model, modelInfo, modelString } = resolveModelFromHeaders(req);
    const result = await runResearchTask({
      language,
      task: 'claim_verify',
      workspace: body.workspace,
      selection: body.selection,
      paperContext: body.paperContext,
      claims: Array.isArray(body.claims)
        ? body.claims.filter((claim) => claim?.claim)
        : undefined,
      toolPolicy: body.toolPolicy,
      researchSources: body.researchSources,
      model,
      modelString,
      maxOutputTokens: modelInfo?.outputWindow,
    });

    return apiSuccess({
      claimVerifications: result.claimVerifications,
      researchSources: result.researchSources,
      workspacePatch: result.workspacePatch,
      taskMeta: result.taskMeta,
      artifact: result.artifact,
    });
  } catch (error) {
    log.error('Citation verification failed:', error);
    return apiError(
      'INTERNAL_ERROR',
      500,
      error instanceof Error ? error.message : 'Citation verification failed',
    );
  }
}
