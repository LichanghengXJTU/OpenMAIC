import type {
  PaperClaimCandidate,
  PaperContext,
  ResearchArtifact,
  ResearchRepoTarget,
  ResearchSourceSummary,
  ResearchTaskMeta,
  ResearchTaskKind,
  ResearchTaskSelection,
  ResearchWorkspace,
  ResearchWorkspacePatch,
  ToolPolicy,
} from '../types/generation.ts';
import type {
  RunClaimVerifyTaskParams,
  RunClaimVerifyTaskResult,
} from './tasks/claim-verify.ts';
import { enrichPaperContextWithSearchSources } from '../generation/paper-mode.ts';
import { mergePaperClaimVerifications } from '../generation/citation-verify.ts';
import { upsertResearchArtifact } from './artifacts.ts';
import {
  buildResearchSelectionLabel,
  getClaimCandidatesForWorkspace,
  normalizeResearchTaskSelection,
  normalizeResearchWorkspace,
} from './workspace.ts';

type Language = 'zh-CN' | 'en-US';

export interface RunResearchTaskParams {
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
  model?: RunClaimVerifyTaskParams['model'];
  modelString?: string;
  maxOutputTokens?: number;
  webSearchApiKey?: string;
}

export interface RunResearchTaskResult {
  artifact: ResearchArtifact;
  workspacePatch: ResearchWorkspacePatch;
  taskMeta: ResearchTaskMeta;
  claimVerifications?: RunClaimVerifyTaskResult['claimVerifications'];
  researchSources?: ResearchSourceSummary[];
  researchContext?: string;
}

export async function runResearchTask(
  params: RunResearchTaskParams,
): Promise<RunResearchTaskResult> {
  const workspace = normalizeResearchWorkspace({
    language: params.language,
    workspace: params.workspace,
    paperContext: params.paperContext,
    researchSources: params.researchSources,
    repoTarget: params.repoTarget,
  });
  const selection = normalizeResearchTaskSelection({
    selection: params.selection,
    workspace,
  });
  const selectionLabel = buildResearchSelectionLabel({
    language: params.language,
    workspace,
    selection,
  });
  const now = Date.now();

  switch (params.task) {
    case 'claim_verify': {
      if (!workspace.paperContext) {
        throw new Error('paperContext is required for claim_verify');
      }
      if (!params.model || !params.modelString) {
        throw new Error('model and modelString are required for claim_verify');
      }
      const claims = getClaimCandidatesForWorkspace({
        language: params.language,
        workspace,
        selection,
        fallbackClaims: params.claims,
      });
      if (claims.length === 0) {
        throw new Error('No claim candidates matched the current research selection');
      }

      const { runClaimVerifyTask } = await import('./tasks/claim-verify.ts');
      const result = await runClaimVerifyTask({
        language: params.language,
        paperContext: workspace.paperContext,
        claims,
        strategy: params.toolPolicy?.allowWebSearch ? 'local+web' : 'local',
        toolPolicy: params.toolPolicy,
        researchSources: workspace.researchSources,
        selection: selection
          ? {
              ...selection,
              selectionLabel,
            }
          : undefined,
        model: params.model,
        modelString: params.modelString,
        maxOutputTokens: params.maxOutputTokens,
      });
      const researchArtifacts = upsertResearchArtifact(
        workspace.researchArtifacts,
        result.artifact,
      );
      const paperContext = {
        ...workspace.paperContext,
        claimVerifications: mergePaperClaimVerifications(
          workspace.paperContext.claimVerifications,
          result.claimVerifications,
        ),
      };
      const nextWorkspace = normalizeResearchWorkspace({
        language: params.language,
        workspace: {
          ...workspace,
          paperContext,
          researchArtifacts,
          selectedPaperId: selection?.paperInputId ?? workspace.selectedPaperId,
          selectedEvidenceRefIds:
            selection?.evidenceRefIds ?? workspace.selectedEvidenceRefIds,
        },
      });

      return {
        artifact: result.artifact,
        workspacePatch: {
          paperContext: nextWorkspace.paperContext,
          researchArtifacts: nextWorkspace.researchArtifacts,
          claimCandidates: nextWorkspace.claimCandidates,
          selectedPaperId: nextWorkspace.selectedPaperId,
          selectedEvidenceRefIds: nextWorkspace.selectedEvidenceRefIds,
        },
        taskMeta: {
          task: params.task,
          updatedAt: now,
          selectionLabel,
          claimCount: result.claimVerifications.length,
          usedWebSourcesCount: result.usedWebSources.length,
        },
        claimVerifications: result.claimVerifications,
        researchSources: result.usedWebSources,
      };
    }

    case 'academic_search': {
      const { runAcademicSearchTask } = await import('./tasks/academic-search.ts');
      const result = await runAcademicSearchTask({
        language: params.language,
        query: params.query || '',
        toolPolicy: params.toolPolicy,
        apiKey: params.webSearchApiKey,
      });
      const paperContext = workspace.paperContext
        ? enrichPaperContextWithSearchSources(
            workspace.paperContext,
            result.sources,
            params.language,
          )
        : workspace.paperContext;
      const nextWorkspace = normalizeResearchWorkspace({
        language: params.language,
        workspace: {
          ...workspace,
          paperContext,
          researchSources: result.sources,
          researchArtifacts: upsertResearchArtifact(
            workspace.researchArtifacts,
            result.artifact,
          ),
        },
      });

      return {
        artifact: result.artifact,
        workspacePatch: {
          paperContext: nextWorkspace.paperContext,
          researchSources: nextWorkspace.researchSources,
          researchArtifacts: nextWorkspace.researchArtifacts,
          claimCandidates: nextWorkspace.claimCandidates,
        },
        taskMeta: {
          task: params.task,
          updatedAt: now,
          usedWebSourcesCount: result.sources.length,
          researchContext: result.context,
        },
        researchSources: result.sources,
        researchContext: result.context,
      };
    }

    case 'derivation_check': {
      const { runDerivationCheckTask } = await import('./tasks/derivation-check.ts');
      const result = await runDerivationCheckTask({
        language: params.language,
        paperContext: workspace.paperContext,
        toolPolicy: params.toolPolicy,
        targetEvidenceRefIds:
          selection?.evidenceRefIds ??
          params.targetEvidenceRefIds ??
          workspace.selectedEvidenceRefIds,
        model: params.model,
        modelString: params.modelString,
        maxOutputTokens: params.maxOutputTokens,
      });
      const nextWorkspace = normalizeResearchWorkspace({
        language: params.language,
        workspace: {
          ...workspace,
          researchArtifacts: upsertResearchArtifact(
            workspace.researchArtifacts,
            result.artifact,
          ),
          selectedPaperId: selection?.paperInputId ?? workspace.selectedPaperId,
          selectedEvidenceRefIds:
            selection?.evidenceRefIds ?? workspace.selectedEvidenceRefIds,
        },
      });

      return {
        artifact: result.artifact,
        workspacePatch: {
          researchArtifacts: nextWorkspace.researchArtifacts,
          repoTarget: nextWorkspace.repoTarget,
          selectedPaperId: nextWorkspace.selectedPaperId,
          selectedEvidenceRefIds: nextWorkspace.selectedEvidenceRefIds,
        },
        taskMeta: {
          task: params.task,
          updatedAt: now,
          selectionLabel,
        },
      };
    }

    case 'repo_read': {
      const { runRepoReadTask } = await import('./tasks/repo-read.ts');
      const result = await runRepoReadTask({
        language: params.language,
        toolPolicy: params.toolPolicy,
        repoTarget: params.repoTarget ?? workspace.repoTarget,
        model: params.model,
        modelString: params.modelString,
        maxOutputTokens: params.maxOutputTokens,
      });
      const nextWorkspace = normalizeResearchWorkspace({
        language: params.language,
        workspace: {
          ...workspace,
          repoTarget: result.repoTarget,
          researchArtifacts: upsertResearchArtifact(
            workspace.researchArtifacts,
            result.artifact,
          ),
        },
      });

      return {
        artifact: result.artifact,
        workspacePatch: {
          repoTarget: nextWorkspace.repoTarget,
          researchArtifacts: nextWorkspace.researchArtifacts,
        },
        taskMeta: {
          task: params.task,
          updatedAt: now,
        },
      };
    }
  }
}
