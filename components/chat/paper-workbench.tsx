'use client';

import { type ReactNode, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  BookOpenText,
  CircleHelp,
  ExternalLink,
  FileSearch,
  FlaskConical,
  ListChecks,
  ShieldCheck,
  Sigma,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import {
  InlineCitationCard,
  InlineCitationCardBody,
  InlineCitationCardTrigger,
  InlineCitationSource,
} from '@/components/ai-elements/inline-citation';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/hooks/use-i18n';
import { useStageStore } from '@/lib/store';
import { getCurrentModelConfig } from '@/lib/utils/model-config';
import { useSettingsStore } from '@/lib/store/settings';
import { Button } from '@/components/ui/button';
import {
  getAcademicSearchItems,
  getClaimVerificationItems,
  getDerivationCheckItems,
  getRepoEntryItems,
  getRepoModuleItems,
  getRepoOverviewItems,
  getResearchArtifact,
} from '@/lib/research/artifacts';
import {
  applyResearchWorkspacePatch,
  buildResearchSelectionLabel,
  normalizeResearchWorkspace,
  upsertResearchJob,
} from '@/lib/research/workspace';
import {
  getSceneEvidenceStatusLabel,
  getSceneEvidenceSummaryForScene,
  getStageClaimVerificationCounts,
} from '@/lib/generation/evidence-discipline';
import type {
  ClaimVerificationSource,
  DerivationCheckArtifactItem,
  PaperClaimVerification,
  PaperEvidenceRef,
  PaperSection,
  ResearchJob,
  ResearchPlanIntent,
  ResearchSourceSummary,
  ResearchRepoFocus,
  ResearchRepoTarget,
  ResearchWorkflowRun,
  SceneEvidenceStatus,
  SceneEvidenceSummary,
  ResearchTaskSelection,
  ResearchWorkspacePatch,
  ToolPolicy,
} from '@/lib/types/generation';

const SECTION_ORDER: PaperSection[] = [
  'overview',
  'problem',
  'method',
  'formula_or_reasoning',
  'experiment',
  'limitations',
  'quiz',
];

const KIND_STYLES: Record<PaperEvidenceRef['kind'], string> = {
  formula:
    'border-cyan-200/70 bg-cyan-50 text-cyan-700 dark:border-cyan-800/60 dark:bg-cyan-950/30 dark:text-cyan-300',
  figure:
    'border-indigo-200/70 bg-indigo-50 text-indigo-700 dark:border-indigo-800/60 dark:bg-indigo-950/30 dark:text-indigo-300',
  table:
    'border-emerald-200/70 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/30 dark:text-emerald-300',
  search:
    'border-amber-200/70 bg-amber-50 text-amber-700 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-300',
  retrieval:
    'border-sky-200/70 bg-sky-50 text-sky-700 dark:border-sky-800/60 dark:bg-sky-950/30 dark:text-sky-300',
  'claim-gap':
    'border-rose-200/70 bg-rose-50 text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/30 dark:text-rose-300',
};

const CLAIM_STATUS_ORDER: Array<PaperClaimVerification['status']> = [
  'verified',
  'needs_review',
  'not_found',
];

const CLAIM_STATUS_STYLES: Record<PaperClaimVerification['status'], string> = {
  verified:
    'border-emerald-200/70 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/30 dark:text-emerald-300',
  needs_review:
    'border-amber-200/70 bg-amber-50 text-amber-700 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-300',
  not_found:
    'border-slate-200/70 bg-slate-50 text-slate-700 dark:border-slate-700/60 dark:bg-slate-900/40 dark:text-slate-300',
};

const SCENE_EVIDENCE_STATUS_STYLES: Record<SceneEvidenceStatus, string> = {
  supported:
    'border-emerald-200/70 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/30 dark:text-emerald-300',
  guarded:
    'border-amber-200/70 bg-amber-50 text-amber-700 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-300',
  missing_support:
    'border-rose-200/70 bg-rose-50 text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/30 dark:text-rose-300',
};

const DEFAULT_REPO_TARGET: ResearchRepoTarget = {
  kind: 'workspace',
  path: '.',
  focus: ['entrypoints', 'configs'],
};

const REPO_FOCUS_OPTIONS: ResearchRepoFocus[] = ['entrypoints', 'configs', 'training', 'inference'];

interface PaperWorkbenchProps {
  currentSceneId?: string | null;
}

export function ResearchWorkbench({ currentSceneId }: PaperWorkbenchProps) {
  const { t } = useI18n();
  const stage = useStageStore((state) => state.stage);
  const scenes = useStageStore((state) => state.scenes);
  const setCurrentSceneId = useStageStore((state) => state.setCurrentSceneId);
  const updateStage = useStageStore((state) => state.updateStage);
  const webSearchProviderId = useSettingsStore((state) => state.webSearchProviderId);
  const webSearchConfig = useSettingsStore(
    (state) => state.webSearchProvidersConfig?.[webSearchProviderId],
  );
  const [expandedClaimIds, setExpandedClaimIds] = useState<Record<string, boolean>>({});
  const [verificationError, setVerificationError] = useState<string | null>(null);
  const [runningWorkflowKey, setRunningWorkflowKey] = useState<string | null>(null);
  const [activeResearchJob, setActiveResearchJob] = useState<ResearchJob | null>(null);
  const [isPending, startTransition] = useTransition();

  const language = stage?.language === 'en-US' ? 'en-US' : 'zh-CN';
  const workspace = useMemo(
    () =>
      stage
        ? normalizeResearchWorkspace({
            language,
            workspace: stage.researchWorkspace,
            paperContext: stage.paperContext,
            researchSources: stage.researchSources,
            researchArtifacts: stage.researchArtifacts,
            paperInputs: (stage.paperInputs || []).map((input) => ({
              id: input.id,
              title: input.title,
            })),
          })
        : undefined,
    [language, stage],
  );
  const stageRef = useRef(stage);
  const workspaceRef = useRef(workspace);
  const activeResearchJobRef = useRef<ResearchJob | null>(null);
  const pollAbortControllerRef = useRef<AbortController | null>(null);
  const context = workspace?.paperContext;
  const isCompareContext = context?.kind === 'compare';
  const repoTarget = workspace?.repoTarget || DEFAULT_REPO_TARGET;
  const selectedPaperId = workspace?.selectedPaperId ?? null;
  const selectedEvidenceRefIds = useMemo(
    () => workspace?.selectedEvidenceRefIds || [],
    [workspace?.selectedEvidenceRefIds],
  );
  const canUseWebSupplement = Boolean(
    stage?.toolPolicy?.allowWebSearch && workspace?.researchSources?.length,
  );
  const claimVerificationArtifact = getResearchArtifact(
    workspace?.researchArtifacts,
    'claim_verify',
  );
  const academicSearchArtifact = getResearchArtifact(
    workspace?.researchArtifacts,
    'academic_search',
  );
  const derivationArtifact = getResearchArtifact(workspace?.researchArtifacts, 'derivation_check');
  const repoReadArtifact = getResearchArtifact(workspace?.researchArtifacts, 'repo_read');
  const workflow = workspace?.workflow;
  const recentJobs = useMemo(
    () => [...(workspace?.jobs || [])].sort((a, b) => b.updatedAt - a.updatedAt),
    [workspace?.jobs],
  );
  const latestRunningJob = useMemo(
    () => recentJobs.find((job) => job.status === 'queued' || job.status === 'running') || null,
    [recentJobs],
  );

  const scenesBySection = useMemo(
    () =>
      new Map(
        scenes
          .filter((scene) => scene.paperSection)
          .sort((a, b) => a.order - b.order)
          .map((scene) => [scene.paperSection as PaperSection, scene]),
      ),
    [scenes],
  );

  const orderedEvidenceRefs = useMemo(() => {
    if (!context) return [];
    return [...context.evidenceRefs].sort((a, b) => {
      const aIndex = a.sceneSection ? SECTION_ORDER.indexOf(a.sceneSection) : SECTION_ORDER.length;
      const bIndex = b.sceneSection ? SECTION_ORDER.indexOf(b.sceneSection) : SECTION_ORDER.length;
      return aIndex - bIndex;
    });
  }, [context]);

  const evidenceById = useMemo(
    () => new Map((context?.evidenceRefs || []).map((ref) => [ref.id, ref] as const)),
    [context],
  );

  const orderedClaimVerifications = useMemo(() => {
    if (!context) return [];
    const claimVerifications =
      getClaimVerificationItems(workspace?.researchArtifacts).map(
        ({ itemType: _itemType, ...claim }) => claim,
      ) || [];
    const effectiveClaimVerifications =
      claimVerifications.length > 0 ? claimVerifications : context.claimVerifications;

    return [...effectiveClaimVerifications].sort((a, b) => {
      const statusDiff =
        CLAIM_STATUS_ORDER.indexOf(a.status) - CLAIM_STATUS_ORDER.indexOf(b.status);
      if (statusDiff !== 0) return statusDiff;
      return SECTION_ORDER.indexOf(a.sceneSection) - SECTION_ORDER.indexOf(b.sceneSection);
    });
  }, [context, workspace?.researchArtifacts]);

  const derivationChecks = useMemo(
    () => getDerivationCheckItems(workspace?.researchArtifacts) as DerivationCheckArtifactItem[],
    [workspace?.researchArtifacts],
  );
  const repoOverview = useMemo(
    () => getRepoOverviewItems(workspace?.researchArtifacts)[0],
    [workspace?.researchArtifacts],
  );
  const repoEntries = useMemo(
    () => getRepoEntryItems(workspace?.researchArtifacts),
    [workspace?.researchArtifacts],
  );
  const repoModules = useMemo(
    () => getRepoModuleItems(workspace?.researchArtifacts),
    [workspace?.researchArtifacts],
  );
  const hasRepoCapability = Boolean(
    stage?.toolPolicy?.allowRepoRead ||
    repoReadArtifact ||
    repoOverview ||
    repoEntries.length > 0 ||
    repoModules.length > 0,
  );
  const activeRepoPath = repoOverview?.path || repoTarget.path;

  const backgroundSources = useMemo(() => {
    const artifactSources = academicSearchArtifact?.sources?.length
      ? academicSearchArtifact.sources
      : getAcademicSearchItems(workspace?.researchArtifacts).map((item) => ({
          title: item.title,
          url: item.url,
          summary: item.summary,
        }));

    if (artifactSources.length > 0) {
      return artifactSources;
    }

    return (workspace?.researchSources || []) as ResearchSourceSummary[];
  }, [academicSearchArtifact?.sources, workspace?.researchArtifacts, workspace?.researchSources]);

  const filteredEvidenceRefs = useMemo(() => {
    return orderedEvidenceRefs.filter((ref) => {
      if (selectedPaperId && ref.paperInputId && ref.paperInputId !== selectedPaperId) {
        return false;
      }
      if (selectedEvidenceRefIds.length > 0 && !selectedEvidenceRefIds.includes(ref.id)) {
        return false;
      }
      return true;
    });
  }, [orderedEvidenceRefs, selectedEvidenceRefIds, selectedPaperId]);

  const filteredClaimVerifications = useMemo(() => {
    return orderedClaimVerifications.filter((claim) => {
      if (selectedEvidenceRefIds.length > 0) {
        const claimEvidenceIds = [
          ...claim.evidenceRefIds,
          ...(claim.targetEvidenceRefIds || []),
          ...claim.sources
            .map((source) => source.evidenceRefId)
            .filter((evidenceRefId): evidenceRefId is string => Boolean(evidenceRefId)),
        ];
        if (
          !claimEvidenceIds.some((evidenceRefId) => selectedEvidenceRefIds.includes(evidenceRefId))
        ) {
          return false;
        }
      }
      if (!selectedPaperId) return true;
      const sourcePaperIds = claim.sources
        .map((source) => source.paperInputId)
        .filter((paperInputId): paperInputId is string => Boolean(paperInputId));
      const evidencePaperIds = claim.evidenceRefIds
        .map((id) => evidenceById.get(id)?.paperInputId)
        .filter((paperInputId): paperInputId is string => Boolean(paperInputId));
      if (sourcePaperIds.length === 0 && evidencePaperIds.length === 0) {
        return true;
      }
      return [...sourcePaperIds, ...evidencePaperIds].includes(selectedPaperId);
    });
  }, [evidenceById, orderedClaimVerifications, selectedEvidenceRefIds, selectedPaperId]);

  const groupedClaimVerifications = useMemo(
    () =>
      CLAIM_STATUS_ORDER.map((status) => ({
        status,
        items: filteredClaimVerifications.filter((item) => item.status === status),
      })),
    [filteredClaimVerifications],
  );
  const activeSelectionLabel = useMemo(
    () =>
      buildResearchSelectionLabel({
        language,
        workspace,
        selection:
          selectedEvidenceRefIds.length > 0 || selectedPaperId
            ? {
                paperInputId: selectedPaperId,
                evidenceRefIds:
                  selectedEvidenceRefIds.length > 0 ? selectedEvidenceRefIds : undefined,
              }
            : undefined,
      }),
    [language, selectedEvidenceRefIds, selectedPaperId, workspace],
  );
  const currentWorkflowRuns = useMemo(() => {
    if (!workflow?.currentPlan?.signature) return [];
    return (workflow.recentRuns || [])
      .filter((run) => run.planSignature === workflow.currentPlan?.signature)
      .sort((a, b) => a.startedAt - b.startedAt);
  }, [workflow?.currentPlan?.signature, workflow?.recentRuns]);
  const isBootstrapRunning = runningWorkflowKey === '__bootstrap__';
  const isDeepenRunning = runningWorkflowKey === '__deepen__';
  const isRepoScanRunning = runningWorkflowKey === '__repo_scan__';
  const stageClaimCounts = useMemo(
    () => getStageClaimVerificationCounts(orderedClaimVerifications),
    [orderedClaimVerifications],
  );
  const currentSceneEvidenceSummary = useMemo<SceneEvidenceSummary | undefined>(() => {
    const currentScene = scenes.find((scene) => scene.id === currentSceneId);
    if (!currentScene) return undefined;
    return getSceneEvidenceSummaryForScene({
      language,
      scene: currentScene,
      paperContext: context,
      evidenceDiscipline: stage?.toolPolicy?.evidenceDiscipline,
    });
  }, [context, currentSceneId, language, scenes, stage?.toolPolicy?.evidenceDiscipline]);

  useEffect(() => {
    stageRef.current = stage;
  }, [stage]);

  useEffect(() => {
    workspaceRef.current = workspace;
  }, [workspace]);

  useEffect(() => {
    activeResearchJobRef.current = activeResearchJob;
  }, [activeResearchJob]);

  useEffect(() => {
    return () => {
      pollAbortControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!latestRunningJob) {
      setActiveResearchJob(recentJobs[0] || null);
      return;
    }
    if (
      pollAbortControllerRef.current &&
      activeResearchJobRef.current?.id === latestRunningJob.id
    ) {
      return;
    }

    void pollResearchJobUntilResolved(latestRunningJob).catch((error) => {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return;
      }
      setVerificationError(
        error instanceof Error
          ? error.message
          : localize(language, '研究后台任务执行失败。', 'The background research job failed.'),
      );
      setRunningWorkflowKey(null);
    });
  }, [language, latestRunningJob, recentJobs]);

  const toggleClaimEvidence = (claimId: string) => {
    setExpandedClaimIds((current) => ({
      ...current,
      [claimId]: !current[claimId],
    }));
  };

  const buildApiHeaders = (toolPolicy?: Partial<ToolPolicy>) => {
    const modelConfig = getCurrentModelConfig();
    return {
      'Content-Type': 'application/json',
      'x-model': modelConfig.modelString,
      'x-api-key': modelConfig.apiKey,
      'x-base-url': modelConfig.baseUrl,
      'x-provider-type': modelConfig.providerType || '',
      'x-requires-api-key': modelConfig.requiresApiKey ? 'true' : 'false',
      'x-web-search-api-key': webSearchConfig?.apiKey || '',
      'x-web-search-provider': webSearchProviderId || '',
      'x-web-search-base-url': webSearchConfig?.baseUrl || '',
      'x-web-search-enabled': String(toolPolicy?.allowWebSearch ?? false),
    };
  };

  const applyWorkspaceUpdate = (data: {
    workspacePatch?: ResearchWorkspacePatch;
    job?: ResearchJob;
  }) => {
    const currentStage = stageRef.current;
    const currentWorkspace = workspaceRef.current;
    if (!currentStage || !currentWorkspace) return currentWorkspace;

    let nextWorkspace = applyResearchWorkspacePatch({
      language,
      workspace: currentWorkspace,
      patch: data.workspacePatch,
    });
    if (data.job) {
      nextWorkspace = upsertResearchJob({
        language,
        workspace: nextWorkspace,
        job: data.job,
      });
    }

    workspaceRef.current = nextWorkspace;
    updateStage({
      researchWorkspace: nextWorkspace,
    });
    return nextWorkspace;
  };

  const getCurrentSelection = (): ResearchTaskSelection | undefined => {
    if (selectedEvidenceRefIds.length > 0 || selectedPaperId) {
      return {
        paperInputId: selectedPaperId,
        evidenceRefIds: selectedEvidenceRefIds.length > 0 ? selectedEvidenceRefIds : undefined,
        selectionLabel: activeSelectionLabel,
      };
    }
    return undefined;
  };

  const persistWorkspaceSelection = (paperInputId: string | null, evidenceRefIds?: string[]) => {
    if (!workspace) return;
    const nextWorkspace = applyResearchWorkspacePatch({
      language,
      workspace,
      patch: {
        selectedPaperId: paperInputId,
        selectedEvidenceRefIds: evidenceRefIds,
      },
    });
    updateStage({
      researchWorkspace: nextWorkspace,
    });
  };

  const persistRepoTarget = (nextRepoTarget: ResearchRepoTarget) => {
    if (!workspace) return;
    const nextWorkspace = applyResearchWorkspacePatch({
      language,
      workspace,
      patch: {
        repoTarget: nextRepoTarget,
      },
    });
    updateStage({
      researchWorkspace: nextWorkspace,
    });
  };

  const toggleRepoFocus = (focus: ResearchRepoFocus) => {
    const currentFocus: ResearchRepoFocus[] = repoTarget.focus?.length
      ? repoTarget.focus
      : (DEFAULT_REPO_TARGET.focus ?? []);
    const nextFocus = currentFocus.includes(focus)
      ? currentFocus.filter((item) => item !== focus)
      : [...currentFocus, focus];

    persistRepoTarget({
      ...repoTarget,
      focus: nextFocus.length > 0 ? nextFocus : DEFAULT_REPO_TARGET.focus,
    });
  };

  const pollResearchJobUntilResolved = async (job: ResearchJob) => {
    pollAbortControllerRef.current?.abort();
    const controller = new AbortController();
    pollAbortControllerRef.current = controller;

    let currentJob = job;
    let currentWorkspace = applyWorkspaceUpdate({ job }) || workspaceRef.current;
    setActiveResearchJob(job);

    try {
      while (currentJob.status === 'queued' || currentJob.status === 'running') {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        if (controller.signal.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }

        const currentStage = stageRef.current;
        const response = await fetch(`/api/research/jobs/${currentJob.id}`, {
          method: 'GET',
          headers: buildApiHeaders(currentStage?.toolPolicy),
          signal: controller.signal,
        });
        const data = await response.json().catch(() => ({ error: 'Research job polling failed' }));
        if (!response.ok || !data.success) {
          throw new Error(
            data.error || localize(language, '研究后台轮询失败。', 'Research job polling failed.'),
          );
        }

        currentJob = data.job as ResearchJob;
        currentWorkspace =
          applyWorkspaceUpdate({
            workspacePatch: data.workspacePatch,
            job: currentJob,
          }) || currentWorkspace;
        if (currentWorkspace) {
          workspaceRef.current = currentWorkspace;
        }
        setActiveResearchJob(currentJob);
      }

      if (currentJob.status === 'failed') {
        throw new Error(
          currentJob.error ||
            localize(language, '研究后台任务执行失败。', 'The background research job failed.'),
        );
      }
      if (currentJob.status === 'cancelled') {
        throw new Error(
          localize(language, '研究后台任务已取消。', 'The background research job was cancelled.'),
        );
      }
    } finally {
      if (pollAbortControllerRef.current === controller) {
        pollAbortControllerRef.current = null;
      }
    }
  };

  const cancelActiveResearchJob = async () => {
    const currentJob = activeResearchJobRef.current;
    const currentStage = stageRef.current;
    if (!currentJob || !currentStage) return;

    const response = await fetch(`/api/research/jobs/${currentJob.id}`, {
      method: 'POST',
      headers: buildApiHeaders(currentStage.toolPolicy),
      body: JSON.stringify({ action: 'cancel' }),
    });
    const data = await response.json().catch(() => ({ error: 'Failed to cancel research job' }));
    if (!response.ok || !data.success) {
      throw new Error(
        data.error ||
          localize(language, '取消研究任务失败。', 'Failed to cancel the research job.'),
      );
    }

    pollAbortControllerRef.current?.abort();
    pollAbortControllerRef.current = null;
    const cancelledJob = data.job as ResearchJob;
    applyWorkspaceUpdate({ job: cancelledJob });
    setActiveResearchJob(cancelledJob);
  };

  const runWorkflowIntent = async (params: {
    intent: ResearchPlanIntent;
    actionKey: string;
    claims?: Array<{
      id: string;
      claim: string;
      sceneSection: PaperSection;
    }>;
    selection?: ResearchTaskSelection;
    query?: string;
    repoTargetOverride?: ResearchRepoTarget;
  }) => {
    const currentStage = stageRef.current;
    const currentWorkspace = workspaceRef.current;
    if (!currentStage || !currentWorkspace) return;

    setVerificationError(null);
    setRunningWorkflowKey(params.actionKey);

    try {
      const shouldUseBackgroundCompareBootstrap =
        params.intent === 'paper_bootstrap' &&
        currentStage.generationMode === 'paper' &&
        currentWorkspace.paperContext?.kind === 'compare';
      const response = await fetch('/api/research/run-plan', {
        method: 'POST',
        headers: buildApiHeaders(currentStage.toolPolicy),
        body: JSON.stringify({
          language,
          intent: params.intent,
          trigger:
            params.intent === 'deepen_selection'
              ? 'manual_deepen'
              : params.intent === 'repo_scan'
                ? 'manual_repo_scan'
                : 'auto_bootstrap',
          mode: currentStage.generationMode || 'lesson',
          provider: shouldUseBackgroundCompareBootstrap ? 'openai_responses' : 'local',
          executionMode: shouldUseBackgroundCompareBootstrap ? 'background' : 'foreground',
          workspace: currentWorkspace,
          selection: params.selection,
          claims: params.claims,
          query: params.query,
          repoTarget: params.repoTargetOverride,
          toolPolicy: currentStage.toolPolicy,
          knowledgeBase:
            currentWorkspace.knowledgeBase?.provider === 'openai_file_search'
              ? {
                  provider: 'openai_file_search',
                  vectorStoreId: currentWorkspace.knowledgeBase.vectorStoreId,
                }
              : undefined,
        }),
      });

      const data = await response.json().catch(() => ({ error: 'Research workflow failed' }));
      if (!response.ok || !data.success) {
        throw new Error(
          data.error || localize(language, '研究编排执行失败。', 'Research workflow failed.'),
        );
      }

      if (data.job) {
        await pollResearchJobUntilResolved(data.job as ResearchJob);
      } else {
        startTransition(() => {
          applyWorkspaceUpdate(data);
        });
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return;
      }
      setVerificationError(
        error instanceof Error
          ? error.message
          : localize(language, '研究编排执行失败。', 'Research workflow failed.'),
      );
    } finally {
      setRunningWorkflowKey(null);
    }
  };

  const runDeepenSelection = async (params: {
    actionKey: string;
    claims?: Array<{
      id: string;
      claim: string;
      sceneSection: PaperSection;
    }>;
  }) => {
    await runWorkflowIntent({
      intent: 'deepen_selection',
      actionKey: params.actionKey,
      claims: params.claims,
      selection: getCurrentSelection(),
      query: context
        ? [
            context.paperSummary,
            ...(selectedPaperId
              ? context.kind === 'compare'
                ? [context.papers.find((paper) => paper.id === selectedPaperId)?.title || '']
                : []
              : []),
          ]
            .filter(Boolean)
            .join(' ')
        : undefined,
    });
  };

  const handleSupplementWithWeb = async (claim: PaperClaimVerification) => {
    await runDeepenSelection({
      actionKey: claim.id,
      claims: [
        {
          id: claim.id,
          claim: claim.claim,
          sceneSection: claim.sceneSection,
        },
      ],
    });
  };

  const handleRunDerivationCheck = async () => {
    if (!context) return;
    await runDeepenSelection({
      actionKey: '__deepen__',
    });
  };

  if (!context && !hasRepoCapability) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-center p-6">
        <div className="w-12 h-12 bg-cyan-50 dark:bg-cyan-950/20 rounded-2xl flex items-center justify-center mb-3 text-cyan-300 dark:text-cyan-600 ring-1 ring-cyan-100 dark:ring-cyan-800/30">
          <BookOpenText className="w-6 h-6" />
        </div>
        <p className="text-xs font-medium text-gray-500 dark:text-gray-400">
          {localize(
            language,
            '当前课堂还没有可展示的研究工作台。',
            'No research workbench is available for this classroom yet.',
          )}
        </p>
        <p className="text-[10px] text-gray-400 dark:text-gray-500 mt-1">
          {localize(
            language,
            '请先以论文模式生成课堂，或在 explore 模式下开启 repo read / derivation check。',
            'Generate a paper classroom first, or enable repo read / derivation check in explore mode.',
          )}
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto overflow-x-hidden px-3 py-3 space-y-3 scrollbar-hide">
      {context ? (
        <>
          <div className="grid grid-cols-3 gap-2">
            <StageMetricCard
              label={localize(language, '已验证', 'Verified')}
              value={stageClaimCounts.verified}
              tone="supported"
            />
            <StageMetricCard
              label={localize(language, '待复核', 'Needs Review')}
              value={stageClaimCounts.needsReview}
              tone="guarded"
            />
            <StageMetricCard
              label={localize(language, '缺直接支持', 'Missing Support')}
              value={stageClaimCounts.missingSupport}
              tone="missing_support"
            />
          </div>

          {currentSceneEvidenceSummary ? (
            <div
              className={cn(
                'rounded-xl border px-3 py-3 space-y-1.5',
                SCENE_EVIDENCE_STATUS_STYLES[currentSceneEvidenceSummary.status],
              )}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide">
                  {localize(language, '当前 Scene 证据状态', 'Current Scene Evidence')}
                </span>
                <span className="rounded-full border border-current/20 px-2 py-0.5 text-[10px] font-semibold">
                  {getSceneEvidenceStatusLabel(currentSceneEvidenceSummary.status, language)}
                </span>
              </div>
              <p className="text-xs leading-relaxed">{currentSceneEvidenceSummary.note}</p>
            </div>
          ) : null}

          <SectionCard
            title={t('chat.paper.workflowTitle')}
            icon={ShieldCheck}
            bodyClassName="space-y-3"
          >
            <div className="flex flex-wrap gap-2">
              {context ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-[11px]"
                  disabled={isBootstrapRunning || isPending}
                  onClick={() =>
                    void runWorkflowIntent({
                      intent: 'paper_bootstrap',
                      actionKey: '__bootstrap__',
                      query: [
                        context.paperSummary,
                        ...(workspace?.paperInputs || []).map((input) => input.title),
                      ]
                        .filter(Boolean)
                        .join(' '),
                    })
                  }
                >
                  {isBootstrapRunning
                    ? t('chat.paper.workflowBootstrapRunning')
                    : t('chat.paper.workflowBootstrap')}
                </Button>
              ) : null}
              {context ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-[11px]"
                  disabled={isDeepenRunning || isPending}
                  onClick={() => void handleRunDerivationCheck()}
                >
                  {isDeepenRunning
                    ? t('chat.paper.workflowDeepenRunning')
                    : t('chat.paper.workflowDeepen')}
                </Button>
              ) : null}
              {hasRepoCapability ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-[11px]"
                  disabled={isRepoScanRunning || isPending}
                  onClick={() =>
                    void runWorkflowIntent({
                      intent: 'repo_scan',
                      actionKey: '__repo_scan__',
                      repoTargetOverride: repoTarget,
                    })
                  }
                >
                  {isRepoScanRunning
                    ? t('chat.paper.workflowRepoRunning')
                    : t('chat.paper.workflowRepo')}
                </Button>
              ) : null}
              {selectedPaperId || selectedEvidenceRefIds.length > 0 ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-[11px]"
                  onClick={() => persistWorkspaceSelection(null)}
                >
                  {t('chat.paper.workflowClearScope')}
                </Button>
              ) : null}
            </div>

            {activeSelectionLabel ? (
              <div className="rounded-lg border border-cyan-200/70 bg-cyan-50/60 px-3 py-2 text-[11px] text-cyan-700 dark:border-cyan-800/60 dark:bg-cyan-950/20 dark:text-cyan-300">
                {localize(language, '当前研究范围：', 'Current research scope: ')}
                <span className="font-semibold">{activeSelectionLabel}</span>
              </div>
            ) : null}

            {workspace?.knowledgeBase ? (
              <div className="rounded-lg border border-border/60 bg-background/70 px-3 py-2 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-semibold text-gray-800 dark:text-gray-100">
                      {localize(language, '多论文知识库', 'Multi-paper Knowledge Base')}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {localize(language, '已索引文件：', 'Indexed files: ')}
                      {workspace.knowledgeBase.files.length}
                      {workspace.knowledgeBase.vectorStoreId
                        ? ` · vector store ${workspace.knowledgeBase.vectorStoreId}`
                        : ''}
                    </p>
                  </div>
                  <span
                    className={cn(
                      'inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                      getKnowledgeBaseStatusStyle(workspace.knowledgeBase.status),
                    )}
                  >
                    {getKnowledgeBaseStatusLabel(workspace.knowledgeBase.status, language)}
                  </span>
                </div>
                {workspace.knowledgeBase.lastError ? (
                  <p className="text-[11px] leading-relaxed text-rose-600 dark:text-rose-400">
                    {workspace.knowledgeBase.lastError}
                  </p>
                ) : null}
              </div>
            ) : null}

            {activeResearchJob ? (
              <div className="rounded-lg border border-border/60 bg-background/70 px-3 py-2 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-semibold text-gray-800 dark:text-gray-100">
                      {localize(language, '研究后台任务', 'Background Research Job')}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {getWorkflowIntentLabel(activeResearchJob.intent, language)}
                      {' · '}
                      {activeResearchJob.provider}
                      {' / '}
                      {activeResearchJob.executionMode}
                    </p>
                  </div>
                  <span
                    className={cn(
                      'inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                      getResearchJobStatusStyle(activeResearchJob.status),
                    )}
                  >
                    {getResearchJobStatusLabel(activeResearchJob.status, language)}
                  </span>
                </div>
                <p className="text-[11px] leading-relaxed text-gray-600 dark:text-gray-300">
                  {activeResearchJob.message}
                </p>
                {activeResearchJob.resultSummary ? (
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    {activeResearchJob.resultSummary}
                  </p>
                ) : null}
                {activeResearchJob.error ? (
                  <p className="text-[11px] leading-relaxed text-rose-600 dark:text-rose-400">
                    {activeResearchJob.error}
                  </p>
                ) : null}
                {activeResearchJob.canCancel &&
                (activeResearchJob.status === 'queued' ||
                  activeResearchJob.status === 'running') ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 text-[11px]"
                      onClick={() =>
                        void cancelActiveResearchJob().catch((error) => {
                          setVerificationError(
                            error instanceof Error
                              ? error.message
                              : localize(
                                  language,
                                  '取消研究任务失败。',
                                  'Failed to cancel the research job.',
                                ),
                          );
                        })
                      }
                    >
                      {localize(language, '取消后台任务', 'Cancel Background Job')}
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}

            {workflow?.currentPlan ? (
              <div className="rounded-lg border border-border/60 bg-background/70 px-3 py-2 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-semibold text-gray-800 dark:text-gray-100">
                      {getWorkflowIntentLabel(workflow.currentPlan.intent, language)}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {localize(language, '最近完成时间：', 'Last completed: ')}
                      {workflow.lastCompletedAt
                        ? new Date(workflow.lastCompletedAt).toLocaleString()
                        : localize(language, '未记录', 'Not recorded')}
                    </p>
                  </div>
                  {workflow.currentPlan.selectionLabel ? (
                    <span className="rounded-full border border-border/60 px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                      {workflow.currentPlan.selectionLabel}
                    </span>
                  ) : null}
                </div>
                {currentWorkflowRuns.length > 0 ? (
                  <div className="space-y-2">
                    {currentWorkflowRuns.map((run) => (
                      <WorkflowRunRow
                        key={`${run.stepId}-${run.completedAt}`}
                        run={run}
                        language={language}
                      />
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-muted-foreground">
                    {t('chat.paper.workflowEmpty')}
                  </p>
                )}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">{t('chat.paper.workflowEmpty')}</p>
            )}

            {recentJobs.length > 0 ? (
              <div className="rounded-lg border border-border/60 bg-background/70 px-3 py-2 space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {localize(language, '最近任务', 'Recent Jobs')}
                </div>
                <div className="space-y-2">
                  {recentJobs.slice(0, 3).map((job) => (
                    <div
                      key={job.id}
                      className="rounded-lg border border-border/50 bg-background/80 px-2.5 py-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[11px] font-semibold text-gray-800 dark:text-gray-100">
                          {getWorkflowIntentLabel(job.intent, language)}
                        </div>
                        <span
                          className={cn(
                            'inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                            getResearchJobStatusStyle(job.status),
                          )}
                        >
                          {getResearchJobStatusLabel(job.status, language)}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                        {job.message}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </SectionCard>

          <SectionCard
            title={t('chat.paper.paperMap')}
            icon={BookOpenText}
            bodyClassName="space-y-2"
          >
            <p className="text-xs leading-relaxed text-gray-600 dark:text-gray-300">
              {isCompareContext ? context.sharedQuestion : context.paperSummary}
            </p>
            {isCompareContext ? (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => persistWorkspaceSelection(null)}
                    className={cn(
                      'inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
                      selectedPaperId === null
                        ? 'border-cyan-300 bg-cyan-50 text-cyan-700 dark:border-cyan-700 dark:bg-cyan-950/40 dark:text-cyan-300'
                        : 'border-border/60 hover:bg-muted/60',
                    )}
                  >
                    {localize(language, '全部论文', 'All Papers')}
                  </button>
                  {context.papers.map((paper) => (
                    <button
                      key={paper.id}
                      type="button"
                      onClick={() => persistWorkspaceSelection(paper.id)}
                      className={cn(
                        'inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
                        selectedPaperId === paper.id
                          ? 'border-cyan-300 bg-cyan-50 text-cyan-700 dark:border-cyan-700 dark:bg-cyan-950/40 dark:text-cyan-300'
                          : 'border-border/60 hover:bg-muted/60',
                      )}
                    >
                      {paper.title}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {localize(
                    language,
                    'compare 课堂会把共享矩阵证据与论文专属证据一起展示；可按论文过滤。',
                    'The compare classroom shows shared matrix evidence alongside paper-specific evidence and supports per-paper filtering.',
                  )}
                </p>
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {SECTION_ORDER.filter(
                (section) => section !== 'quiz' || scenesBySection.has('quiz'),
              ).map((section) => {
                const scene = scenesBySection.get(section);
                const isActive = !!scene && scene.id === currentSceneId;

                return (
                  <button
                    key={section}
                    type="button"
                    onClick={() => scene && setCurrentSceneId(scene.id)}
                    disabled={!scene}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
                      scene
                        ? isActive
                          ? 'border-cyan-300 bg-cyan-50 text-cyan-700 dark:border-cyan-700 dark:bg-cyan-950/40 dark:text-cyan-300'
                          : 'border-border/60 hover:bg-muted/60'
                        : 'border-dashed border-border/50 text-muted-foreground/60 cursor-not-allowed',
                    )}
                  >
                    <span>{getSectionLabel(section, t)}</span>
                    {scene && <ArrowRight className="size-3" />}
                  </button>
                );
              })}
            </div>
          </SectionCard>

          {isCompareContext ? (
            <div className="grid grid-cols-1 gap-3">
              <SectionCard title={localize(language, '论文列表', 'Papers')} icon={FileSearch}>
                <div className="space-y-2">
                  {context.papers.map((paper) => (
                    <div
                      key={paper.id}
                      className={cn(
                        'rounded-lg border px-3 py-3 space-y-1.5',
                        selectedPaperId === paper.id
                          ? 'border-cyan-200 bg-cyan-50/70 dark:border-cyan-800/60 dark:bg-cyan-950/20'
                          : 'border-border/60 bg-background/70',
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-100">
                          {paper.title}
                        </h4>
                        <button
                          type="button"
                          className="text-[11px] text-cyan-700 dark:text-cyan-300 hover:underline"
                          onClick={() =>
                            persistWorkspaceSelection(
                              selectedPaperId === paper.id ? null : paper.id,
                            )
                          }
                        >
                          {selectedPaperId === paper.id
                            ? localize(language, '显示全部', 'Show All')
                            : localize(language, '只看这篇', 'Filter')}
                        </button>
                      </div>
                      <p className="text-xs leading-relaxed text-gray-600 dark:text-gray-300">
                        {paper.summary}
                      </p>
                      <BulletList
                        items={[paper.contributions[0], paper.limitations[0]].filter(
                          (item): item is string => Boolean(item),
                        )}
                      />
                    </div>
                  ))}
                </div>
              </SectionCard>

              <SectionCard title={localize(language, '比较矩阵', 'Comparison Matrix')} icon={Sigma}>
                <div className="space-y-2">
                  {context.comparisonMatrix.map((row) => (
                    <div
                      key={row.id}
                      className={cn(
                        'rounded-lg border bg-background/70 px-3 py-3 space-y-2',
                        selectedEvidenceRefIds.includes(row.id)
                          ? 'border-cyan-200 bg-cyan-50/60 dark:border-cyan-800/60 dark:bg-cyan-950/20'
                          : 'border-border/60',
                      )}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-100">
                            {row.label}
                          </h4>
                          <p className="text-xs leading-relaxed text-gray-600 dark:text-gray-300">
                            {row.summary}
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 text-[11px]"
                          onClick={() =>
                            persistWorkspaceSelection(
                              selectedPaperId,
                              selectedEvidenceRefIds.includes(row.id) ? undefined : [row.id],
                            )
                          }
                        >
                          {selectedEvidenceRefIds.includes(row.id)
                            ? localize(language, '取消子集', 'Clear Scope')
                            : localize(language, '只核这行', 'Scope to Row')}
                        </Button>
                      </div>
                      <div className="space-y-1.5">
                        {row.entries
                          .filter(
                            (entry) => !selectedPaperId || entry.paperInputId === selectedPaperId,
                          )
                          .map((entry) => (
                            <div
                              key={`${row.id}-${entry.paperInputId}`}
                              className="rounded-md border border-border/50 bg-muted/20 px-2.5 py-2"
                            >
                              <div className="text-[11px] font-semibold text-gray-800 dark:text-gray-100">
                                {entry.paperTitle}
                              </div>
                              <div className="text-[11px] leading-relaxed text-gray-600 dark:text-gray-300">
                                {entry.value}
                              </div>
                            </div>
                          ))}
                      </div>
                    </div>
                  ))}
                </div>
              </SectionCard>

              <SectionCard title={t('chat.paper.readingChecklist')} icon={ListChecks}>
                <BulletList items={context.readingChecklist} />
              </SectionCard>
              <SectionCard title={t('chat.paper.discussionPrompts')} icon={CircleHelp}>
                <BulletList items={context.discussionPrompts} />
              </SectionCard>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3">
              <SectionCard title={t('chat.paper.contributions')} icon={FileSearch}>
                <BulletList items={context.contributions} />
              </SectionCard>
              <SectionCard title={t('chat.paper.methodFlow')} icon={Sigma}>
                <BulletList items={context.methodFlow} />
              </SectionCard>
              <SectionCard title={t('chat.paper.readingChecklist')} icon={ListChecks}>
                <BulletList items={context.readingChecklist} />
              </SectionCard>
              <SectionCard title={t('chat.paper.limitations')} icon={TriangleAlert}>
                <BulletList items={context.limitations} />
              </SectionCard>
              <SectionCard title={t('chat.paper.discussionPrompts')} icon={CircleHelp}>
                <BulletList items={context.discussionPrompts} />
              </SectionCard>
            </div>
          )}
        </>
      ) : null}

      <SectionCard
        title={localize(language, '仓库读取', 'Repo Read')}
        icon={FileSearch}
        bodyClassName="space-y-3"
      >
        <div className="rounded-lg border border-border/60 bg-muted/20 px-3 py-2 space-y-2">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            {localize(language, '当前 workspace 路径', 'Current workspace path')}
          </div>
          <div className="rounded-md border border-border/50 bg-background/80 px-2.5 py-2 font-mono text-[11px] break-all">
            {activeRepoPath}
          </div>
          <div className="flex flex-wrap gap-2">
            {REPO_FOCUS_OPTIONS.map((focus) => {
              const enabled = (repoTarget.focus || DEFAULT_REPO_TARGET.focus || []).includes(focus);
              return (
                <button
                  key={focus}
                  type="button"
                  onClick={() => toggleRepoFocus(focus)}
                  className={cn(
                    'inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
                    enabled
                      ? 'border-cyan-300 bg-cyan-50 text-cyan-700 dark:border-cyan-700 dark:bg-cyan-950/40 dark:text-cyan-300'
                      : 'border-border/60 hover:bg-muted/60',
                  )}
                >
                  {getRepoFocusLabel(focus, language)}
                </button>
              );
            })}
          </div>
        </div>

        {repoOverview ? (
          <>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {repoOverview.summary}
            </p>
            <div className="rounded-lg border border-border/50 bg-muted/20 px-3 py-2">
              <div className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                {localize(language, '目录骨架', 'Directory Skeleton')}
              </div>
              <div className="space-y-1 font-mono text-[11px] text-gray-700 dark:text-gray-300">
                {repoOverview.tree.slice(0, 16).map((line, index) => (
                  <div key={`${line}-${index}`} className="break-all">
                    {line}
                  </div>
                ))}
              </div>
            </div>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">
            {localize(
              language,
              '运行 repo read 后，这里会展示目录骨架、入口文件和关键模块摘要。',
              'Run repo read to inspect the directory skeleton, entry files, and key modules.',
            )}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          {stage?.toolPolicy?.allowRepoRead ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-[11px]"
              disabled={isRepoScanRunning || isPending}
              onClick={() =>
                void runWorkflowIntent({
                  intent: 'repo_scan',
                  actionKey: '__repo_scan__',
                  repoTargetOverride: repoTarget,
                })
              }
            >
              {isRepoScanRunning
                ? t('chat.paper.workflowRepoRunning')
                : t('chat.paper.workflowRepo')}
            </Button>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              {localize(
                language,
                '当前 teacher control 未开启 repo read。',
                'Repo read is disabled by the current teacher-control policy.',
              )}
            </p>
          )}
        </div>

        {repoEntries.length > 0 ? (
          <div className="space-y-2">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              {localize(language, '入口文件', 'Entry Files')}
            </div>
            {repoEntries.map((entry) => (
              <RepoArtifactRow
                key={entry.id}
                language={language}
                title={entry.title}
                path={entry.path}
                summary={entry.summary}
                reason={entry.reason}
              />
            ))}
          </div>
        ) : null}

        {repoModules.length > 0 ? (
          <div className="space-y-2">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              {localize(language, '关键模块', 'Key Modules')}
            </div>
            {repoModules.map((module) => (
              <RepoArtifactRow
                key={module.id}
                language={language}
                title={module.title}
                path={module.path}
                summary={module.summary}
                reason={module.reason}
                relatedEntryPaths={module.relatedEntryPaths}
              />
            ))}
          </div>
        ) : null}

        {repoReadArtifact?.warnings?.length ? (
          <div className="space-y-1">
            {repoReadArtifact.warnings.map((warning, index) => (
              <p
                key={`repo-warning-${index}`}
                className="text-[11px] text-amber-600 dark:text-amber-400"
              >
                {warning}
              </p>
            ))}
          </div>
        ) : null}
      </SectionCard>

      {context ? (
        <SectionCard
          title={t('chat.paper.claimVerification')}
          icon={BadgeCheck}
          bodyClassName="space-y-3"
        >
          {claimVerificationArtifact?.summary ? (
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {claimVerificationArtifact.summary}
            </p>
          ) : null}
          {activeSelectionLabel ? (
            <div className="rounded-lg border border-cyan-200/70 bg-cyan-50/60 px-3 py-2 text-[11px] text-cyan-700 dark:border-cyan-800/60 dark:bg-cyan-950/20 dark:text-cyan-300">
              {localize(language, '当前核验范围：', 'Current verification scope: ')}
              <span className="font-semibold">{activeSelectionLabel}</span>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-[11px]"
              disabled={isDeepenRunning || isPending}
              onClick={() => void handleRunDerivationCheck()}
            >
              {isDeepenRunning
                ? t('chat.paper.workflowDeepenRunning')
                : t('chat.paper.workflowDeepen')}
            </Button>
            {selectedPaperId || selectedEvidenceRefIds.length > 0 ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-[11px]"
                onClick={() => persistWorkspaceSelection(null)}
              >
                {localize(language, '清除筛选', 'Clear Scope')}
              </Button>
            ) : null}
          </div>
          {filteredClaimVerifications.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t('chat.paper.noClaimVerification')}</p>
          ) : (
            groupedClaimVerifications.map(({ status, items }) => {
              if (items.length === 0) return null;
              return (
                <div key={status} className="space-y-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        'inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                        CLAIM_STATUS_STYLES[status],
                      )}
                    >
                      {getClaimStatusLabel(status, t)}
                    </span>
                    <span className="text-[10px] text-muted-foreground">{items.length}</span>
                  </div>
                  {items.map((claim) => {
                    const scene = scenesBySection.get(claim.sceneSection);
                    const isExpanded = !!expandedClaimIds[claim.id];
                    const linkedEvidence = claim.evidenceRefIds
                      .map((id) => evidenceById.get(id))
                      .filter((ref): ref is PaperEvidenceRef => Boolean(ref));

                    return (
                      <div
                        key={claim.id}
                        className="rounded-xl border border-border/60 bg-background/80 px-3 py-3 space-y-2"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={cn(
                              'inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                              CLAIM_STATUS_STYLES[claim.status],
                            )}
                          >
                            {getClaimStatusLabel(claim.status, t)}
                          </span>
                          <span className="text-[10px] font-medium text-muted-foreground">
                            {getSectionLabel(claim.sceneSection, t)}
                          </span>
                        </div>

                        <div className="space-y-1">
                          <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-100 leading-snug">
                            {claim.claim}
                          </h4>
                          <p className="text-xs leading-relaxed text-gray-600 dark:text-gray-300">
                            {claim.rationale}
                          </p>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          {scene ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-7 text-[11px]"
                              onClick={() => setCurrentSceneId(scene.id)}
                            >
                              {t('chat.paper.goToScene')}
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 text-[11px]"
                            onClick={() => toggleClaimEvidence(claim.id)}
                          >
                            {isExpanded
                              ? t('chat.paper.hideEvidence')
                              : t('chat.paper.viewEvidence')}
                          </Button>
                          {canUseWebSupplement ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-7 text-[11px]"
                              disabled={runningWorkflowKey === claim.id || isPending}
                              onClick={() => void handleSupplementWithWeb(claim)}
                            >
                              {runningWorkflowKey === claim.id
                                ? t('chat.paper.supplementingWithWeb')
                                : t('chat.paper.supplementWithWeb')}
                            </Button>
                          ) : null}
                        </div>

                        {isExpanded ? (
                          <div className="rounded-lg border border-border/50 bg-muted/20 px-3 py-2 space-y-2">
                            {linkedEvidence.length > 0 ? (
                              <div className="space-y-1.5">
                                <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                                  {t('chat.paper.linkedEvidence')}
                                </p>
                                {linkedEvidence.map((ref) => (
                                  <div
                                    key={ref.id}
                                    className="rounded-lg border border-border/50 bg-background/80 px-2.5 py-2"
                                  >
                                    <div className="flex flex-wrap items-center gap-2 mb-1">
                                      <span
                                        className={cn(
                                          'inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                                          KIND_STYLES[ref.kind],
                                        )}
                                      >
                                        {getEvidenceKindLabel(ref.kind, t)}
                                      </span>
                                      {ref.paperTitle ? (
                                        <span className="text-[10px] font-medium text-muted-foreground">
                                          {ref.paperTitle}
                                        </span>
                                      ) : null}
                                      {ref.page != null ? (
                                        <span className="text-[10px] text-muted-foreground">
                                          {t('chat.paper.pageLabel').replace(
                                            '{n}',
                                            String(ref.page),
                                          )}
                                        </span>
                                      ) : null}
                                    </div>
                                    <div className="text-xs font-semibold text-gray-800 dark:text-gray-100">
                                      {ref.title}
                                    </div>
                                    <div className="text-[11px] leading-relaxed text-gray-600 dark:text-gray-300">
                                      {ref.summary}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            ) : null}

                            {claim.sources.length > 0 ? (
                              <div className="space-y-1.5">
                                <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                                  {t('chat.paper.claimSources')}
                                </p>
                                {claim.sources.map((source, index) => (
                                  <ClaimSourceRow
                                    key={`${claim.id}-${index}`}
                                    source={source}
                                    t={t}
                                  />
                                ))}
                              </div>
                            ) : (
                              <p className="text-xs text-muted-foreground">
                                {t('chat.paper.noClaimSources')}
                              </p>
                            )}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              );
            })
          )}

          {verificationError ? (
            <p className="text-xs text-rose-600 dark:text-rose-400">{verificationError}</p>
          ) : null}
          {claimVerificationArtifact?.warnings?.length ? (
            <div className="space-y-1">
              {claimVerificationArtifact.warnings.map((warning, index) => (
                <p
                  key={`claim-warning-${index}`}
                  className="text-[11px] text-amber-600 dark:text-amber-400"
                >
                  {warning}
                </p>
              ))}
            </div>
          ) : null}
          {!canUseWebSupplement && stage?.toolPolicy?.allowWebSearch ? (
            <p className="text-[11px] text-muted-foreground">{t('chat.paper.noWebSupplement')}</p>
          ) : null}
        </SectionCard>
      ) : null}

      {context ? (
        <SectionCard title={t('chat.paper.evidence')} icon={FlaskConical} bodyClassName="space-y-2">
          {filteredEvidenceRefs.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t('chat.paper.noEvidence')}</p>
          ) : (
            filteredEvidenceRefs.map((ref) => {
              const scene = ref.sceneSection ? scenesBySection.get(ref.sceneSection) : undefined;
              const isActive = !!scene && scene.id === currentSceneId;

              return (
                <div
                  key={ref.id}
                  className={cn(
                    'rounded-xl border px-3 py-3 space-y-2 transition-colors',
                    isActive || selectedEvidenceRefIds.includes(ref.id)
                      ? 'border-cyan-200 bg-cyan-50/70 dark:border-cyan-800/60 dark:bg-cyan-950/20'
                      : 'border-border/60 bg-background/80',
                  )}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={cn(
                            'inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                            KIND_STYLES[ref.kind],
                          )}
                        >
                          {getEvidenceKindLabel(ref.kind, t)}
                        </span>
                        {ref.sceneSection && (
                          <span className="text-[10px] font-medium text-muted-foreground">
                            {getSectionLabel(ref.sceneSection, t)}
                          </span>
                        )}
                        {ref.paperTitle && (
                          <span className="text-[10px] font-medium text-muted-foreground">
                            {ref.paperTitle}
                          </span>
                        )}
                        {ref.page != null && (
                          <span className="text-[10px] font-medium text-muted-foreground">
                            {t('chat.paper.pageLabel').replace('{n}', String(ref.page))}
                          </span>
                        )}
                      </div>
                      <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-100 leading-snug">
                        {ref.title}
                      </h4>
                      <p className="text-xs leading-relaxed text-gray-600 dark:text-gray-300">
                        {ref.summary}
                      </p>
                    </div>
                    <div className="shrink-0 flex flex-col items-end gap-2">
                      {scene ? (
                        <button
                          type="button"
                          onClick={() => setCurrentSceneId(scene.id)}
                          className="rounded-full border border-border/60 px-2.5 py-1 text-[11px] font-medium hover:bg-muted/60 transition-colors"
                        >
                          {t('chat.paper.goToScene')}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() =>
                          persistWorkspaceSelection(
                            selectedPaperId,
                            selectedEvidenceRefIds.includes(ref.id) ? undefined : [ref.id],
                          )
                        }
                        className="rounded-full border border-border/60 px-2.5 py-1 text-[11px] font-medium hover:bg-muted/60 transition-colors"
                      >
                        {selectedEvidenceRefIds.includes(ref.id)
                          ? localize(language, '取消子集', 'Clear Scope')
                          : localize(language, '只核这条', 'Scope to Evidence')}
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {ref.url ? (
                      <InlineCitationCard>
                        <InlineCitationCardTrigger
                          sources={[ref.url]}
                          className="text-[10px] font-medium"
                        />
                        <InlineCitationCardBody>
                          <InlineCitationSource
                            title={ref.title}
                            url={ref.url}
                            description={ref.summary}
                          />
                        </InlineCitationCardBody>
                      </InlineCitationCard>
                    ) : (
                      <span className="inline-flex items-center rounded-full border border-border/60 px-2 py-0.5 text-[10px] text-muted-foreground">
                        {t('chat.paper.localEvidence')}
                      </span>
                    )}
                    {scene && (
                      <span className="text-[10px] text-muted-foreground">
                        {t('chat.paper.sceneLabel').replace('{title}', scene.title)}
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </SectionCard>
      ) : null}

      <SectionCard
        title={localize(language, '推导检查', 'Derivation Check')}
        icon={Sigma}
        bodyClassName="space-y-3"
      >
        {derivationArtifact?.summary ? (
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            {derivationArtifact.summary}
          </p>
        ) : null}
        {derivationChecks.length === 0 ? (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">
              {context
                ? localize(
                    language,
                    '还没有结构化推导检查结果。',
                    'No structured derivation-check result has been captured yet.',
                  )
                : localize(
                    language,
                    '推导检查需要先有论文上下文和公式证据。',
                    'Derivation check requires paper context and formula evidence first.',
                  )}
            </p>
            {context && stage?.toolPolicy?.allowDerivationCheck ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-[11px]"
                disabled={isDeepenRunning || isPending}
                onClick={() => void handleRunDerivationCheck()}
              >
                {isDeepenRunning
                  ? t('chat.paper.workflowDeepenRunning')
                  : t('chat.paper.workflowDeepen')}
              </Button>
            ) : (
              <p className="text-[11px] text-muted-foreground">
                {context
                  ? localize(
                      language,
                      '当前 teacher control 未开启 derivation check。',
                      'Derivation check is disabled by the current teacher-control policy.',
                    )
                  : localize(
                      language,
                      '请先生成论文课堂，或导入可解析的 paper context。',
                      'Generate a paper classroom first, or load a parsable paper context.',
                    )}
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            {derivationChecks.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-border/60 bg-background/80 px-3 py-3 space-y-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={cn(
                      'inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                      item.status === 'supported'
                        ? CLAIM_STATUS_STYLES.verified
                        : item.status === 'needs_review'
                          ? CLAIM_STATUS_STYLES.needs_review
                          : 'border-rose-200/70 bg-rose-50 text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/30 dark:text-rose-300',
                    )}
                  >
                    {getDerivationStatusLabel(item.status, language)}
                  </span>
                  {item.page != null ? (
                    <span className="text-[10px] text-muted-foreground">
                      {t('chat.paper.pageLabel').replace('{n}', String(item.page))}
                    </span>
                  ) : null}
                </div>
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-gray-800 dark:text-gray-100">
                    {item.title}
                  </div>
                  {item.formulaLatex ? (
                    <div className="rounded-lg border border-border/50 bg-muted/20 px-2.5 py-2 font-mono text-[11px] break-all">
                      {item.formulaLatex}
                    </div>
                  ) : null}
                  <p className="text-xs leading-relaxed text-gray-600 dark:text-gray-300">
                    {item.rationale}
                  </p>
                </div>
                {item.symbols.length > 0 ? (
                  <div className="space-y-1.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      {localize(language, '符号表', 'Symbols')}
                    </p>
                    <div className="space-y-1.5">
                      {item.symbols.map((symbol) => (
                        <div
                          key={`${item.id}-${symbol.name}`}
                          className="rounded-lg border border-border/50 bg-muted/20 px-2.5 py-2 text-[11px]"
                        >
                          <span className="font-mono font-semibold text-gray-800 dark:text-gray-100">
                            {symbol.name}
                          </span>
                          <span className="ml-2 text-gray-600 dark:text-gray-300">
                            {symbol.meaning}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
                {item.steps.length > 0 ? (
                  <div className="space-y-1.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      {localize(language, '分步推导', 'Step-by-Step Walkthrough')}
                    </p>
                    <div className="space-y-2">
                      {item.steps.map((step) => (
                        <div
                          key={`${item.id}-step-${step.index}`}
                          className="rounded-lg border border-border/50 bg-muted/20 px-2.5 py-2 space-y-1"
                        >
                          <div className="text-[11px] font-semibold text-gray-800 dark:text-gray-100">
                            {localize(language, `步骤 ${step.index}`, `Step ${step.index}`)}:{' '}
                            {step.what}
                          </div>
                          <div className="text-[11px] leading-relaxed text-gray-600 dark:text-gray-300">
                            {step.why}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
                {item.suspiciousJumps.length > 0 ? (
                  <div className="space-y-1.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      {localize(language, '可疑跳步', 'Suspicious Jumps')}
                    </p>
                    <div className="space-y-2">
                      {item.suspiciousJumps.map((jump, index) => (
                        <div
                          key={`${item.id}-jump-${index}`}
                          className="rounded-lg border border-amber-200/70 bg-amber-50/70 px-2.5 py-2 dark:border-amber-800/60 dark:bg-amber-950/20"
                        >
                          <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                            {jump.label}
                          </div>
                          <div className="text-[11px] leading-relaxed text-amber-700/90 dark:text-amber-200/80">
                            {jump.detail}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
                {item.relatedSources.length > 0 ? (
                  <div className="space-y-1.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      {localize(language, '关联来源', 'Related Sources')}
                    </p>
                    {item.relatedSources.map((source, index) => (
                      <ClaimSourceRow key={`${item.id}-${index}`} source={source} t={t} />
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
        {derivationArtifact?.warnings?.length ? (
          <div className="space-y-1">
            {derivationArtifact.warnings.map((warning, index) => (
              <p
                key={`derivation-warning-${index}`}
                className="text-[11px] text-amber-600 dark:text-amber-400"
              >
                {warning}
              </p>
            ))}
          </div>
        ) : null}
      </SectionCard>

      {context || backgroundSources.length > 0 ? (
        <SectionCard title={t('chat.paper.backgroundSources')} icon={ExternalLink}>
          {academicSearchArtifact?.summary ? (
            <p className="mb-2 text-[11px] leading-relaxed text-muted-foreground">
              {academicSearchArtifact.summary}
            </p>
          ) : null}
          {backgroundSources.length > 0 ? (
            <div className="space-y-2">
              {backgroundSources.map((source) => (
                <a
                  key={source.url}
                  href={source.url}
                  target="_blank"
                  rel="noreferrer"
                  className="block rounded-lg border border-border/60 px-3 py-2 hover:bg-muted/50 transition-colors"
                >
                  <div className="text-xs font-semibold text-gray-800 dark:text-gray-100">
                    {source.title}
                  </div>
                  <div className="text-[10px] text-muted-foreground break-all">{source.url}</div>
                </a>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">{t('chat.paper.noBackgroundSources')}</p>
          )}
          {academicSearchArtifact?.warnings?.length ? (
            <div className="mt-2 space-y-1">
              {academicSearchArtifact.warnings.map((warning, index) => (
                <p
                  key={`background-warning-${index}`}
                  className="text-[11px] text-amber-600 dark:text-amber-400"
                >
                  {warning}
                </p>
              ))}
            </div>
          ) : null}
        </SectionCard>
      ) : null}
    </div>
  );
}

function WorkflowRunRow({
  run,
  language,
}: {
  run: ResearchWorkflowRun;
  language: 'zh-CN' | 'en-US';
}) {
  return (
    <div className="rounded-lg border border-border/50 bg-background/80 px-2.5 py-2 space-y-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-gray-800 dark:text-gray-100">
            {getWorkflowTaskLabel(run.task, language)}
          </span>
          <span
            className={cn(
              'inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold',
              getWorkflowStatusStyle(run.status),
            )}
          >
            {getWorkflowStatusLabel(run.status, language)}
          </span>
        </div>
        <span className="text-[10px] text-muted-foreground">
          {new Date(run.completedAt).toLocaleTimeString()}
        </span>
      </div>
      {run.summary ? (
        <p className="text-[11px] leading-relaxed text-gray-600 dark:text-gray-300">
          {run.summary}
        </p>
      ) : null}
      {run.error ? (
        <p className="text-[11px] leading-relaxed text-rose-600 dark:text-rose-400">{run.error}</p>
      ) : null}
      {run.warnings?.length ? (
        <div className="space-y-1">
          {run.warnings.map((warning, index) => (
            <p
              key={`${run.stepId}-warning-${index}`}
              className="text-[11px] text-amber-600 dark:text-amber-400"
            >
              {warning}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function SectionCard({
  title,
  icon: Icon,
  children,
  bodyClassName,
}: {
  title: string;
  icon: LucideIcon;
  children: ReactNode;
  bodyClassName?: string;
}) {
  return (
    <section className="rounded-xl border border-border/60 bg-background/80 px-3 py-3">
      <div className="flex items-center gap-2 mb-2">
        <Icon className="size-4 text-cyan-600 dark:text-cyan-400" />
        <h3 className="text-sm font-semibold text-gray-800 dark:text-gray-100">{title}</h3>
      </div>
      <div className={cn('space-y-1.5', bodyClassName)}>{children}</div>
    </section>
  );
}

function BulletList({ items }: { items: string[] }) {
  return (
    <div className="space-y-1.5">
      {items.map((item, index) => (
        <div
          key={`${index}-${item}`}
          className="flex items-start gap-2 text-xs leading-relaxed text-gray-600 dark:text-gray-300"
        >
          <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-cyan-500/70" />
          <span>{item}</span>
        </div>
      ))}
    </div>
  );
}

function ClaimSourceRow({
  source,
  t,
}: {
  source: ClaimVerificationSource;
  t: (key: string) => string;
}) {
  return (
    <div className="rounded-lg border border-border/50 bg-background/80 px-2.5 py-2">
      <div className="flex flex-wrap items-center gap-2 mb-1">
        <span className="inline-flex items-center rounded-full border border-border/60 px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
          {source.kind === 'search' ? t('chat.paper.sourceSearch') : t('chat.paper.sourcePaper')}
        </span>
        {source.paperTitle ? (
          <span className="text-[10px] text-muted-foreground">{source.paperTitle}</span>
        ) : null}
        {source.page != null ? (
          <span className="text-[10px] text-muted-foreground">
            {t('chat.paper.pageLabel').replace('{n}', String(source.page))}
          </span>
        ) : null}
      </div>
      <div className="text-xs font-semibold text-gray-800 dark:text-gray-100">{source.title}</div>
      <div className="text-[11px] leading-relaxed text-gray-600 dark:text-gray-300">
        {source.summary}
      </div>
      {source.url ? (
        <a
          href={source.url}
          target="_blank"
          rel="noreferrer"
          className="mt-1 inline-flex items-center gap-1 text-[11px] text-cyan-700 dark:text-cyan-300 hover:underline"
        >
          <ExternalLink className="size-3" />
          <span>{source.url}</span>
        </a>
      ) : null}
    </div>
  );
}

function RepoArtifactRow({
  language,
  title,
  path,
  summary,
  reason,
  relatedEntryPaths,
}: {
  language: 'zh-CN' | 'en-US';
  title: string;
  path: string;
  summary: string;
  reason: string;
  relatedEntryPaths?: string[];
}) {
  return (
    <div className="rounded-lg border border-border/50 bg-background/80 px-2.5 py-2 space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-gray-800 dark:text-gray-100">{title}</span>
        <span className="inline-flex items-center rounded-full border border-border/60 px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
          {path}
        </span>
      </div>
      <p className="text-[11px] leading-relaxed text-gray-600 dark:text-gray-300">{summary}</p>
      <p className="text-[11px] leading-relaxed text-cyan-700 dark:text-cyan-300">
        {localize(language, '为什么重要：', 'Why it matters: ')}
        {reason}
      </p>
      {relatedEntryPaths?.length ? (
        <p className="text-[10px] text-muted-foreground">
          {localize(language, '关联入口：', 'Related entrypoints: ')}
          {relatedEntryPaths.join(', ')}
        </p>
      ) : null}
    </div>
  );
}

function StageMetricCard({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: SceneEvidenceStatus;
}) {
  return (
    <div
      className={cn(
        'rounded-xl border px-3 py-2.5 text-center space-y-1',
        SCENE_EVIDENCE_STATUS_STYLES[tone],
      )}
    >
      <div className="text-lg font-semibold leading-none">{value}</div>
      <div className="text-[10px] font-medium uppercase tracking-wide">{label}</div>
    </div>
  );
}

function getSectionLabel(section: PaperSection, t: (key: string) => string): string {
  switch (section) {
    case 'overview':
      return t('chat.paper.sectionOverview');
    case 'problem':
      return t('chat.paper.sectionProblem');
    case 'method':
      return t('chat.paper.sectionMethod');
    case 'formula_or_reasoning':
      return t('chat.paper.sectionFormula');
    case 'experiment':
      return t('chat.paper.sectionExperiment');
    case 'limitations':
      return t('chat.paper.sectionLimitations');
    case 'quiz':
      return t('chat.paper.sectionQuiz');
  }
}

function getClaimStatusLabel(
  status: PaperClaimVerification['status'],
  t: (key: string) => string,
): string {
  switch (status) {
    case 'verified':
      return t('chat.paper.statusVerified');
    case 'needs_review':
      return t('chat.paper.statusNeedsReview');
    case 'not_found':
      return t('chat.paper.statusNotFound');
  }
}

function getDerivationStatusLabel(
  status: DerivationCheckArtifactItem['status'],
  language: 'zh-CN' | 'en-US',
): string {
  switch (status) {
    case 'supported':
      return localize(language, '已支撑', 'Supported');
    case 'needs_review':
      return localize(language, '待复核', 'Needs Review');
    case 'evidence_gap':
      return localize(language, '证据缺口', 'Evidence Gap');
  }
}

function getEvidenceKindLabel(kind: PaperEvidenceRef['kind'], t: (key: string) => string): string {
  switch (kind) {
    case 'formula':
      return t('chat.paper.kindFormula');
    case 'figure':
      return t('chat.paper.kindFigure');
    case 'table':
      return t('chat.paper.kindTable');
    case 'search':
      return t('chat.paper.kindSearch');
    case 'retrieval':
      return 'Retrieved Snippet';
    case 'claim-gap':
      return t('chat.paper.kindGap');
  }
}

function getKnowledgeBaseStatusLabel(
  status: NonNullable<ResearchWorkspacePatch['knowledgeBase']>['status'],
  language: 'zh-CN' | 'en-US',
): string {
  switch (status) {
    case 'idle':
      return localize(language, '未准备', 'Idle');
    case 'building':
      return localize(language, '准备中', 'Building');
    case 'ready':
      return localize(language, '已就绪', 'Ready');
    case 'failed':
      return localize(language, '失败', 'Failed');
  }
}

function getKnowledgeBaseStatusStyle(
  status: NonNullable<ResearchWorkspacePatch['knowledgeBase']>['status'],
): string {
  switch (status) {
    case 'ready':
      return CLAIM_STATUS_STYLES.verified;
    case 'failed':
      return 'border-rose-200/70 bg-rose-50 text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/30 dark:text-rose-300';
    case 'building':
      return 'border-sky-200/70 bg-sky-50 text-sky-700 dark:border-sky-800/60 dark:bg-sky-950/30 dark:text-sky-300';
    case 'idle':
      return 'border-slate-200/70 bg-slate-50 text-slate-700 dark:border-slate-700/60 dark:bg-slate-900/40 dark:text-slate-300';
  }
}

function getResearchJobStatusLabel(
  status: ResearchJob['status'],
  language: 'zh-CN' | 'en-US',
): string {
  switch (status) {
    case 'queued':
      return localize(language, '排队中', 'Queued');
    case 'running':
      return localize(language, '运行中', 'Running');
    case 'succeeded':
      return localize(language, '已完成', 'Succeeded');
    case 'failed':
      return localize(language, '失败', 'Failed');
    case 'cancelled':
      return localize(language, '已取消', 'Cancelled');
  }
}

function getResearchJobStatusStyle(status: ResearchJob['status']): string {
  switch (status) {
    case 'succeeded':
      return CLAIM_STATUS_STYLES.verified;
    case 'failed':
      return 'border-rose-200/70 bg-rose-50 text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/30 dark:text-rose-300';
    case 'queued':
    case 'running':
      return 'border-sky-200/70 bg-sky-50 text-sky-700 dark:border-sky-800/60 dark:bg-sky-950/30 dark:text-sky-300';
    case 'cancelled':
      return 'border-slate-200/70 bg-slate-50 text-slate-700 dark:border-slate-700/60 dark:bg-slate-900/40 dark:text-slate-300';
  }
}

function getRepoFocusLabel(focus: ResearchRepoFocus, language: 'zh-CN' | 'en-US'): string {
  switch (focus) {
    case 'entrypoints':
      return localize(language, '入口', 'Entrypoints');
    case 'configs':
      return localize(language, '配置', 'Configs');
    case 'training':
      return localize(language, '训练', 'Training');
    case 'inference':
      return localize(language, '推理', 'Inference');
  }
}

function getWorkflowIntentLabel(intent: ResearchPlanIntent, language: 'zh-CN' | 'en-US'): string {
  switch (intent) {
    case 'paper_bootstrap':
      return localize(language, '论文 Bootstrap', 'Paper Bootstrap');
    case 'deepen_selection':
      return localize(language, '范围深化', 'Scope Deepen');
    case 'repo_scan':
      return localize(language, '仓库扫描', 'Repo Scan');
  }
}

function getWorkflowTaskLabel(
  task: ResearchWorkflowRun['task'],
  language: 'zh-CN' | 'en-US',
): string {
  switch (task) {
    case 'academic_search':
      return localize(language, '背景检索', 'Background Search');
    case 'claim_verify':
      return localize(language, '断言核验', 'Claim Verify');
    case 'derivation_check':
      return localize(language, '推导检查', 'Derivation Check');
    case 'repo_read':
      return localize(language, '仓库读取', 'Repo Read');
  }
}

function getWorkflowStatusLabel(
  status: ResearchWorkflowRun['status'],
  language: 'zh-CN' | 'en-US',
): string {
  switch (status) {
    case 'pending':
      return localize(language, '待执行', 'Pending');
    case 'running':
      return localize(language, '执行中', 'Running');
    case 'succeeded':
      return localize(language, '已完成', 'Succeeded');
    case 'failed':
      return localize(language, '失败', 'Failed');
    case 'skipped':
      return localize(language, '已跳过', 'Skipped');
    case 'gated':
      return localize(language, '已门控', 'Gated');
  }
}

function getWorkflowStatusStyle(status: ResearchWorkflowRun['status']): string {
  switch (status) {
    case 'succeeded':
      return CLAIM_STATUS_STYLES.verified;
    case 'gated':
    case 'skipped':
      return CLAIM_STATUS_STYLES.needs_review;
    case 'failed':
      return 'border-rose-200/70 bg-rose-50 text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/30 dark:text-rose-300';
    case 'pending':
    case 'running':
      return 'border-slate-200/70 bg-slate-50 text-slate-700 dark:border-slate-700/60 dark:bg-slate-900/40 dark:text-slate-300';
  }
}

function localize(language: 'zh-CN' | 'en-US', zh: string, en: string): string {
  return language === 'zh-CN' ? zh : en;
}

export const PaperWorkbench = ResearchWorkbench;
