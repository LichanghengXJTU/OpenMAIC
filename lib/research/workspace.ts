import {
  buildPaperClaimCandidates,
  collectClaimVerificationSources,
  mergePaperClaimVerifications,
} from '../generation/citation-verify.ts';
import type {
  GenerationMode,
  PaperClaimCandidate,
  PaperClaimVerification,
  PaperContext,
  PaperInputReference,
  PaperInputState,
  ResearchBootstrapStatus,
  ResearchArtifact,
  ResearchJob,
  ResearchKnowledgeBase,
  ResearchRepoFocus,
  ResearchRepoTarget,
  ResearchSourceSummary,
  ResearchWorkflowTrigger,
  ResearchWorkflowPlan,
  ResearchWorkflowRun,
  ResearchWorkflowState,
  ResearchTaskSelection,
  ResearchWorkspace,
  ResearchWorkspacePatch,
  ToolPolicy,
} from '../types/generation.ts';
import type { Stage } from '../types/stage.ts';
import {
  getAcademicSearchItems,
  getClaimVerificationItems,
  getRepoOverviewItems,
  getRepoTargetItems,
} from './artifacts.ts';

type Language = 'zh-CN' | 'en-US';

interface NormalizeResearchWorkspaceParams {
  language?: Language | string;
  workspace?: Partial<ResearchWorkspace> | null;
  mode?: GenerationMode;
  requirement?: string;
  toolPolicy?: Partial<ToolPolicy>;
  paperInputs?: PaperInputState[];
  paperContext?: PaperContext;
  researchSources?: ResearchSourceSummary[];
  researchArtifacts?: ResearchArtifact[];
  claimCandidates?: PaperClaimCandidate[];
  repoTarget?: ResearchRepoTarget;
  selectedPaperId?: string | null;
  selectedEvidenceRefIds?: string[];
}

export function buildResearchContextSignature(params: {
  mode?: GenerationMode;
  requirement?: string;
  paperInputs?: PaperInputState[];
  toolPolicy?: Partial<ToolPolicy>;
}): string {
  return JSON.stringify({
    mode: params.mode || 'lesson',
    requirement: cleanInline(params.requirement),
    paperInputs: (params.paperInputs || []).map((input) => ({
      id: cleanInline(input.id),
      title: cleanInline(input.title),
      parsedPdfTextLength: cleanInline(input.parsedPdfText).length,
    })),
    toolPolicy: {
      allowWebSearch: Boolean(params.toolPolicy?.allowWebSearch),
      allowAcademicSearch: Boolean(params.toolPolicy?.allowAcademicSearch),
      allowDerivationCheck: Boolean(params.toolPolicy?.allowDerivationCheck),
      evidenceDiscipline: params.toolPolicy?.evidenceDiscipline || 'display',
    },
  });
}

export function normalizeResearchWorkspace(
  params: NormalizeResearchWorkspaceParams = {},
): ResearchWorkspace {
  const language = params.language === 'en-US' ? 'en-US' : 'zh-CN';
  const paperInputs = normalizePaperInputs(
    params.workspace?.paperInputs ?? params.paperInputs,
  );
  const researchArtifacts = normalizeArtifacts(
    params.workspace?.researchArtifacts ?? params.researchArtifacts,
  );
  const computedContextSignature = shouldComputeContextSignature(params)
    ? buildResearchContextSignature({
        mode: params.mode,
        requirement: params.requirement,
        paperInputs,
        toolPolicy: params.toolPolicy,
      })
    : '';
  const storedContextSignature = cleanInline(params.workspace?.contextSignature);
  const contextSignature =
    computedContextSignature || storedContextSignature || undefined;
  const isStale =
    Boolean(
      computedContextSignature &&
        storedContextSignature &&
        computedContextSignature !== storedContextSignature,
    );
  const researchSources = normalizeResearchSources(
    isStale ? undefined : params.workspace?.researchSources ?? params.researchSources,
    researchArtifacts,
  );
  const paperContext = normalizePaperContext(
    params.workspace?.paperContext ?? params.paperContext,
    isStale ? undefined : researchArtifacts,
  );
  const selectedPaperId = normalizeSelectedPaperId(
    params.workspace?.selectedPaperId ?? params.selectedPaperId,
    paperContext,
  );
  const selectedEvidenceRefIds = normalizeSelectedEvidenceRefIds(
    params.workspace?.selectedEvidenceRefIds ?? params.selectedEvidenceRefIds,
    paperContext,
  );
  const claimCandidates = isStale
    ? undefined
    : normalizeClaimCandidates({
        claimCandidates: params.claimCandidates,
        paperContext,
        language,
      });
  const repoTarget = normalizeRepoTarget(
    params.workspace?.repoTarget ?? params.repoTarget,
    researchArtifacts,
  );
  const knowledgeBase = normalizeKnowledgeBase(
    isStale ? undefined : params.workspace?.knowledgeBase,
    contextSignature,
  );
  const jobs = normalizeJobs(isStale ? undefined : params.workspace?.jobs);
  const workflow = normalizeResearchWorkflowState(params.workspace?.workflow, isStale);
  const bootstrapSignature = cleanInline(params.workspace?.bootstrapSignature) || undefined;
  const bootstrapStatus = isStale
    ? ('stale' as const)
    : normalizeBootstrapStatus(params.workspace?.bootstrapStatus);
  const lastBootstrapAt = normalizeTimestamp(params.workspace?.lastBootstrapAt);
  const lastBootstrapError = cleanInline(params.workspace?.lastBootstrapError) || undefined;

  return {
    paperInputs,
    paperContext,
    researchSources,
    researchArtifacts,
    claimCandidates,
    repoTarget,
    knowledgeBase,
    jobs,
    selectedPaperId,
    selectedEvidenceRefIds,
    contextSignature,
    bootstrapStatus,
    bootstrapSignature,
    lastBootstrapAt: lastBootstrapAt || undefined,
    lastBootstrapError,
    workflow,
  };
}

export function applyResearchWorkspacePatch(params: {
  language?: Language | string;
  workspace?: ResearchWorkspace | null;
  patch?: ResearchWorkspacePatch | null;
}): ResearchWorkspace {
  return normalizeResearchWorkspace({
    language: params.language,
    workspace: {
      ...(params.workspace || {}),
      ...(params.patch || {}),
    },
  });
}

export function normalizeResearchTaskSelection(params: {
  selection?: ResearchTaskSelection | null;
  workspace?: ResearchWorkspace | null;
}): ResearchTaskSelection | undefined {
  const paperInputId =
    params.selection?.paperInputId ??
    params.workspace?.selectedPaperId ??
    null;
  const evidenceRefIds = dedupeStrings(
    params.selection?.evidenceRefIds ??
      params.workspace?.selectedEvidenceRefIds ??
      [],
  );
  const selectionLabel = cleanInline(params.selection?.selectionLabel);

  if (!paperInputId && evidenceRefIds.length === 0 && !selectionLabel) {
    return undefined;
  }

  return {
    paperInputId,
    evidenceRefIds,
    selectionLabel,
  };
}

export function buildResearchSelectionLabel(params: {
  language: Language;
  workspace?: ResearchWorkspace | null;
  selection?: ResearchTaskSelection | null;
}): string | undefined {
  const explicitLabel = cleanInline(params.selection?.selectionLabel);
  if (explicitLabel) return explicitLabel;

  const paperInputId =
    params.selection?.paperInputId ?? params.workspace?.selectedPaperId ?? null;
  const evidenceRefIds = dedupeStrings(
    params.selection?.evidenceRefIds ??
      params.workspace?.selectedEvidenceRefIds ??
      [],
  );

  if (paperInputId && params.workspace?.paperInputs?.length) {
    const matched = params.workspace.paperInputs.find((item) => item.id === paperInputId);
    if (matched?.title) {
      return matched.title;
    }
  }

  if (evidenceRefIds.length > 0) {
    return params.language === 'zh-CN'
      ? `选中 ${evidenceRefIds.length} 条证据`
      : `${evidenceRefIds.length} selected evidence items`;
  }

  return undefined;
}

export function getClaimCandidatesForWorkspace(params: {
  language: Language;
  workspace: ResearchWorkspace;
  selection?: ResearchTaskSelection;
  fallbackClaims?: PaperClaimCandidate[];
}): PaperClaimCandidate[] {
  const paperContext = params.workspace.paperContext;
  if (!paperContext) return [];

  const baseClaims =
    params.fallbackClaims && params.fallbackClaims.length > 0
      ? params.fallbackClaims
      : params.workspace.claimCandidates && params.workspace.claimCandidates.length > 0
        ? params.workspace.claimCandidates
        : buildPaperClaimCandidates(paperContext, params.language);

  const selection = normalizeResearchTaskSelection({
    selection: params.selection,
    workspace: params.workspace,
  });
  if (!selection) return baseClaims;

  return baseClaims.filter((claim) => {
    const sources = collectClaimVerificationSources({
      claim,
      paperContext,
      strategy: 'local',
      researchSources: params.workspace.researchSources,
    });
    return sourceMatchesSelection(sources, paperContext, selection);
  });
}

export function filterVerificationSourcesForSelection<
  T extends {
    paperInputId?: string;
    evidenceRefId?: string;
  },
>(
  sources: T[],
  selection?: ResearchTaskSelection,
): T[] {
  if (!selection) return sources;

  const selectedEvidenceIds = new Set(dedupeStrings(selection.evidenceRefIds || []));
  const filtered = sources.filter((source) => {
    if (selectedEvidenceIds.size > 0) {
      return Boolean(source.evidenceRefId && selectedEvidenceIds.has(source.evidenceRefId));
    }
    if (selection.paperInputId) {
      return source.paperInputId === selection.paperInputId;
    }
    return true;
  });

  return filtered;
}

export function buildPaperInputReferences(
  paperInputs?: PaperInputState[],
): PaperInputReference[] | undefined {
  if (!paperInputs || paperInputs.length === 0) return undefined;
  return paperInputs.map((input) => ({
    id: input.id,
    title: input.title,
  }));
}

export function normalizeStageResearchState(stage: Stage): Stage {
  const language = stage.language === 'en-US' ? 'en-US' : 'zh-CN';
  const paperInputs = (stage.paperInputs || []).map((input) => ({
    id: input.id,
    title: input.title,
  })) as PaperInputState[];
  const researchWorkspace = normalizeResearchWorkspace({
    language,
    workspace: stage.researchWorkspace,
    paperInputs,
    paperContext: stage.paperContext,
    researchSources: stage.researchSources,
    researchArtifacts: stage.researchArtifacts,
  });

  return {
    ...stage,
    researchWorkspace,
    paperInputs: buildPaperInputReferences(researchWorkspace.paperInputs),
    paperContext: researchWorkspace.paperContext,
    researchSources: researchWorkspace.researchSources,
    researchArtifacts: researchWorkspace.researchArtifacts,
  };
}

export function mergeClaimVerificationsIntoWorkspace(params: {
  language: Language;
  workspace: ResearchWorkspace;
  claimVerifications: PaperClaimVerification[];
  artifact?: ResearchArtifact;
}): ResearchWorkspace {
  const paperContext = params.workspace.paperContext;
  const mergedClaimVerifications =
    paperContext?.claimVerifications
      ? mergePaperClaimVerifications(
          paperContext.claimVerifications,
          params.claimVerifications,
        )
      : params.claimVerifications;

  const nextArtifacts = params.artifact
    ? upsertArtifacts(params.workspace.researchArtifacts, params.artifact)
    : params.workspace.researchArtifacts;

  return normalizeResearchWorkspace({
    language: params.language,
    workspace: {
      ...params.workspace,
      paperContext: paperContext
        ? {
            ...paperContext,
            claimVerifications: mergedClaimVerifications,
          }
        : paperContext,
      researchArtifacts: nextArtifacts,
    },
  });
}

export function upsertResearchJob(params: {
  language?: Language | string;
  workspace?: ResearchWorkspace | null;
  job: ResearchJob;
}): ResearchWorkspace {
  const existingJobs = params.workspace?.jobs || [];
  const nextJobs = [...existingJobs.filter((item) => item.id !== params.job.id), params.job]
    .sort((a, b) => a.updatedAt - b.updatedAt)
    .slice(-12);

  return normalizeResearchWorkspace({
    language: params.language,
    workspace: {
      ...(params.workspace || {}),
      jobs: nextJobs,
    },
  });
}

function normalizePaperInputs(
  paperInputs?: PaperInputState[],
): PaperInputState[] | undefined {
  if (!paperInputs || paperInputs.length === 0) return undefined;
  return paperInputs.map((input) => ({ ...input }));
}

function normalizeKnowledgeBase(
  knowledgeBase?: ResearchKnowledgeBase,
  contextSignature?: string,
): ResearchKnowledgeBase | undefined {
  if (!knowledgeBase?.provider) return undefined;

  const files = (knowledgeBase.files || []).map((file) => ({
    ...file,
    fileId: cleanInline(file.fileId) || undefined,
    vectorStoreFileId: cleanInline(file.vectorStoreFileId) || undefined,
    filename: cleanInline(file.filename) || undefined,
    paperInputId: cleanInline(file.paperInputId) || undefined,
    paperTitle: cleanInline(file.paperTitle) || undefined,
    attributes: file.attributes || undefined,
  }));

  return {
    provider: knowledgeBase.provider,
    status: knowledgeBase.status || 'idle',
    contextSignature:
      cleanInline(knowledgeBase.contextSignature) || contextSignature || undefined,
    vectorStoreId: cleanInline(knowledgeBase.vectorStoreId) || undefined,
    files,
    lastError: cleanInline(knowledgeBase.lastError) || undefined,
    updatedAt: normalizeTimestamp(knowledgeBase.updatedAt) || Date.now(),
  };
}

function normalizeJobs(jobs?: ResearchJob[]): ResearchJob[] | undefined {
  if (!jobs || jobs.length === 0) return undefined;

  const normalized = jobs
    .filter((job) => cleanInline(job.id))
    .map((job) => ({
      ...job,
      message: cleanInline(job.message) || 'Research job update',
      phase: cleanInline(job.phase) || undefined,
      selectionLabel: cleanInline(job.selectionLabel) || undefined,
      planSignature: cleanInline(job.planSignature) || undefined,
      pollUrl: cleanInline(job.pollUrl) || undefined,
      cancelUrl: cleanInline(job.cancelUrl) || undefined,
      responseId: cleanInline(job.responseId) || undefined,
      resultSummary: cleanInline(job.resultSummary) || undefined,
      error: cleanInline(job.error) || undefined,
      createdAt: normalizeTimestamp(job.createdAt) || Date.now(),
      updatedAt: normalizeTimestamp(job.updatedAt) || Date.now(),
      completedAt: normalizeTimestamp(job.completedAt) || undefined,
      canCancel: Boolean(job.canCancel),
    }))
    .sort((a, b) => a.updatedAt - b.updatedAt);

  return normalized.length > 0 ? normalized : undefined;
}

function normalizePaperContext(
  paperContext: PaperContext | undefined,
  researchArtifacts: ResearchArtifact[] | undefined,
): PaperContext | undefined {
  if (!paperContext) return paperContext;

  const artifactClaimVerifications = getClaimVerificationItems(researchArtifacts).map(
    ({ itemType: _itemType, ...claim }) => claim,
  );
  if (artifactClaimVerifications.length === 0) {
    return paperContext;
  }

  return {
    ...paperContext,
    claimVerifications: mergePaperClaimVerifications(
      paperContext.claimVerifications,
      artifactClaimVerifications,
    ),
  };
}

function normalizeResearchSources(
  researchSources: ResearchSourceSummary[] | undefined,
  researchArtifacts: ResearchArtifact[] | undefined,
): ResearchSourceSummary[] | undefined {
  if (researchSources && researchSources.length > 0) {
    return dedupeSources(researchSources);
  }

  const artifactSources = getAcademicSearchItems(researchArtifacts).map((item) => ({
    title: item.title,
    url: item.url,
    summary: item.summary,
  }));
  return artifactSources.length > 0 ? dedupeSources(artifactSources) : undefined;
}

function normalizeArtifacts(
  researchArtifacts?: ResearchArtifact[],
): ResearchArtifact[] | undefined {
  if (!researchArtifacts || researchArtifacts.length === 0) return undefined;
  return [...researchArtifacts].sort((a, b) => a.createdAt - b.createdAt);
}

function normalizeClaimCandidates(params: {
  claimCandidates?: PaperClaimCandidate[];
  paperContext?: PaperContext;
  language: Language;
}): PaperClaimCandidate[] | undefined {
  if (params.claimCandidates && params.claimCandidates.length > 0) {
    return params.claimCandidates;
  }
  if (!params.paperContext) return undefined;
  return buildPaperClaimCandidates(params.paperContext, params.language);
}

function normalizeRepoTarget(
  repoTarget: ResearchRepoTarget | undefined,
  researchArtifacts: ResearchArtifact[] | undefined,
): ResearchRepoTarget | undefined {
  const inferredTarget = inferRepoTargetFromArtifacts(researchArtifacts);
  const nextTarget = repoTarget || inferredTarget;
  const path = cleanInline(nextTarget?.path);
  if (!path) return undefined;

  return {
    kind: 'workspace',
    path,
    focus: normalizeRepoFocuses(nextTarget?.focus),
    subpath: cleanInline(nextTarget?.subpath) || undefined,
  };
}

function inferRepoTargetFromArtifacts(
  researchArtifacts: ResearchArtifact[] | undefined,
): ResearchRepoTarget | undefined {
  const overview = getRepoOverviewItems(researchArtifacts)[0];
  if (overview?.path) {
    return {
      kind: 'workspace',
      path: overview.path,
      focus: normalizeRepoFocuses(overview.focus),
    };
  }

  const target = getRepoTargetItems(researchArtifacts)[0];
  if (target?.path) {
    return {
      kind: 'workspace',
      path: target.path,
    };
  }

  return undefined;
}

function normalizeRepoFocuses(
  focuses: ResearchRepoFocus[] | undefined,
): ResearchRepoFocus[] | undefined {
  const nextFocuses = dedupeStrings(focuses || []).filter(isRepoFocus);
  return nextFocuses.length > 0 ? nextFocuses : undefined;
}

function normalizeSelectedPaperId(
  selectedPaperId: string | null | undefined,
  paperContext: PaperContext | undefined,
): string | null | undefined {
  if (!selectedPaperId) return null;
  if (paperContext?.kind !== 'compare') return null;
  return paperContext.papers.some((paper) => paper.id === selectedPaperId)
    ? selectedPaperId
    : null;
}

function normalizeSelectedEvidenceRefIds(
  selectedEvidenceRefIds: string[] | undefined,
  paperContext: PaperContext | undefined,
): string[] | undefined {
  const nextIds = dedupeStrings(selectedEvidenceRefIds || []);
  if (nextIds.length === 0) return undefined;
  if (!paperContext) return nextIds;

  const allowedIds = new Set(paperContext.evidenceRefs.map((ref) => ref.id));
  const filtered = nextIds.filter((id) => allowedIds.has(id));
  return filtered.length > 0 ? filtered : undefined;
}

function normalizeResearchWorkflowState(
  workflow: ResearchWorkflowState | undefined,
  isStale = false,
): ResearchWorkflowState | undefined {
  if (!workflow) return undefined;

  const currentPlan = isStale ? undefined : normalizeWorkflowPlan(workflow.currentPlan);
  const recentRuns = normalizeWorkflowRuns(workflow.recentRuns);
  const lastCompletedSignature = isStale
    ? ''
    : cleanInline(workflow.lastCompletedSignature);
  const lastCompletedAt = isStale ? 0 : normalizeTimestamp(workflow.lastCompletedAt);

  if (!currentPlan && !recentRuns && !lastCompletedSignature && !lastCompletedAt) {
    return undefined;
  }

  return {
    currentPlan,
    recentRuns,
    lastCompletedSignature: lastCompletedSignature || undefined,
    lastCompletedAt: lastCompletedAt || undefined,
  };
}

function normalizeWorkflowPlan(
  plan: ResearchWorkflowPlan | undefined,
): ResearchWorkflowPlan | undefined {
  if (!plan) return undefined;
  const signature = cleanInline(plan.signature);
  const steps = (plan.steps || [])
    .filter((step) => cleanInline(step.id) && step.task)
    .map((step) => ({
      id: cleanInline(step.id),
      task: step.task,
      optional: Boolean(step.optional),
      selectionLabel: cleanInline(step.selectionLabel) || undefined,
    }));

  if (!signature || steps.length === 0) {
    return undefined;
  }

  return {
    intent: plan.intent,
    trigger: normalizeWorkflowTrigger(plan.trigger),
    mode: plan.mode,
    signature,
    selectionLabel: cleanInline(plan.selectionLabel) || undefined,
    query: cleanInline(plan.query) || undefined,
    steps,
    createdAt: normalizeTimestamp(plan.createdAt) || Date.now(),
  };
}

function normalizeWorkflowRuns(
  runs: ResearchWorkflowRun[] | undefined,
): ResearchWorkflowRun[] | undefined {
  if (!runs || runs.length === 0) return undefined;

  const normalized = runs
    .filter((run) => cleanInline(run.planSignature) && cleanInline(run.stepId) && run.task)
    .map((run) => ({
      ...run,
      planSignature: cleanInline(run.planSignature),
      trigger: normalizeWorkflowTrigger(run.trigger),
      stepId: cleanInline(run.stepId),
      selectionLabel: cleanInline(run.selectionLabel) || undefined,
      summary: cleanInline(run.summary) || undefined,
      error: cleanInline(run.error) || undefined,
      warnings: dedupeStrings(run.warnings || []),
      startedAt: normalizeTimestamp(run.startedAt) || Date.now(),
      completedAt:
        normalizeTimestamp(run.completedAt) ||
        normalizeTimestamp(run.startedAt) ||
        Date.now(),
    }))
    .sort((a, b) => a.startedAt - b.startedAt);

  return normalized.length > 0 ? normalized : undefined;
}

function sourceMatchesSelection(
  sources: Array<{ paperInputId?: string; evidenceRefId?: string }>,
  paperContext: PaperContext,
  selection: ResearchTaskSelection,
): boolean {
  const selectedEvidenceIds = new Set(dedupeStrings(selection.evidenceRefIds || []));
  if (selectedEvidenceIds.size > 0) {
    return sources.some(
      (source) =>
        Boolean(source.evidenceRefId && selectedEvidenceIds.has(source.evidenceRefId)),
    );
  }

  if (selection.paperInputId) {
    if (paperContext.kind !== 'compare') {
      return true;
    }
    return sources.some((source) => source.paperInputId === selection.paperInputId);
  }

  return true;
}

function upsertArtifacts(
  researchArtifacts: ResearchArtifact[] | undefined,
  artifact: ResearchArtifact,
): ResearchArtifact[] {
  const existing = researchArtifacts || [];
  const next = existing.filter((item) => item.kind !== artifact.kind);
  next.push(artifact);
  return next.sort((a, b) => a.createdAt - b.createdAt);
}

function dedupeSources(
  sources: ResearchSourceSummary[],
): ResearchSourceSummary[] {
  const seen = new Set<string>();
  return sources.filter((source) => {
    const key = `${cleanInline(source.title)}::${cleanInline(source.url)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function dedupeStrings(values: string[]): string[] {
  return [...new Set(values.map((value) => cleanInline(value)).filter(Boolean))];
}

function shouldComputeContextSignature(
  params: NormalizeResearchWorkspaceParams,
): boolean {
  return (
    params.mode !== undefined ||
    params.requirement !== undefined ||
    params.toolPolicy !== undefined
  );
}

function normalizeBootstrapStatus(
  status: ResearchWorkspace['bootstrapStatus'],
): ResearchBootstrapStatus {
  switch (status) {
    case 'running':
    case 'ready':
    case 'needs_review':
    case 'failed':
    case 'stale':
      return status;
    default:
      return 'idle';
  }
}

function normalizeWorkflowTrigger(
  trigger: ResearchWorkflowPlan['trigger'] | ResearchWorkflowRun['trigger'] | undefined,
): ResearchWorkflowTrigger {
  switch (trigger) {
    case 'manual_deepen':
    case 'manual_repo_scan':
      return trigger;
    default:
      return 'auto_bootstrap';
  }
}

function isRepoFocus(value: string): value is ResearchRepoFocus {
  return (
    value === 'entrypoints' ||
    value === 'training' ||
    value === 'inference' ||
    value === 'configs'
  );
}

function cleanInline(text: string | null | undefined): string {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function normalizeTimestamp(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.trunc(value)
    : 0;
}
