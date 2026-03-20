import type {
  EvidenceDiscipline,
  PaperClaimVerification,
  PaperContext,
  PaperEvidenceRef,
  PaperSection,
  SceneEvidenceStatus,
  SceneEvidenceSummary,
} from '../types/generation.ts';
import type { Scene } from '../types/stage.ts';

type Language = 'zh-CN' | 'en-US';

export function buildSceneEvidenceSummary(params: {
  language: Language;
  paperContext?: PaperContext;
  paperSection?: PaperSection;
  evidenceRefs?: PaperEvidenceRef[];
  evidenceDiscipline?: EvidenceDiscipline;
}): SceneEvidenceSummary | undefined {
  if (!params.paperContext || !params.paperSection) {
    return undefined;
  }

  const evidenceDiscipline = params.evidenceDiscipline === 'guard' ? 'guard' : 'display';
  const relevantClaims = getClaimVerificationsForScene({
    paperContext: params.paperContext,
    paperSection: params.paperSection,
    evidenceRefs: params.evidenceRefs,
  });

  if (relevantClaims.length === 0) {
    if (params.paperSection === 'quiz') {
      return {
        status: 'supported',
        verifiedClaimIds: [],
        reviewClaimIds: [],
        missingClaimIds: [],
        note:
          params.language === 'zh-CN'
            ? '本页是知识检查页，不引入新的事实断言；题目应只回顾前文已经讲过的观点。'
            : 'This is a knowledge-check page. Do not introduce new factual claims here; only assess ideas already introduced earlier.',
      };
    }

    return {
      status: 'guarded',
      verifiedClaimIds: [],
      reviewClaimIds: [],
      missingClaimIds: [],
      note:
        params.language === 'zh-CN'
          ? '当前没有匹配到本页的 claim-level 核验结果。请避免把该页内容表述成已被充分证实的事实。'
          : 'No claim-level verification matched this scene. Avoid presenting the page as fully established fact.',
    };
  }

  const verifiedClaimIds = relevantClaims
    .filter((claim) => claim.status === 'verified')
    .map((claim) => claim.id);
  const reviewClaimIds = relevantClaims
    .filter((claim) => claim.status === 'needs_review')
    .map((claim) => claim.id);
  const missingClaimIds = relevantClaims
    .filter((claim) => claim.status === 'not_found')
    .map((claim) => claim.id);

  const status: SceneEvidenceStatus =
    missingClaimIds.length > 0
      ? 'missing_support'
      : reviewClaimIds.length > 0
        ? 'guarded'
        : 'supported';

  return {
    status,
    verifiedClaimIds,
    reviewClaimIds,
    missingClaimIds,
    note: buildSceneEvidenceNote({
      language: params.language,
      evidenceDiscipline,
      status,
      relevantClaims,
      paperSection: params.paperSection,
    }),
  };
}

export function getClaimVerificationsForScene(params: {
  paperContext?: PaperContext;
  paperSection?: PaperSection;
  evidenceRefs?: PaperEvidenceRef[];
}): PaperClaimVerification[] {
  if (!params.paperContext || !params.paperSection) {
    return [];
  }

  const evidenceRefIds = new Set((params.evidenceRefs || []).map((ref) => ref.id));
  const selected = params.paperContext.claimVerifications.filter((claim) =>
    claimMatchesScene(claim, params.paperSection!, evidenceRefIds),
  );

  return dedupeClaimVerifications(selected);
}

export function formatEvidenceDisciplineContext(params: {
  language: Language;
  paperContext?: PaperContext;
  evidenceDiscipline?: EvidenceDiscipline;
}): string {
  if (!params.paperContext) return '';

  const evidenceDiscipline = params.evidenceDiscipline === 'guard' ? 'guard' : 'display';
  const sectionSummaries = getSceneEvidenceSummariesForPaperContext({
    language: params.language,
    paperContext: params.paperContext,
    evidenceDiscipline,
  });

  const header =
    params.language === 'zh-CN'
      ? '## Evidence Discipline'
      : '## Evidence Discipline';
  const modeLine =
    params.language === 'zh-CN'
      ? `- 当前证据约束：${evidenceDiscipline === 'guard' ? 'guard（生成时必须保守表述）' : 'display（以教师参考为主）'}`
      : `- Active evidence discipline: ${evidenceDiscipline === 'guard' ? 'guard (use conservative wording during generation)' : 'display (reference-first mode)'}`;
  const rules =
    params.language === 'zh-CN'
      ? [
          '- `verified`：可以按“当前材料直接支持”来组织讲解，但不要额外扩张结论。',
          '- `needs_review`：必须降级成“待复核/需要进一步核查/当前证据还不够强”的表述。',
          '- `not_found`：只能写成“作者声称/当前材料未能直接支持/值得追问的问题”，不能写成已被证实。',
        ]
      : [
          '- `verified`: you may present it as directly supported by the current material, but do not over-extend the conclusion.',
          '- `needs_review`: downgrade the wording to “needs review”, “requires follow-up checking”, or “the evidence is still partial”.',
          '- `not_found`: frame it only as an author claim, an unsupported point in the current material, or an open question. Do not present it as established fact.',
        ];

  const sectionLines = sectionSummaries.map(
    (item) =>
      `- ${getSectionLabel(item.paperSection, params.language)}: ${getSceneEvidenceStatusLabel(item.evidenceSummary.status, params.language)}; ${item.evidenceSummary.note}`,
  );

  return [header, '', modeLine, ...rules, '', ...sectionLines].join('\n');
}

export function formatSceneEvidenceSummaryForPrompt(params: {
  language: Language;
  evidenceSummary?: SceneEvidenceSummary;
}): string {
  if (!params.evidenceSummary) return '';

  const summary = params.evidenceSummary;
  return [
    '## Scene Evidence Summary',
    '',
    `- Status: ${summary.status}`,
    `- Verified claim ids: ${summary.verifiedClaimIds.join(', ') || 'none'}`,
    `- Needs-review claim ids: ${summary.reviewClaimIds.join(', ') || 'none'}`,
    `- Missing-support claim ids: ${summary.missingClaimIds.join(', ') || 'none'}`,
    `- Guidance: ${summary.note}`,
  ].join('\n');
}

export function getSceneEvidenceSummariesForPaperContext(params: {
  language: Language;
  paperContext?: PaperContext;
  evidenceDiscipline?: EvidenceDiscipline;
}): Array<{
  paperSection: PaperSection;
  evidenceSummary: SceneEvidenceSummary;
}> {
  if (!params.paperContext) {
    return [];
  }

  const sections = getPaperSectionsForContext(params.paperContext);
  return sections
    .map((paperSection) => {
      const evidenceRefs = params.paperContext!.evidenceRefs.filter(
        (ref) => ref.sceneSection === paperSection,
      );
      const evidenceSummary = buildSceneEvidenceSummary({
        language: params.language,
        paperContext: params.paperContext,
        paperSection,
        evidenceRefs,
        evidenceDiscipline: params.evidenceDiscipline,
      });

      return evidenceSummary ? { paperSection, evidenceSummary } : null;
    })
    .filter((item): item is { paperSection: PaperSection; evidenceSummary: SceneEvidenceSummary } => Boolean(item));
}

export function getSceneEvidenceStatusLabel(
  status: SceneEvidenceStatus,
  language: Language,
): string {
  if (language === 'zh-CN') {
    if (status === 'supported') return '已支撑';
    if (status === 'guarded') return '需保守表述';
    return '缺直接支持';
  }

  if (status === 'supported') return 'Supported';
  if (status === 'guarded') return 'Guarded';
  return 'Missing Direct Support';
}

export function getSceneEvidenceStatusClass(status: SceneEvidenceStatus): string {
  switch (status) {
    case 'supported':
      return 'supported';
    case 'guarded':
      return 'guarded';
    case 'missing_support':
      return 'missing_support';
  }
}

export function getStageClaimVerificationCounts(
  claimVerifications: PaperClaimVerification[],
): {
  verified: number;
  needsReview: number;
  missingSupport: number;
} {
  return {
    verified: claimVerifications.filter((item) => item.status === 'verified').length,
    needsReview: claimVerifications.filter((item) => item.status === 'needs_review').length,
    missingSupport: claimVerifications.filter((item) => item.status === 'not_found').length,
  };
}

export function getSceneEvidenceSummaryForScene(params: {
  language: Language;
  scene: Pick<Scene, 'paperSection' | 'evidenceRefs' | 'evidenceSummary'>;
  paperContext?: PaperContext;
  evidenceDiscipline?: EvidenceDiscipline;
}): SceneEvidenceSummary | undefined {
  if (params.scene.evidenceSummary) {
    return params.scene.evidenceSummary;
  }

  return buildSceneEvidenceSummary({
    language: params.language,
    paperContext: params.paperContext,
    paperSection: params.scene.paperSection,
    evidenceRefs: params.scene.evidenceRefs,
    evidenceDiscipline: params.evidenceDiscipline,
  });
}

function claimMatchesScene(
  claim: PaperClaimVerification,
  paperSection: PaperSection,
  evidenceRefIds: Set<string>,
): boolean {
  if (claim.sceneSection === paperSection) {
    return true;
  }

  if (evidenceRefIds.size === 0) {
    return false;
  }

  const claimEvidenceIds = new Set<string>([
    ...claim.evidenceRefIds,
    ...(claim.targetEvidenceRefIds || []),
    ...claim.sources
      .map((source) => source.evidenceRefId)
      .filter((value): value is string => Boolean(value)),
  ]);

  for (const evidenceRefId of claimEvidenceIds) {
    if (evidenceRefIds.has(evidenceRefId)) {
      return true;
    }
  }

  return false;
}

function dedupeClaimVerifications(
  claimVerifications: PaperClaimVerification[],
): PaperClaimVerification[] {
  const seen = new Set<string>();
  return claimVerifications.filter((claim) => {
    if (seen.has(claim.id)) return false;
    seen.add(claim.id);
    return true;
  });
}

function buildSceneEvidenceNote(params: {
  language: Language;
  evidenceDiscipline: EvidenceDiscipline;
  status: SceneEvidenceStatus;
  relevantClaims: PaperClaimVerification[];
  paperSection: PaperSection;
}): string {
  const verifiedCount = params.relevantClaims.filter((claim) => claim.status === 'verified').length;
  const reviewCount = params.relevantClaims.filter((claim) => claim.status === 'needs_review').length;
  const missingCount = params.relevantClaims.filter((claim) => claim.status === 'not_found').length;

  if (params.language === 'zh-CN') {
    if (params.status === 'missing_support') {
      return `本页对应 ${missingCount} 条缺直接支持的断言。请把相关内容写成“作者声称/当前材料未能直接支持/值得继续追问”，不要写成已被证实。`;
    }
    if (params.status === 'guarded') {
      return params.evidenceDiscipline === 'guard'
        ? `本页有 ${reviewCount} 条待复核断言。请使用保守表述，例如“当前证据显示”“还需要进一步核查”，避免下结论。`
        : `本页有 ${reviewCount} 条待复核断言。可保留这些不确定点作为课堂讨论，但不要把它们说成已经证实。`;
    }
    if (params.paperSection === 'quiz') {
      return '本页应只复习前文已讲过的观点，不要在测验环节引入新的未核验断言。';
    }
    return `本页已有 ${verifiedCount} 条已验证断言支撑。可以按证据来组织讲解，但仍不要超出材料外推结论。`;
  }

  if (params.status === 'missing_support') {
    return `This scene includes ${missingCount} claims without direct support. Frame them only as author claims, unsupported points in the current material, or follow-up questions.`;
  }
  if (params.status === 'guarded') {
    return params.evidenceDiscipline === 'guard'
      ? `This scene includes ${reviewCount} claims that still need review. Use conservative wording such as “the current material suggests” or “this still needs verification”.`
      : `This scene includes ${reviewCount} claims that still need review. Keep the uncertainty visible and do not present them as fully established facts.`;
  }
  if (params.paperSection === 'quiz') {
    return 'Use this quiz only to assess ideas already introduced earlier; do not add new unverified claims in the quiz narration.';
  }
  return `This scene is backed by ${verifiedCount} verified claims. You may teach them as supported findings, but do not extend beyond the available evidence.`;
}

function getPaperSectionsForContext(paperContext: PaperContext): PaperSection[] {
  const sections = new Set<PaperSection>([
    'overview',
    'problem',
    'method',
    'formula_or_reasoning',
    'experiment',
    'limitations',
  ]);

  if (paperContext.evidenceRefs.some((ref) => ref.sceneSection === 'quiz')) {
    sections.add('quiz');
  }

  return [...sections];
}

function getSectionLabel(section: PaperSection, language: Language): string {
  const labels: Record<PaperSection, { zh: string; en: string }> = {
    overview: { zh: '总览', en: 'Overview' },
    problem: { zh: '问题与贡献', en: 'Problem and Contributions' },
    method: { zh: '方法主线', en: 'Method' },
    formula_or_reasoning: { zh: '公式与推理', en: 'Formula and Reasoning' },
    experiment: { zh: '实验与证据', en: 'Experiment and Evidence' },
    limitations: { zh: '局限与开放问题', en: 'Limitations and Open Questions' },
    quiz: { zh: '知识检查', en: 'Knowledge Check' },
  };

  return language === 'zh-CN' ? labels[section].zh : labels[section].en;
}
