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
import { getResearchArtifact } from '@/lib/research/artifacts';
import type {
  PaperClaimCandidate,
  PaperContext,
  ResearchRepoTarget,
  ResearchSourceSummary,
  ResearchTaskKind,
  ResearchTaskSelection,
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

    let localModel = null;
    try {
      localModel = resolveModelFromHeaders(req);
    } catch (error) {
      log.warn('research/run local model resolution failed:', error);
    }

    const mappedBody: ResearchRunPlanRequest = {
      language,
      intent:
        body.task === 'repo_read'
          ? 'repo_scan'
          : body.task === 'academic_search'
            ? 'paper_bootstrap'
            : 'deepen_selection',
      trigger:
        body.task === 'repo_read'
          ? 'manual_repo_scan'
          : body.task === 'academic_search'
            ? 'auto_bootstrap'
            : 'manual_deepen',
      mode: body.task === 'repo_read' ? 'explore' : body.workspace?.paperContext ? 'paper' : undefined,
      provider: 'local',
      executionMode: 'foreground',
      workspace: body.workspace || (body.paperContext ? { paperContext: body.paperContext } : undefined),
      selection:
        body.targetEvidenceRefIds?.length && !body.selection
          ? {
              evidenceRefIds: body.targetEvidenceRefIds,
            }
          : body.selection,
      toolPolicy: body.toolPolicy,
      query: body.query,
      claims: body.claims,
      repoTarget: body.repoTarget,
      researchContext: undefined,
    };
    if (body.researchSources?.length) {
      mappedBody.workspace = {
        ...(mappedBody.workspace || {}),
        researchSources: body.researchSources,
      };
    }

    const execution = prepareResearchPlanExecution({
      body: mappedBody,
      headers: req.headers,
      localModel,
      webSearchApiKey: resolveWebSearchApiKey(req.headers.get('x-web-search-api-key') || undefined),
    });
    const result = await executePreparedResearchPlan(execution);
    const artifact = getResearchArtifact(result.workspacePatch.researchArtifacts, body.task);
    const latestRun = [...result.taskRuns].reverse().find((run) => run.task === body.task);

    return apiSuccess({
      ...(artifact ? { artifact } : {}),
      workspacePatch: result.workspacePatch,
      taskMeta: latestRun
        ? {
            task: latestRun.task,
            updatedAt: latestRun.completedAt,
            selectionLabel: latestRun.selectionLabel,
            researchContext: result.researchContext,
          }
        : undefined,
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
