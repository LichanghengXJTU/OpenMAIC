import { isAcademicSearchEnabled, isWebSearchEnabled } from '../../lib/generation/tool-policy.ts';
import type { UserRequirements } from '../../lib/types/generation.ts';

export interface ActiveStepInput {
  requirements?: Pick<UserRequirements, 'mode' | 'webSearch' | 'toolPolicy'> | null;
  hasPdfToAnalyze?: boolean;
  hasDeferredPaperInputs?: boolean;
  agentMode?: 'preset' | 'auto';
}

export function resolveActiveStepIds(params: ActiveStepInput): string[] {
  const isPaperMode = params.requirements?.mode === 'paper';
  const hasPdfAnalysis = Boolean(params.hasPdfToAnalyze || params.hasDeferredPaperInputs);
  const stepIds = [
    hasPdfAnalysis ? 'pdf-analysis' : null,
    isPaperMode
      ? 'research-bootstrap'
      : isWebSearchEnabled(params.requirements) ? 'web-search' : null,
    params.agentMode === 'auto' ? 'agent-generation' : null,
    'outline',
    'slide-content',
    'actions',
  ].filter((stepId): stepId is string => Boolean(stepId));

  if (
    isPaperMode &&
    !stepIds.includes('research-bootstrap') &&
    isAcademicSearchEnabled(params.requirements)
  ) {
    stepIds.splice(hasPdfAnalysis ? 1 : 0, 0, 'research-bootstrap');
  }

  return stepIds;
}
