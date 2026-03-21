import { NextRequest } from 'next/server';
import { createLogger } from '@/lib/logger';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { resolveModelFromHeaders } from '@/lib/server/resolve-model';
import { resolveWebSearchApiKey } from '@/lib/server/provider-config';
import {
  executePreparedResearchPlan,
  prepareResearchPlanExecution,
  type ResearchRunPlanRequest,
} from '@/lib/research/run-plan-service';
import { getClaimVerificationItems, getResearchArtifact } from '@/lib/research/artifacts';
import type {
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
  toolPolicy?: Partial<ToolPolicy>;
  researchSources?: ResearchSourceSummary[];
}

export const maxDuration = 120;

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as CitationVerifyRequest;
    const language: Language = body.language === 'en-US' ? 'en-US' : 'zh-CN';

    const mappedBody: ResearchRunPlanRequest = {
      language,
      intent: 'deepen_selection',
      trigger: 'manual_deepen',
      mode: 'paper',
      provider: 'local',
      executionMode: 'foreground',
      workspace: body.workspace || (body.paperContext ? { paperContext: body.paperContext } : undefined),
      selection: body.selection,
      toolPolicy: body.toolPolicy,
      claims: Array.isArray(body.claims)
        ? body.claims.filter((claim) => claim?.claim)
        : undefined,
    };
    if (body.researchSources?.length) {
      mappedBody.workspace = {
        ...(mappedBody.workspace || {}),
        researchSources: body.researchSources,
      };
    }

    let localModel = null;
    try {
      localModel = resolveModelFromHeaders(req);
    } catch (error) {
      log.warn('citation-verify local model resolution failed:', error);
    }

    const execution = prepareResearchPlanExecution({
      body: mappedBody,
      headers: req.headers,
      localModel,
      webSearchApiKey: resolveWebSearchApiKey(req.headers.get('x-web-search-api-key') || undefined),
    });
    const result = await executePreparedResearchPlan(execution);
    const artifact = getResearchArtifact(result.workspacePatch.researchArtifacts, 'claim_verify');

    return apiSuccess({
      claimVerifications: getClaimVerificationItems(result.workspacePatch.researchArtifacts).map(
        ({ itemType: _itemType, ...claim }) => claim,
      ),
      workspacePatch: result.workspacePatch,
      taskMeta: {
        task: 'claim_verify',
        updatedAt: Date.now(),
        researchContext: result.researchContext,
      },
      ...(artifact ? { artifact } : {}),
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
