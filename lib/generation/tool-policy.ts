import type {
  GenerationMode,
  ToolPolicy,
  ToolPolicyBudgetLevel,
  UserRequirements,
} from '@/lib/types/generation';

const DEFAULT_MODE: GenerationMode = 'lesson';

const DEFAULT_TOOL_POLICY: ToolPolicy = {
  allowWebSearch: false,
  allowImageGeneration: false,
  allowVideoGeneration: false,
  allowTTS: true,
  budgetLevel: 'low',
  allowAcademicSearch: false,
  allowRepoRead: false,
  allowDerivationCheck: false,
  allowSandbox: false,
  evidenceDiscipline: 'display',
};

export function normalizeGenerationMode(mode?: GenerationMode): GenerationMode {
  return mode || DEFAULT_MODE;
}

export function normalizeToolPolicy(
  policy?: Partial<ToolPolicy>,
  fallback?: Partial<ToolPolicy>,
): ToolPolicy {
  return {
    ...DEFAULT_TOOL_POLICY,
    ...fallback,
    ...policy,
    allowSandbox: false,
  };
}

export function createToolPolicyPreset(
  mode: GenerationMode,
  current?: Partial<ToolPolicy>,
): ToolPolicy {
  const existing = normalizeToolPolicy(current);

  if (mode === 'paper') {
    return normalizeToolPolicy({
      allowWebSearch: true,
      allowImageGeneration: false,
      allowVideoGeneration: false,
      allowTTS: true,
      budgetLevel: 'medium',
      allowAcademicSearch: true,
      allowRepoRead: false,
      allowDerivationCheck: true,
      evidenceDiscipline: 'guard',
    });
  }

  if (mode === 'explore') {
    return normalizeToolPolicy({
      allowWebSearch: true,
      allowImageGeneration: existing.allowImageGeneration,
      allowVideoGeneration: existing.allowVideoGeneration,
      allowTTS: existing.allowTTS,
      budgetLevel: 'medium',
      allowAcademicSearch: existing.allowAcademicSearch,
      allowRepoRead: existing.allowRepoRead,
      allowDerivationCheck: existing.allowDerivationCheck,
      evidenceDiscipline: 'display',
    });
  }

  return normalizeToolPolicy({
    allowWebSearch: false,
    allowImageGeneration: false,
    allowVideoGeneration: false,
    allowTTS: true,
    budgetLevel: 'low',
    allowAcademicSearch: false,
    allowRepoRead: false,
    allowDerivationCheck: false,
    evidenceDiscipline: 'display',
  });
}

export function resolveToolPolicy(mode?: GenerationMode, policy?: Partial<ToolPolicy>): ToolPolicy {
  const resolvedMode = normalizeGenerationMode(mode);
  const normalized = normalizeToolPolicy(policy, createToolPolicyPreset(resolvedMode, policy));
  const resolved = {
    ...normalized,
    allowAcademicSearch: normalized.allowWebSearch ? normalized.allowAcademicSearch : false,
  };

  if (resolvedMode === 'lesson') {
    return {
      ...resolved,
      allowAcademicSearch: false,
      allowRepoRead: false,
      allowDerivationCheck: false,
      allowSandbox: false,
      evidenceDiscipline: 'display',
    };
  }

  if (resolvedMode !== 'explore') {
    return {
      ...resolved,
      allowRepoRead: false,
      allowSandbox: false,
    };
  }

  return {
    ...resolved,
    allowSandbox: false,
    evidenceDiscipline: 'display',
  };
}

export function getEnabledToolCount(policy?: Partial<ToolPolicy>): number {
  const resolved = normalizeToolPolicy(policy);
  return [
    resolved.allowWebSearch,
    resolved.allowImageGeneration,
    resolved.allowVideoGeneration,
    resolved.allowTTS,
    resolved.allowAcademicSearch,
    resolved.allowRepoRead,
    resolved.allowDerivationCheck,
  ].filter(Boolean).length;
}

export function isWebSearchEnabled(
  requirements?: Pick<UserRequirements, 'webSearch' | 'toolPolicy'> | null,
): boolean {
  if (!requirements) return false;
  if (requirements.toolPolicy) {
    return normalizeToolPolicy(requirements.toolPolicy).allowWebSearch;
  }
  return !!requirements.webSearch;
}

export function isAcademicSearchEnabled(
  requirements?: Pick<UserRequirements, 'toolPolicy'> | null,
): boolean {
  if (!requirements?.toolPolicy) return false;
  const policy = normalizeToolPolicy(requirements.toolPolicy);
  return policy.allowWebSearch && policy.allowAcademicSearch;
}

function formatBudgetLabel(
  budgetLevel: ToolPolicyBudgetLevel,
  language: 'zh-CN' | 'en-US',
): string {
  if (language === 'zh-CN') {
    return budgetLevel === 'high' ? '高' : budgetLevel === 'medium' ? '中' : '低';
  }
  return budgetLevel === 'high' ? 'High' : budgetLevel === 'medium' ? 'Medium' : 'Low';
}

export function buildTeacherControlPrompt(
  requirements: Pick<UserRequirements, 'language' | 'mode' | 'toolPolicy'>,
): string {
  const language = requirements.language === 'en-US' ? 'en-US' : 'zh-CN';
  const mode = normalizeGenerationMode(requirements.mode);
  const policy = resolveToolPolicy(mode, requirements.toolPolicy);

  if (language === 'zh-CN') {
    const modeLabel = mode === 'paper' ? '论文模式' : mode === 'explore' ? '探索模式' : '讲解模式';

    return [
      '## 教师控制策略',
      '',
      `- 当前模式：${modeLabel}`,
      `- 预算等级：${formatBudgetLabel(policy.budgetLevel, language)}`,
      `- 联网搜索：${policy.allowWebSearch ? '允许' : '禁止'}`,
      `- 图片生成：${policy.allowImageGeneration ? '允许' : '禁止'}`,
      `- 视频生成：${policy.allowVideoGeneration ? '允许' : '禁止'}`,
      `- 语音合成：${policy.allowTTS ? '允许' : '禁止'}`,
      `- 学术检索：${policy.allowAcademicSearch ? '允许' : '禁止'}`,
      `- 仓库读取：${policy.allowRepoRead ? '允许（仅协议/只读预留）' : '禁止'}`,
      `- 推导检查：${policy.allowDerivationCheck ? '允许' : '禁止'}`,
      '- 运行沙箱：当前版本未开放，禁止主动规划',
      `- 证据约束：${policy.evidenceDiscipline === 'guard' ? 'guard（未充分核验的断言必须保守表述）' : 'display（核验结果仅作为教师参考）'}`,
      '',
      '请以“教师可控、默认保守”为第一原则设计课堂大纲。',
      '除非当前策略允许，否则不要假设可以联网、生成媒体、读取外部仓库、做推导检查或执行代码。',
      policy.evidenceDiscipline === 'guard'
        ? '对于未充分核验的论文断言，必须显式写成“待复核”或“当前材料未直接支持”，不能把它们表述成已被证实。'
        : '如果看到未充分核验的论文断言，请保留不确定性，不要把它们表述成已被证实。',
      '如果材料不足，请优先在现有材料内重组课堂，不要擅自扩展到未授权工具。',
    ].join('\n');
  }

  const modeLabel =
    mode === 'paper' ? 'Paper mode' : mode === 'explore' ? 'Explore mode' : 'Lesson mode';

  return [
    '## Teacher Control Policy',
    '',
    `- Active mode: ${modeLabel}`,
    `- Budget level: ${formatBudgetLabel(policy.budgetLevel, language)}`,
    `- Web search: ${policy.allowWebSearch ? 'allowed' : 'disabled'}`,
    `- Image generation: ${policy.allowImageGeneration ? 'allowed' : 'disabled'}`,
    `- Video generation: ${policy.allowVideoGeneration ? 'allowed' : 'disabled'}`,
    `- Text-to-speech: ${policy.allowTTS ? 'allowed' : 'disabled'}`,
    `- Academic search: ${policy.allowAcademicSearch ? 'allowed' : 'disabled'}`,
    `- Repository read: ${policy.allowRepoRead ? 'allowed as protocol-only placeholder' : 'disabled'}`,
    `- Derivation check: ${policy.allowDerivationCheck ? 'allowed' : 'disabled'}`,
    '- Sandbox execution: unavailable in this version, do not plan around it',
    `- Evidence discipline: ${policy.evidenceDiscipline === 'guard' ? 'guard (use conservative wording for unresolved claims)' : 'display (reference-only)'}`,
    '',
    'Design the lesson outline with teacher control and conservative defaults as the primary constraint.',
    'Do not assume internet access, media generation, repository reading, derivation checking, or code execution unless the current policy explicitly allows it.',
    policy.evidenceDiscipline === 'guard'
      ? 'For under-verified paper claims, explicitly mark them as needing review or lacking direct support instead of presenting them as established facts.'
      : 'If you encounter under-verified paper claims, keep the uncertainty visible instead of presenting them as established facts.',
    'If the provided material is insufficient, stay within the available sources instead of inventing new tool-assisted steps.',
  ].join('\n');
}
