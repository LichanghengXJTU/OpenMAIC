import type { AgentInfo } from '@/lib/generation/generation-pipeline';
import { normalizeGenerationMode, resolveToolPolicy } from '@/lib/generation/tool-policy';
import { normalizeResearchWorkspace } from '@/lib/research/workspace';
import type {
  GenerationMode,
  PaperContext,
  PaperInputState,
  PdfImage,
  ResearchArtifact,
  ResearchWorkspace,
  ToolPolicy,
} from '@/lib/types/generation';

export interface GenerationResumeParams {
  language?: 'zh-CN' | 'en-US';
  pdfImages?: PdfImage[];
  researchWorkspace?: ResearchWorkspace;
  paperInputs?: PaperInputState[];
  paperContext?: PaperContext;
  researchArtifacts?: ResearchArtifact[];
  agents?: AgentInfo[];
  userProfile?: string;
  mode?: GenerationMode;
  toolPolicy?: ToolPolicy;
}

export function normalizeGenerationResumeParams(
  params?: Partial<GenerationResumeParams> | null,
): GenerationResumeParams {
  const mode = normalizeGenerationMode(params?.mode);
  const language = params?.language === 'en-US' ? 'en-US' : 'zh-CN';
  const researchWorkspace = normalizeResearchWorkspace({
    language,
    workspace: params?.researchWorkspace,
    paperInputs: params?.paperInputs,
    paperContext: params?.paperContext,
    researchArtifacts: params?.researchArtifacts,
  });

  return {
    language,
    pdfImages: params?.pdfImages,
    researchWorkspace,
    paperInputs: researchWorkspace.paperInputs,
    paperContext: researchWorkspace.paperContext,
    researchArtifacts: researchWorkspace.researchArtifacts,
    agents: params?.agents,
    userProfile: params?.userProfile,
    mode,
    toolPolicy: resolveToolPolicy(mode, params?.toolPolicy),
  };
}

export function parseGenerationResumeParams(raw?: string | null): GenerationResumeParams {
  if (!raw) return normalizeGenerationResumeParams();

  try {
    return normalizeGenerationResumeParams(JSON.parse(raw) as Partial<GenerationResumeParams>);
  } catch {
    return normalizeGenerationResumeParams();
  }
}
