import type { AgentInfo } from '@/lib/generation/generation-pipeline';
import { normalizeGenerationMode, resolveToolPolicy } from '@/lib/generation/tool-policy';
import type { GenerationMode, PdfImage, ToolPolicy } from '@/lib/types/generation';

export interface GenerationResumeParams {
  pdfImages?: PdfImage[];
  agents?: AgentInfo[];
  userProfile?: string;
  mode?: GenerationMode;
  toolPolicy?: ToolPolicy;
}

export function normalizeGenerationResumeParams(
  params?: Partial<GenerationResumeParams> | null,
): GenerationResumeParams {
  const mode = normalizeGenerationMode(params?.mode);

  return {
    pdfImages: params?.pdfImages,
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
