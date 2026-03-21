import { nanoid } from 'nanoid';
import {
  buildResearchWorkflowPlan,
  runResearchWorkflowPlan,
  type RunResearchWorkflowPlanResult,
} from './workflow.ts';
import {
  runOpenAICompareBootstrap,
  resolveOpenAIResearchClientConfig,
  type OpenAIResearchClientConfig,
} from './openai-responses.ts';
import { applyResearchWorkspacePatch, normalizeResearchWorkspace } from './workspace.ts';
import {
  createResearchJob,
  updateResearchJobProgress,
  type ResearchJobRecord,
} from '@/lib/server/research-job-store';
import type { ResolvedModel } from '@/lib/server/resolve-model';
import type {
  GenerationMode,
  PaperClaimCandidate,
  ResearchExecutionMode,
  ResearchExecutionProvider,
  ResearchJob,
  ResearchKnowledgeBase,
  ResearchPlanIntent,
  ResearchRepoTarget,
  ResearchTaskSelection,
  ResearchWorkflowPlan,
  ResearchWorkflowRun,
  ResearchWorkspace,
  ResearchWorkspacePatch,
  ToolPolicy,
} from '@/lib/types/generation';

type Language = 'zh-CN' | 'en-US';

export interface ResearchRunPlanRequest {
  language: Language;
  intent: ResearchPlanIntent;
  trigger?: 'auto_bootstrap' | 'manual_deepen' | 'manual_repo_scan';
  mode?: GenerationMode;
  provider?: ResearchExecutionProvider;
  executionMode?: ResearchExecutionMode;
  workspace?: ResearchWorkspace;
  selection?: ResearchTaskSelection;
  toolPolicy?: Partial<ToolPolicy>;
  query?: string;
  claims?: PaperClaimCandidate[];
  repoTarget?: ResearchRepoTarget;
  researchContext?: string;
  knowledgeBase?: {
    provider: 'openai_file_search';
    vectorStoreId?: string;
  };
}

export interface PreparedResearchPlanExecution {
  language: Language;
  body: ResearchRunPlanRequest;
  workspace: ResearchWorkspace;
  provider: ResearchExecutionProvider;
  executionMode: ResearchExecutionMode;
  plan: ResearchWorkflowPlan;
  localModel?: ResolvedModel | null;
  openAIConfig?: OpenAIResearchClientConfig | null;
  webSearchApiKey?: string;
}

export interface ForegroundResearchPlanResponse {
  kind: 'foreground';
  plan: ResearchWorkflowPlan;
  taskRuns: ResearchWorkflowRun[];
  workspacePatch: ResearchWorkspacePatch;
  researchContext?: string;
}

export interface BackgroundResearchPlanResponse {
  kind: 'background';
  plan: ResearchWorkflowPlan;
  job: ResearchJob;
}

export type ResearchPlanExecutionResponse =
  | ForegroundResearchPlanResponse
  | BackgroundResearchPlanResponse;

export function prepareResearchPlanExecution(params: {
  body: ResearchRunPlanRequest;
  headers: Headers;
  localModel?: ResolvedModel | null;
  webSearchApiKey?: string;
}): PreparedResearchPlanExecution {
  const language: Language = params.body.language === 'en-US' ? 'en-US' : 'zh-CN';
  const workspace = normalizeResearchWorkspace({
    language,
    mode: params.body.mode,
    requirement: params.body.query,
    toolPolicy: params.body.toolPolicy,
    workspace: params.body.workspace,
    repoTarget: params.body.repoTarget,
  });
  const isCompareBootstrap =
    params.body.intent === 'paper_bootstrap' &&
    params.body.mode === 'paper' &&
    workspace.paperContext?.kind === 'compare';
  const provider = params.body.provider || (isCompareBootstrap ? 'openai_responses' : 'local');
  const executionMode =
    params.body.executionMode || (provider === 'openai_responses' ? 'background' : 'foreground');
  const plan = buildResearchWorkflowPlan({
    language,
    intent: params.body.intent,
    trigger: params.body.trigger,
    mode: params.body.mode,
    provider,
    executionMode,
    workspace,
    selection: params.body.selection,
    toolPolicy: params.body.toolPolicy,
    query: params.body.query,
    claims: params.body.claims,
    repoTarget: params.body.repoTarget,
    knowledgeBase: workspace.knowledgeBase,
  });

  return {
    language,
    body: params.body,
    workspace,
    provider,
    executionMode,
    plan,
    localModel: params.localModel,
    openAIConfig: resolveOpenAIResearchClientConfig(params.headers),
    webSearchApiKey: params.webSearchApiKey,
  };
}

export async function executePreparedResearchPlan(
  execution: PreparedResearchPlanExecution,
): Promise<ForegroundResearchPlanResponse> {
  if (execution.provider === 'openai_responses') {
    return runOpenAIPlanWithFallback(execution);
  }

  return runLocalPreparedResearchPlan(execution, {
    provider: 'local',
    executionMode: 'foreground',
  });
}

export async function createPreparedResearchBackgroundJob(params: {
  execution: PreparedResearchPlanExecution;
  baseUrl: string;
}): Promise<BackgroundResearchPlanResponse & { jobRecord: ResearchJobRecord }> {
  const jobId = nanoid(10);
  const pollUrl = `${params.baseUrl}/api/research/jobs/${jobId}`;
  const jobRecord = await createResearchJob({
    id: jobId,
    intent: params.execution.body.intent,
    provider: params.execution.provider,
    executionMode: params.execution.executionMode,
    selectionLabel: params.execution.plan.selectionLabel,
    planSignature: params.execution.plan.signature,
    pollUrl,
    cancelUrl: pollUrl,
    message:
      params.execution.language === 'zh-CN'
        ? '研究工作流已排队。'
        : 'The research workflow has been queued.',
  });

  return {
    kind: 'background',
    plan: params.execution.plan,
    job: jobRecord.job,
    jobRecord,
  };
}

export async function runPreparedResearchPlanJob(
  execution: PreparedResearchPlanExecution,
  jobId: string,
): Promise<ForegroundResearchPlanResponse> {
  if (execution.provider === 'openai_responses') {
    return runOpenAIPlanWithFallback(execution, {
      jobId,
      onProgress: async (update) => {
        await updateResearchJobProgress(jobId, update);
      },
    });
  }

  return runLocalPreparedResearchPlan(execution, {
    jobId,
    provider: execution.provider,
    executionMode: 'foreground',
  });
}

async function runOpenAIPlanWithFallback(
  execution: PreparedResearchPlanExecution,
  params?: {
    jobId?: string;
    onProgress?: (params: {
      message: string;
      phase?: string;
      responseId?: string;
      canCancel?: boolean;
    }) => Promise<void>;
  },
): Promise<ForegroundResearchPlanResponse> {
  if (execution.body.intent !== 'paper_bootstrap' || execution.workspace.paperContext?.kind !== 'compare') {
    return runLocalPreparedResearchPlan(execution, {
      jobId: params?.jobId,
      provider: 'local',
      executionMode: 'foreground',
    });
  }

  if (!execution.openAIConfig) {
    return runLocalPreparedResearchPlan(execution, {
      jobId: params?.jobId,
      provider: 'local',
      executionMode: 'foreground',
      fallbackMessage:
        execution.language === 'zh-CN'
          ? '当前没有可用的 OpenAI 凭证，已回退到本地研究工作流。'
          : 'No OpenAI credential is available, so the flow fell back to the local research workflow.',
    });
  }

  try {
    const openAIResult = await runOpenAICompareBootstrap({
      language: execution.language,
      workspace: execution.workspace,
      toolPolicy: execution.body.toolPolicy,
      plan: execution.plan,
      config: execution.openAIConfig,
      query: execution.body.query,
      background: true,
      maxOutputTokens: execution.localModel?.modelInfo?.outputWindow,
      onProgress: params?.onProgress,
    });
    const nextWorkspace = applyResearchWorkspacePatch({
      language: execution.language,
      workspace: execution.workspace,
      patch: finalizeResearchWorkspacePatch({
        workspace: execution.workspace,
        workspacePatch: openAIResult.workspacePatch,
        plan: execution.plan,
        taskRuns: openAIResult.taskRuns,
        forceNeedsReview: Boolean(openAIResult.artifact.warnings.length),
      }),
    });

    return {
      kind: 'foreground',
      plan: execution.plan,
      taskRuns: openAIResult.taskRuns,
      workspacePatch: buildResponseWorkspacePatch(nextWorkspace),
      researchContext: execution.body.researchContext,
    };
  } catch (error) {
    return runLocalPreparedResearchPlan(execution, {
      jobId: params?.jobId,
      provider: 'local',
      executionMode: 'foreground',
      fallbackMessage:
        execution.language === 'zh-CN'
          ? `OpenAI compare bootstrap 失败，已回退到本地工作流：${error instanceof Error ? error.message : String(error)}`
          : `OpenAI compare bootstrap failed, so the flow fell back locally: ${error instanceof Error ? error.message : String(error)}`,
      fallbackKnowledgeBase: execution.workspace.knowledgeBase
        ? {
            ...execution.workspace.knowledgeBase,
            status: 'failed',
            lastError: error instanceof Error ? error.message : String(error),
            updatedAt: Date.now(),
          }
        : buildFailedKnowledgeBase(
            execution.workspace.contextSignature,
            error instanceof Error ? error.message : String(error),
          ),
    });
  }
}

async function runLocalPreparedResearchPlan(
  execution: PreparedResearchPlanExecution,
  params: {
    jobId?: string;
    provider: ResearchExecutionProvider;
    executionMode: ResearchExecutionMode;
    fallbackMessage?: string;
    fallbackKnowledgeBase?: ResearchKnowledgeBase;
  },
): Promise<ForegroundResearchPlanResponse> {
  const plan = buildResearchWorkflowPlan({
    language: execution.language,
    intent: execution.body.intent,
    trigger: execution.body.trigger,
    mode: execution.body.mode,
    provider: params.provider,
    executionMode: params.executionMode,
    workspace: execution.workspace,
    selection: execution.body.selection,
    toolPolicy: execution.body.toolPolicy,
    query: execution.body.query,
    claims: execution.body.claims,
    repoTarget: execution.body.repoTarget,
    knowledgeBase: params.fallbackKnowledgeBase || execution.workspace.knowledgeBase,
  });

  const result = await runResearchWorkflowPlan({
    language: execution.language,
    intent: execution.body.intent,
    trigger: execution.body.trigger,
    mode: execution.body.mode,
    provider: params.provider,
    executionMode: params.executionMode,
    workspace: execution.workspace,
    selection: execution.body.selection,
    toolPolicy: execution.body.toolPolicy,
    query: execution.body.query,
    claims: execution.body.claims,
    repoTarget: execution.body.repoTarget,
    researchContext: execution.body.researchContext,
    model: execution.localModel?.model,
    modelString: execution.localModel?.modelString,
    maxOutputTokens: execution.localModel?.modelInfo?.outputWindow,
    webSearchApiKey: execution.webSearchApiKey,
  });
  const nextWorkspace = applyResearchWorkspacePatch({
    language: execution.language,
    workspace: execution.workspace,
    patch: finalizeResearchWorkspacePatch({
      workspace: execution.workspace,
      workspacePatch: result.workspacePatch,
      plan,
      taskRuns: result.taskRuns,
      forceNeedsReview: Boolean(params.fallbackMessage),
      fallbackKnowledgeBase: params.fallbackKnowledgeBase,
    }),
  });

  if (params.jobId && params.fallbackMessage) {
    await updateResearchJobProgress(params.jobId, {
      phase: 'fallback_local',
      message: params.fallbackMessage,
      canCancel: false,
    });
  }

  return {
    kind: 'foreground',
    plan,
    taskRuns: result.taskRuns,
    workspacePatch: buildResponseWorkspacePatch(nextWorkspace),
    researchContext: result.researchContext,
  };
}

function finalizeResearchWorkspacePatch(params: {
  workspace: ResearchWorkspace;
  workspacePatch: ResearchWorkspacePatch;
  plan: ResearchWorkflowPlan;
  taskRuns: ResearchWorkflowRun[];
  forceNeedsReview?: boolean;
  fallbackKnowledgeBase?: ResearchKnowledgeBase;
}): ResearchWorkspacePatch {
  const now = Date.now();
  const failedRun = params.taskRuns.find((run) => run.status === 'failed' || run.status === 'gated');
  const needsReview =
    Boolean(params.forceNeedsReview) ||
    params.taskRuns.some(
      (run) =>
        run.status === 'failed' ||
        run.status === 'gated' ||
        run.artifactStatus === 'needs_review' ||
        Boolean(run.warnings?.length),
    );
  const workflow = {
    currentPlan: params.plan,
    recentRuns: [
      ...(params.workspace.workflow?.recentRuns || []).filter(
        (run) => run.planSignature !== params.plan.signature,
      ),
      ...params.taskRuns,
    ]
      .sort((a, b) => a.completedAt - b.completedAt)
      .slice(-24),
    lastCompletedSignature: params.plan.signature,
    lastCompletedAt:
      params.taskRuns.length > 0
        ? Math.max(...params.taskRuns.map((run) => run.completedAt))
        : now,
  };

  return {
    ...params.workspacePatch,
    knowledgeBase: params.fallbackKnowledgeBase || params.workspacePatch.knowledgeBase,
    workflow,
    bootstrapStatus: failedRun
      ? 'failed'
      : needsReview
        ? 'needs_review'
        : 'ready',
    bootstrapSignature:
      params.workspacePatch.contextSignature || params.workspace.contextSignature,
    lastBootstrapAt: now,
    lastBootstrapError: failedRun?.error || params.fallbackKnowledgeBase?.lastError,
  };
}

function buildResponseWorkspacePatch(workspace: ResearchWorkspace): ResearchWorkspacePatch {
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

function buildFailedKnowledgeBase(
  contextSignature: string | undefined,
  error: string,
): ResearchKnowledgeBase {
  return {
    provider: 'openai_file_search',
    status: 'failed',
    contextSignature,
    files: [],
    lastError: error,
    updatedAt: Date.now(),
  };
}
