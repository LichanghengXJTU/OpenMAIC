import {
  ScanLine,
  Search,
  ShieldCheck,
  Bot,
  FileText,
  LayoutPanelLeft,
  Clapperboard,
} from 'lucide-react';
import { useSettingsStore } from '@/lib/store/settings';
import type {
  OutlineSseDiagnostics,
  PaperContext,
  PaperInputState,
  ResearchArtifact,
  ResearchSourceSummary,
  ResearchWorkspace,
  SceneOutline,
  UserRequirements,
  PdfImage,
  ImageMapping,
} from '@/lib/types/generation';
import { normalizeResearchWorkspace } from '@/lib/research/workspace';
import { resolveActiveStepIds } from './step-logic';

// Session state stored in sessionStorage
export interface GenerationSessionState {
  sessionId: string;
  requirements: UserRequirements;
  pdfText: string;
  pdfImages?: PdfImage[];
  imageStorageIds?: string[];
  imageMapping?: ImageMapping;
  researchWorkspace?: ResearchWorkspace;
  paperContext?: PaperContext;
  researchArtifacts?: ResearchArtifact[];
  outlineSseDiagnostics?: OutlineSseDiagnostics;
  sceneOutlines?: SceneOutline[] | null;
  currentStep: 'generating' | 'complete';
  // PDF deferred parsing fields
  pdfStorageKey?: string;
  pdfFileName?: string;
  pdfProviderId?: string;
  pdfProviderConfig?: { apiKey?: string; baseUrl?: string };
  paperInputs?: PaperInputState[];
  // Web search context
  researchContext?: string;
  researchSources?: ResearchSourceSummary[];
}

export function normalizeGenerationSessionState(
  session: Partial<GenerationSessionState>,
): GenerationSessionState {
  const language = session.requirements?.language === 'en-US' ? 'en-US' : 'zh-CN';
  const researchWorkspace = normalizeResearchWorkspace({
    language,
    mode: session.requirements?.mode,
    requirement: session.requirements?.requirement,
    toolPolicy: session.requirements?.toolPolicy,
    workspace: session.researchWorkspace,
    paperInputs: session.paperInputs,
    paperContext: session.paperContext,
    researchSources: session.researchSources,
    researchArtifacts: session.researchArtifacts,
  });

  return {
    sessionId: session.sessionId || '',
    requirements: session.requirements as UserRequirements,
    pdfText: session.pdfText || '',
    pdfImages: session.pdfImages || [],
    imageStorageIds: session.imageStorageIds || [],
    imageMapping: session.imageMapping,
    researchWorkspace,
    paperContext: researchWorkspace.paperContext,
    researchArtifacts: researchWorkspace.researchArtifacts,
    outlineSseDiagnostics: session.outlineSseDiagnostics,
    sceneOutlines: session.sceneOutlines ?? null,
    currentStep: session.currentStep || 'generating',
    pdfStorageKey: session.pdfStorageKey,
    pdfFileName: session.pdfFileName,
    pdfProviderId: session.pdfProviderId,
    pdfProviderConfig: session.pdfProviderConfig,
    paperInputs: researchWorkspace.paperInputs,
    researchContext: session.researchContext,
    researchSources: researchWorkspace.researchSources,
  };
}

export type GenerationStep = {
  id: string;
  title: string;
  description: string;
  paperTitle?: string;
  paperDescription?: string;
  icon: React.ElementType;
  type: 'analysis' | 'writing' | 'visual';
};

export const ALL_STEPS: GenerationStep[] = [
  {
    id: 'pdf-analysis',
    title: 'generation.analyzingPdf',
    description: 'generation.analyzingPdfDesc',
    paperTitle: 'generation.analyzingPaper',
    paperDescription: 'generation.analyzingPaperDesc',
    icon: ScanLine,
    type: 'analysis',
  },
  {
    id: 'web-search',
    title: 'generation.webSearching',
    description: 'generation.webSearchingDesc',
    paperTitle: 'generation.collectingBackground',
    paperDescription: 'generation.collectingBackgroundDesc',
    icon: Search,
    type: 'analysis',
  },
  {
    id: 'research-bootstrap',
    title: 'generation.researchBootstrap',
    description: 'generation.researchBootstrapDesc',
    paperTitle: 'generation.researchBootstrap',
    paperDescription: 'generation.researchBootstrapDesc',
    icon: ShieldCheck,
    type: 'analysis',
  },
  {
    id: 'agent-generation',
    title: 'generation.agentGeneration',
    description: 'generation.agentGenerationDesc',
    icon: Bot,
    type: 'writing',
  },
  {
    id: 'outline',
    title: 'generation.generatingOutlines',
    description: 'generation.generatingOutlinesDesc',
    paperTitle: 'generation.mappingPaper',
    paperDescription: 'generation.mappingPaperDesc',
    icon: FileText,
    type: 'writing',
  },
  {
    id: 'slide-content',
    title: 'generation.generatingSlideContent',
    description: 'generation.generatingSlideContentDesc',
    paperTitle: 'generation.buildingPaperScenes',
    paperDescription: 'generation.buildingPaperScenesDesc',
    icon: LayoutPanelLeft,
    type: 'visual',
  },
  {
    id: 'actions',
    title: 'generation.generatingActions',
    description: 'generation.generatingActionsDesc',
    paperTitle: 'generation.organizingPaperTeaching',
    paperDescription: 'generation.organizingPaperTeachingDesc',
    icon: Clapperboard,
    type: 'visual',
  },
];

export const getActiveSteps = (session: GenerationSessionState | null) => {
  const isPaperMode = session?.requirements.mode === 'paper';
  const hasDeferredPaperInputs = Boolean(
    session?.paperInputs?.some((input) => input.pdfStorageKey && !input.parsedPdfText),
  );
  const activeStepIds = resolveActiveStepIds({
    requirements: session?.requirements,
    hasPdfToAnalyze: !!session?.pdfStorageKey,
    hasDeferredPaperInputs,
    agentMode: useSettingsStore.getState().agentMode,
  });

  return ALL_STEPS.filter((step) => activeStepIds.includes(step.id)).map((step) =>
    isPaperMode && step.paperTitle && step.paperDescription
      ? {
          ...step,
          title: step.paperTitle,
          description: step.paperDescription,
        }
      : step,
  );
};
