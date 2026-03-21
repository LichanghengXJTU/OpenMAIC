import {
  normalizeGenerationMode,
  normalizeToolPolicy,
} from '../generation/tool-policy.ts';
import type {
  GenerationMode,
  PaperClaimCandidate,
  ResearchArtifact,
  ResearchArtifactStatus,
  ResearchExecutionMode,
  ResearchExecutionProvider,
  ResearchPlanIntent,
  ResearchRepoTarget,
  ResearchTaskSelection,
  ResearchWorkflowTrigger,
  ResearchWorkflowPlan,
  ResearchWorkflowPlanStep,
  ResearchWorkflowRun,
  ResearchWorkflowState,
  ResearchWorkspace,
  ResearchWorkspacePatch,
  ToolPolicy,
} from '../types/generation.ts';
import {
  applyResearchWorkspacePatch,
  buildResearchSelectionLabel,
  getClaimCandidatesForWorkspace,
  normalizeResearchTaskSelection,
  normalizeResearchWorkspace,
} from './workspace.ts';
import {
  runResearchTask,
  type RunResearchTaskParams,
  type RunResearchTaskResult,
} from './run.ts';

const WORKFLOW_HISTORY_LIMIT = 24;

type Language = 'zh-CN' | 'en-US';

export interface BuildResearchWorkflowPlanParams {
  language: Language;
  intent: ResearchPlanIntent;
  trigger?: ResearchWorkflowTrigger;
  mode?: GenerationMode;
  provider?: ResearchExecutionProvider;
  executionMode?: ResearchExecutionMode;
  workspace?: ResearchWorkspace;
  selection?: ResearchTaskSelection;
  toolPolicy?: Partial<ToolPolicy>;
  query?: string;
  claims?: PaperClaimCandidate[];
  repoTarget?: ResearchRepoTarget;
  knowledgeBase?: ResearchWorkspace['knowledgeBase'];
}

export interface RunResearchWorkflowPlanParams extends BuildResearchWorkflowPlanParams {
  researchContext?: string;
  model?: RunResearchTaskParams['model'];
  modelString?: string;
  maxOutputTokens?: number;
  webSearchApiKey?: string;
  executeTask?: ExecuteResearchTaskFn;
}

export interface RunResearchWorkflowPlanResult {
  plan: ResearchWorkflowPlan;
  taskRuns: ResearchWorkflowRun[];
  workspace: ResearchWorkspace;
  workspacePatch: ResearchWorkspacePatch;
  researchContext?: string;
}

type ExecuteResearchTaskFn = (
  params: RunResearchTaskParams,
) => Promise<RunResearchTaskResult>;

export function buildResearchWorkflowPlan(
  params: BuildResearchWorkflowPlanParams,
): ResearchWorkflowPlan {
  const workspace = normalizeResearchWorkspace({
    language: params.language,
    workspace: params.workspace,
    repoTarget: params.repoTarget,
  });
  const mode = normalizeGenerationMode(params.mode);
  const toolPolicy = normalizeToolPolicy(params.toolPolicy);
  const trigger = resolveWorkflowTrigger(params.intent, params.trigger);
  const provider = params.provider || 'local';
  const executionMode = params.executionMode || 'foreground';
  const selection = params.intent === 'paper_bootstrap'
    ? undefined
    : normalizeResearchTaskSelection({
        selection: params.selection,
        workspace,
      });
  const selectionLabel = buildResearchSelectionLabel({
    language: params.language,
    workspace,
    selection,
  });
  const query = cleanInline(params.query);
  const repoTarget = params.repoTarget ?? workspace.repoTarget;
  const steps: ResearchWorkflowPlanStep[] = [];

  if (params.intent === 'paper_bootstrap') {
    const usesOpenAICompareBootstrap =
      provider === 'openai_responses' &&
      workspace.paperContext?.kind === 'compare';

    if (
      !usesOpenAICompareBootstrap &&
      query &&
      toolPolicy.allowWebSearch &&
      toolPolicy.allowAcademicSearch
    ) {
      steps.push({
        id: 'academic_search',
        task: 'academic_search',
        optional: true,
        selectionLabel,
      });
    }

    const claimCandidates = getClaimCandidatesForWorkspace({
      language: params.language,
      workspace,
      selection: undefined,
      fallbackClaims: params.claims,
    });
    if (workspace.paperContext && claimCandidates.length > 0) {
      steps.push({
        id: 'claim_verify',
        task: 'claim_verify',
        selectionLabel,
      });
    }
  }

  if (params.intent === 'deepen_selection') {
    const claimCandidates = getClaimCandidatesForWorkspace({
      language: params.language,
      workspace,
      selection,
      fallbackClaims: params.claims,
    });
    if (workspace.paperContext && claimCandidates.length > 0) {
      steps.push({
        id: 'claim_verify',
        task: 'claim_verify',
        selectionLabel,
      });
    }

    if (toolPolicy.allowDerivationCheck && hasDerivationContext(workspace, selection)) {
      steps.push({
        id: 'derivation_check',
        task: 'derivation_check',
        optional: true,
        selectionLabel,
      });
    }
  }

  if (params.intent === 'repo_scan') {
    steps.push({
      id: 'repo_read',
      task: 'repo_read',
      selectionLabel:
        selectionLabel ||
        cleanInline(repoTarget?.subpath) ||
        cleanInline(repoTarget?.path) ||
        undefined,
    });
  }

  return {
    intent: params.intent,
    trigger,
    mode,
    provider,
    executionMode,
    signature: buildResearchPlanSignature({
      intent: params.intent,
      trigger,
      mode,
      provider,
      executionMode,
      steps,
      selection,
      query,
      repoTarget,
      toolPolicy,
      workspace,
    }),
    selectionLabel,
    query: query || undefined,
    steps,
    createdAt: Date.now(),
  };
}

export async function runResearchWorkflowPlan(
  params: RunResearchWorkflowPlanParams,
): Promise<RunResearchWorkflowPlanResult> {
  const executeTask = params.executeTask || runResearchTask;
  const workspace = normalizeResearchWorkspace({
    language: params.language,
    workspace: params.workspace,
    repoTarget: params.repoTarget,
  });
  const selection = params.intent === 'paper_bootstrap'
    ? undefined
    : normalizeResearchTaskSelection({
        selection: params.selection,
        workspace,
      });
  const plan = buildResearchWorkflowPlan({
    language: params.language,
    intent: params.intent,
    trigger: params.trigger,
    mode: params.mode,
    provider: params.provider,
    executionMode: params.executionMode,
    workspace,
    selection,
    toolPolicy: params.toolPolicy,
    query: params.query,
    claims: params.claims,
    repoTarget: params.repoTarget,
  });

  if (shouldReuseWorkflowPlan({ intent: params.intent, plan, workspace })) {
    const taskRuns = plan.steps.map((step) =>
      buildSyntheticWorkflowRun({
        language: params.language,
        plan,
        step,
        status: 'skipped',
        summary:
          params.language === 'zh-CN'
            ? '复用已完成的研究编排结果。'
            : 'Reused the completed research workflow result.',
      }),
    );
    const workflow = buildNextWorkflowState(workspace.workflow, plan, taskRuns);
    const nextWorkspace = applyResearchWorkspacePatch({
      language: params.language,
      workspace,
      patch: { workflow },
    });

    return {
      plan,
      taskRuns,
      workspace: nextWorkspace,
      workspacePatch: buildWorkflowPatch(nextWorkspace),
      researchContext: params.researchContext,
    };
  }

  let nextWorkspace = workspace;
  let researchContext = params.researchContext;
  const taskRuns: ResearchWorkflowRun[] = [];

  for (const step of plan.steps) {
    const startedAt = Date.now();

    try {
      const preflightRun = buildPreflightWorkflowRun({
        language: params.language,
        plan,
        step,
        mode: params.mode,
        toolPolicy: params.toolPolicy,
        repoTarget: params.repoTarget ?? nextWorkspace.repoTarget,
        startedAt,
      });

      if (preflightRun) {
        taskRuns.push(preflightRun);
        continue;
      }

      const result = await executeTask({
        language: params.language,
        task: step.task,
        workspace: nextWorkspace,
        selection,
        toolPolicy: params.toolPolicy,
        claims: step.task === 'claim_verify' ? params.claims : undefined,
        query: step.task === 'academic_search' ? cleanInline(params.query) : undefined,
        repoTarget: step.task === 'repo_read' ? params.repoTarget ?? nextWorkspace.repoTarget : undefined,
        model: params.model,
        modelString: params.modelString,
        maxOutputTokens: params.maxOutputTokens,
        webSearchApiKey: params.webSearchApiKey,
      });

      nextWorkspace = applyResearchWorkspacePatch({
        language: params.language,
        workspace: nextWorkspace,
        patch: result.workspacePatch,
      });

      if (result.researchContext) {
        researchContext = result.researchContext;
      }

      taskRuns.push(
        buildResultWorkflowRun({
          plan,
          step,
          artifact: result.artifact,
          startedAt,
        }),
      );
    } catch (error) {
      taskRuns.push(
        buildSyntheticWorkflowRun({
          language: params.language,
          plan,
          step,
          status: 'failed',
          startedAt,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  const workflow = buildNextWorkflowState(nextWorkspace.workflow, plan, taskRuns);
  const bootstrapPatch =
    plan.intent === 'paper_bootstrap'
      ? buildBootstrapWorkspacePatch({
          plan,
          taskRuns,
          workspace: nextWorkspace,
        })
      : null;
  nextWorkspace = applyResearchWorkspacePatch({
    language: params.language,
    workspace: nextWorkspace,
    patch: {
      workflow,
      ...(bootstrapPatch || {}),
    },
  });

  return {
    plan,
    taskRuns,
    workspace: nextWorkspace,
    workspacePatch: buildWorkflowPatch(nextWorkspace),
    researchContext,
  };
}

export function shouldReuseWorkflowPlan(params: {
  intent: ResearchPlanIntent;
  plan: ResearchWorkflowPlan;
  workspace?: ResearchWorkspace;
}): boolean {
  if (params.intent !== 'paper_bootstrap' || params.plan.trigger !== 'auto_bootstrap') {
    return false;
  }

  const workflow = params.workspace?.workflow;
  if (
    !workflow ||
    workflow.lastCompletedSignature !== params.plan.signature ||
    params.workspace?.bootstrapSignature !== params.workspace?.contextSignature ||
    !params.workspace?.contextSignature
  ) {
    return false;
  }
  if (
    params.workspace?.bootstrapStatus !== 'ready' &&
    params.workspace?.bootstrapStatus !== 'needs_review'
  ) {
    return false;
  }

  const artifactKinds = new Set(
    (params.workspace?.researchArtifacts || []).map((artifact) => artifact.kind),
  );
  return params.plan.steps.every((step) => artifactKinds.has(step.task));
}

function buildPreflightWorkflowRun(params: {
  language: Language;
  plan: ResearchWorkflowPlan;
  step: ResearchWorkflowPlanStep;
  mode?: GenerationMode;
  toolPolicy?: Partial<ToolPolicy>;
  repoTarget?: ResearchRepoTarget;
  startedAt: number;
}): ResearchWorkflowRun | null {
  if (params.step.task !== 'repo_read') {
    return null;
  }

  if (normalizeGenerationMode(params.mode) !== 'explore') {
    return buildSyntheticWorkflowRun({
      language: params.language,
      plan: params.plan,
      step: params.step,
      status: 'gated',
      startedAt: params.startedAt,
      summary:
        params.language === 'zh-CN'
          ? 'repo scan 只在 explore 模式下开放。'
          : 'Repo scan is only available in explore mode.',
    });
  }

  const toolPolicy = normalizeToolPolicy(params.toolPolicy);
  if (!toolPolicy.allowRepoRead) {
    return buildSyntheticWorkflowRun({
      language: params.language,
      plan: params.plan,
      step: params.step,
      status: 'gated',
      startedAt: params.startedAt,
      summary:
        params.language === 'zh-CN'
          ? '当前 teacher control 未开启 repo read。'
          : 'Repo read is disabled by the current teacher-control policy.',
    });
  }

  if (!cleanInline(params.repoTarget?.path)) {
    return buildSyntheticWorkflowRun({
      language: params.language,
      plan: params.plan,
      step: params.step,
      status: 'failed',
      startedAt: params.startedAt,
      error:
        params.language === 'zh-CN'
          ? 'repoTarget.path is required for repo scan.'
          : 'repoTarget.path is required for repo scan.',
    });
  }

  return null;
}

function buildResultWorkflowRun(params: {
  plan: ResearchWorkflowPlan;
  step: ResearchWorkflowPlanStep;
  artifact: ResearchArtifact;
  startedAt: number;
}): ResearchWorkflowRun {
  return {
    planSignature: params.plan.signature,
    intent: params.plan.intent,
    trigger: params.plan.trigger,
    stepId: params.step.id,
    task: params.step.task,
    status: mapArtifactStatusToWorkflowStatus(params.artifact.status),
    selectionLabel: params.step.selectionLabel,
    artifactStatus: params.artifact.status,
    summary: cleanInline(params.artifact.summary) || undefined,
    warnings: (params.artifact.warnings || []).map((warning) => cleanInline(warning)).filter(Boolean),
    startedAt: params.startedAt,
    completedAt: Date.now(),
  };
}

function buildSyntheticWorkflowRun(params: {
  language: Language;
  plan: ResearchWorkflowPlan;
  step: ResearchWorkflowPlanStep;
  status: ResearchWorkflowRun['status'];
  startedAt?: number;
  summary?: string;
  error?: string;
}): ResearchWorkflowRun {
  const startedAt = params.startedAt || Date.now();
  const summary =
    cleanInline(params.summary) ||
    (params.status === 'skipped'
      ? params.language === 'zh-CN'
        ? '跳过本步骤。'
        : 'Skipped this step.'
      : undefined);

  return {
    planSignature: params.plan.signature,
    intent: params.plan.intent,
    trigger: params.plan.trigger,
    stepId: params.step.id,
    task: params.step.task,
    status: params.status,
    selectionLabel: params.step.selectionLabel,
    summary,
    error: cleanInline(params.error) || undefined,
    warnings: undefined,
    startedAt,
    completedAt: Date.now(),
  };
}

function buildNextWorkflowState(
  current: ResearchWorkflowState | undefined,
  plan: ResearchWorkflowPlan,
  taskRuns: ResearchWorkflowRun[],
): ResearchWorkflowState {
  const retainedRuns = (current?.recentRuns || []).filter(
    (run) => run.planSignature !== plan.signature,
  );
  const recentRuns = [...retainedRuns, ...taskRuns]
    .sort((a, b) => a.completedAt - b.completedAt)
    .slice(-WORKFLOW_HISTORY_LIMIT);
  const lastCompletedAt =
    taskRuns.length > 0
      ? Math.max(...taskRuns.map((run) => run.completedAt))
      : Date.now();

  return {
    currentPlan: plan,
    recentRuns,
    lastCompletedSignature: plan.signature,
    lastCompletedAt,
  };
}

function buildWorkflowPatch(workspace: ResearchWorkspace): ResearchWorkspacePatch {
  return {
    paperContext: workspace.paperContext,
    researchSources: workspace.researchSources,
    researchArtifacts: workspace.researchArtifacts,
    claimCandidates: workspace.claimCandidates,
    repoTarget: workspace.repoTarget,
    knowledgeBase: workspace.knowledgeBase,
    jobs: workspace.jobs,
    selectedPaperId: workspace.selectedPaperId,
    selectedEvidenceRefIds: workspace.selectedEvidenceRefIds,
    contextSignature: workspace.contextSignature,
    bootstrapStatus: workspace.bootstrapStatus,
    bootstrapSignature: workspace.bootstrapSignature,
    lastBootstrapAt: workspace.lastBootstrapAt,
    lastBootstrapError: workspace.lastBootstrapError,
    workflow: workspace.workflow,
  };
}

function hasDerivationContext(
  workspace: ResearchWorkspace,
  selection?: ResearchTaskSelection,
): boolean {
  const paperContext = workspace.paperContext;
  if (!paperContext) return false;

  if (selection?.evidenceRefIds?.length) {
    const selectedIds = new Set(selection.evidenceRefIds);
    return paperContext.evidenceRefs.some(
      (ref) =>
        selectedIds.has(ref.id) &&
        (ref.kind === 'formula' || ref.sceneSection === 'formula_or_reasoning'),
    );
  }

  if (selection?.paperInputId && paperContext.kind === 'compare') {
    const paper = paperContext.papers.find((item) => item.id === selection.paperInputId);
    return Boolean(
      paper &&
        (paper.keyFormulas.length > 0 ||
          paper.evidenceRefs.some(
            (ref) =>
              ref.kind === 'formula' || ref.sceneSection === 'formula_or_reasoning',
          )),
    );
  }

  return Boolean(
    paperContext.keyFormulas.length > 0 ||
      paperContext.evidenceRefs.some(
        (ref) => ref.kind === 'formula' || ref.sceneSection === 'formula_or_reasoning',
      ),
  );
}

function mapArtifactStatusToWorkflowStatus(
  status: ResearchArtifactStatus,
): ResearchWorkflowRun['status'] {
  if (status === 'gated') return 'gated';
  if (status === 'unavailable') return 'failed';
  return 'succeeded';
}

function buildResearchPlanSignature(params: {
  intent: ResearchPlanIntent;
  trigger: ResearchWorkflowTrigger;
  mode: GenerationMode;
  provider: ResearchExecutionProvider;
  executionMode: ResearchExecutionMode;
  steps: ResearchWorkflowPlanStep[];
  selection?: ResearchTaskSelection;
  query: string;
  repoTarget?: ResearchRepoTarget;
  toolPolicy: ToolPolicy;
  workspace: ResearchWorkspace;
}): string {
  const payload = {
    intent: params.intent,
    trigger: params.trigger,
    mode: params.mode,
    provider: params.provider,
    executionMode: params.executionMode,
    steps: params.steps.map((step) => step.task),
    query: params.query || '',
    selection: {
      paperInputId: params.selection?.paperInputId || null,
      evidenceRefIds: [...new Set(params.selection?.evidenceRefIds || [])].sort(),
    },
    repoTarget: params.repoTarget
      ? {
          path: cleanInline(params.repoTarget.path),
          subpath: cleanInline(params.repoTarget.subpath) || '',
          focus: [...new Set(params.repoTarget.focus || [])].sort(),
        }
      : null,
    toolPolicy: {
      allowAcademicSearch: Boolean(params.toolPolicy.allowAcademicSearch),
      allowWebSearch: Boolean(params.toolPolicy.allowWebSearch),
      allowDerivationCheck: Boolean(params.toolPolicy.allowDerivationCheck),
      allowRepoRead: Boolean(params.toolPolicy.allowRepoRead),
      evidenceDiscipline: params.toolPolicy.evidenceDiscipline,
    },
    contextSignature: params.workspace.contextSignature || '',
    paperKind: params.workspace.paperContext?.kind || null,
    paperInputs: (params.workspace.paperInputs || []).map((input) => input.id).sort(),
    claimCount: params.workspace.claimCandidates?.length || 0,
  };

  return JSON.stringify(payload);
}

function buildBootstrapWorkspacePatch(params: {
  plan: ResearchWorkflowPlan;
  taskRuns: ResearchWorkflowRun[];
  workspace: ResearchWorkspace;
}): Pick<
  ResearchWorkspace,
  'bootstrapStatus' | 'bootstrapSignature' | 'lastBootstrapAt' | 'lastBootstrapError'
> {
  const requiredStepIds = new Set(
    params.plan.steps.filter((step) => !step.optional).map((step) => step.id),
  );
  const failedRequiredRun = params.taskRuns.find(
    (run) =>
      requiredStepIds.has(run.stepId) &&
      (run.status === 'failed' || run.status === 'gated'),
  );
  const needsReview = params.taskRuns.some(
    (run) =>
      run.status === 'failed' ||
      run.status === 'gated' ||
      run.artifactStatus === 'needs_review' ||
      Boolean(run.warnings?.length),
  );

  return {
    bootstrapStatus: failedRequiredRun
      ? 'failed'
      : needsReview
        ? 'needs_review'
        : 'ready',
    bootstrapSignature:
      params.workspace.contextSignature || params.workspace.bootstrapSignature,
    lastBootstrapAt: Date.now(),
    lastBootstrapError: failedRequiredRun?.error || undefined,
  };
}

function resolveWorkflowTrigger(
  intent: ResearchPlanIntent,
  trigger?: ResearchWorkflowTrigger,
): ResearchWorkflowTrigger {
  if (trigger) {
    return trigger;
  }

  if (intent === 'deepen_selection') {
    return 'manual_deepen';
  }
  if (intent === 'repo_scan') {
    return 'manual_repo_scan';
  }
  return 'auto_bootstrap';
}

function cleanInline(text: string | null | undefined): string {
  return String(text || '').replace(/\s+/g, ' ').trim();
}
