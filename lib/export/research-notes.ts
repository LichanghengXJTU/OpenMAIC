import type { Scene, Stage } from '../types/stage.ts';
import type {
  ClaimVerificationSource,
  DerivationCheckArtifactItem,
  EvidenceDiscipline,
  PaperClaimVerification,
  PaperEvidenceRef,
  PaperSection,
  ResearchJob,
  ResearchKnowledgeBase,
} from '../types/generation.ts';
import {
  getAcademicSearchItems,
  getClaimVerificationItems,
  getDerivationCheckItems,
  getRepoEntryItems,
  getRepoModuleItems,
  getRepoOverviewItems,
} from '../research/artifacts.ts';
import { normalizeResearchWorkspace } from '../research/workspace.ts';
import {
  getSceneEvidenceStatusLabel,
  getSceneEvidenceSummaryForScene,
} from '../generation/evidence-discipline.ts';

type Language = 'zh-CN' | 'en-US';

export function buildResearchNotesMarkdown(stage: Stage | null, scenes: Scene[]): string {
  if (!stage) {
    throw new Error('Paper context is not available for research-notes export');
  }

  const language: Language = stage.language === 'en-US' ? 'en-US' : 'zh-CN';
  const workspaceSource = stage.researchWorkspace
    ? {
        workspace: stage.researchWorkspace,
      }
    : {
        workspace: {
          paperContext: stage.paperContext,
          researchSources: stage.researchSources,
          researchArtifacts: stage.researchArtifacts,
          paperInputs: (stage.paperInputs || []).map((input) => ({
            id: input.id,
            title: input.title,
          })),
        },
      };
  const workspace = normalizeResearchWorkspace({
    language,
    ...workspaceSource,
  });
  if (!workspace.paperContext) {
    throw new Error('Paper context is not available for research-notes export');
  }

  const context = workspace.paperContext;
  const artifactClaimVerifications = getClaimVerificationItems(workspace.researchArtifacts).map(
    ({ itemType: _itemType, ...claim }) => claim,
  );
  const claimVerifications =
    artifactClaimVerifications.length > 0
      ? artifactClaimVerifications
      : workspace.paperContext.claimVerifications;
  const artifactBackgroundSources = getAcademicSearchItems(workspace.researchArtifacts).map(
    (item) => ({
      title: item.title,
      url: item.url,
      summary: item.summary,
    }),
  );
  const backgroundSources =
    artifactBackgroundSources.length > 0
      ? artifactBackgroundSources
      : workspace.researchSources || [];
  const derivationChecks = getDerivationCheckItems(
    workspace.researchArtifacts,
  ) as DerivationCheckArtifactItem[];
  const repoOverview = getRepoOverviewItems(workspace.researchArtifacts)[0];
  const repoEntries = getRepoEntryItems(workspace.researchArtifacts);
  const repoModules = getRepoModuleItems(workspace.researchArtifacts);
  const repoTargetPath = repoOverview?.path || workspace.repoTarget?.path;
  const orderedScenes = [...scenes].sort((a, b) => a.order - b.order);
  const lecturePath = orderedScenes.map((scene) => scene.title).filter(Boolean);
  const lectureNotes = extractLectureHighlights(orderedScenes);
  const todoItems = buildTodoItems(context, lecturePath, language);

  const title =
    sanitizeText(stage.name) || localize(language, '论文研究笔记', 'Paper Research Notes');

  if (context.kind === 'compare') {
    return [
      `# ${title}`,
      '',
      `## ${localize(language, '比较任务概览', 'Compare Session Overview')}`,
      `- ${localize(language, '标题', 'Title')}: ${sanitizeText(stage.name) || localize(language, '未命名比较课堂', 'Untitled compare classroom')}`,
      `- ${localize(language, '语言', 'Language')}: ${language === 'zh-CN' ? '中文' : 'English'}`,
      `- ${localize(language, '论文数', 'Paper count')}: ${context.papers.length}`,
      `- ${localize(language, '共同问题', 'Shared question')}: ${sanitizeText(context.sharedQuestion)}`,
      lecturePath.length > 0
        ? `- ${localize(language, '课堂比较路径', 'Compare path')}: ${lecturePath.join(' -> ')}`
        : '',
      lectureNotes.length > 0
        ? `- ${localize(language, '课堂讲解摘录', 'Lecture note excerpts')}: ${lectureNotes.join(language === 'zh-CN' ? '；' : '; ')}`
        : '',
      '',
      `## ${localize(language, '论文列表', 'Papers')}`,
      ...context.papers.flatMap((paper) => [
        `### ${sanitizeText(paper.title)}`,
        ...formatBullets(
          [paper.summary, paper.contributions[0], paper.methodFlow[0], paper.limitations[0]].filter(
            (item): item is string => Boolean(item),
          ),
          4,
        ),
        '',
      ]),
      `## ${localize(language, '比较矩阵', 'Comparison Matrix')}`,
      ...context.comparisonMatrix.flatMap((row) => [
        `### ${sanitizeText(row.label)}`,
        `- ${sanitizeText(row.summary)}`,
        ...row.entries.map(
          (entry) => `- ${sanitizeText(entry.paperTitle)}: ${sanitizeText(entry.value)}`,
        ),
        '',
      ]),
      `## ${localize(language, 'Repo Walkthrough', 'Repo Walkthrough')}`,
      ...formatRepoWalkthrough({
        repoTargetPath,
        repoEntries,
        repoModules,
        language,
      }),
      '',
      `## ${localize(language, '关键分歧与比较结论', 'Key Differences and Compare Takeaways')}`,
      ...formatBullets(
        [...context.methodFlow, ...context.experimentSetup, ...context.limitations],
        8,
      ),
      '',
      `## ${localize(language, '边界条件与待核查问题', 'Boundary Conditions and Pending Checks')}`,
      ...formatPendingCheckSummary(claimVerifications, context.evidenceRefs, language),
      '',
      `## ${localize(language, '研究任务溯源', 'Research Job Provenance')}`,
      ...formatResearchJobProvenance(workspace.jobs, workspace.knowledgeBase, language),
      '',
      `## ${localize(language, 'Scene 证据风险摘要', 'Scene Evidence Risk Summary')}`,
      ...formatSceneEvidenceRiskSummary(
        orderedScenes,
        context,
        language,
        stage.toolPolicy?.evidenceDiscipline,
      ),
      '',
      `## ${localize(language, '讨论问题', 'Discussion Prompts')}`,
      ...formatBullets(context.discussionPrompts, 6),
      '',
      `## ${localize(language, '下一轮 Reading Group TODO', 'Next Reading Group TODO')}`,
      ...formatBullets(todoItems, 6),
      '',
      `## ${localize(language, '断言核验附录', 'Citation Appendix')}`,
      ...formatClaimVerificationAppendix(claimVerifications, context.evidenceRefs, language),
      '',
      `## ${localize(language, '推导检查附录', 'Derivation Appendix')}`,
      ...formatDerivationAppendix(derivationChecks, language),
      '',
      `## ${localize(language, 'Claim Gap 附录', 'Claim Gap Appendix')}`,
      ...formatClaimGapAppendix(context.evidenceRefs, language),
      '',
      `## ${localize(language, '证据附录', 'Evidence Appendix')}`,
      ...formatEvidenceAppendix(context.evidenceRefs, language),
      '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  return [
    `# ${title}`,
    '',
    `## ${localize(language, '论文基本信息', 'Paper Basics')}`,
    `- ${localize(language, '标题', 'Title')}: ${sanitizeText(stage.name) || localize(language, '未命名论文', 'Untitled paper')}`,
    `- ${localize(language, '语言', 'Language')}: ${language === 'zh-CN' ? '中文' : 'English'}`,
    `- ${localize(language, '场景数', 'Scene count')}: ${orderedScenes.length}`,
    lecturePath.length > 0
      ? `- ${localize(language, '课堂导读结构', 'Walkthrough path')}: ${lecturePath.join(language === 'zh-CN' ? ' -> ' : ' -> ')}`
      : '',
    lectureNotes.length > 0
      ? `- ${localize(language, '课堂讲解摘录', 'Lecture note excerpts')}: ${lectureNotes.join(language === 'zh-CN' ? '；' : '; ')}`
      : '',
    '',
    `## ${localize(language, '核心问题', 'Core Problem')}`,
    ...formatBullets(
      [
        context.paperSummary,
        ...extractSceneKeyPoints(orderedScenes, ['overview', 'summary', 'problem', '总览', '问题']),
      ],
      4,
    ),
    '',
    `## ${localize(language, '贡献列表', 'Contributions')}`,
    ...formatBullets(context.contributions, 5),
    '',
    `## ${localize(language, '方法主线', 'Method Flow')}`,
    ...formatBullets(
      [
        ...context.methodFlow,
        ...extractSceneKeyPoints(orderedScenes, ['method', 'approach', '方法', '模型']),
      ],
      5,
    ),
    '',
    `## ${localize(language, '关键公式/图表/实验摘要', 'Key Formulas / Figures / Experiment Summary')}`,
    ...formatBullets(buildEvidenceSummary(context, orderedScenes, language), 6),
    '',
    `## ${localize(language, '局限与开放问题', 'Limitations and Open Questions')}`,
    ...formatBullets(context.limitations, 5),
    '',
    `## ${localize(language, '边界条件摘要', 'Boundary Condition Summary')}`,
    ...formatClaimGapAppendix(context.evidenceRefs, language),
    '',
    `## ${localize(language, '讨论问题', 'Discussion Prompts')}`,
    ...formatBullets(context.discussionPrompts, 5),
    '',
    `## ${localize(language, '阅读检查清单', 'Reading Checklist')}`,
    ...formatBullets(context.readingChecklist, 5),
    '',
    `## ${localize(language, '后续实验 TODO', 'Follow-up Experiment TODO')}`,
    ...formatBullets(todoItems, 5),
    '',
    `## ${localize(language, 'Repo Walkthrough', 'Repo Walkthrough')}`,
    ...formatRepoWalkthrough({
      repoTargetPath,
      repoEntries,
      repoModules,
      language,
    }),
    '',
    backgroundSources.length > 0
      ? `## ${localize(language, '背景来源', 'Background Sources')}`
      : '',
    ...(backgroundSources.length > 0
      ? backgroundSources.map((source) => `- [${sanitizeText(source.title)}](${source.url})`)
      : []),
    backgroundSources.length > 0 ? '' : '',
    `## ${localize(language, '仍待核查', 'Still Needs Verification')}`,
    ...formatPendingCheckSummary(claimVerifications, context.evidenceRefs, language),
    '',
    `## ${localize(language, '研究任务溯源', 'Research Job Provenance')}`,
    ...formatResearchJobProvenance(workspace.jobs, workspace.knowledgeBase, language),
    '',
    `## ${localize(language, 'Scene 证据风险摘要', 'Scene Evidence Risk Summary')}`,
    ...formatSceneEvidenceRiskSummary(
      orderedScenes,
      context,
      language,
      stage.toolPolicy?.evidenceDiscipline,
    ),
    '',
    `## ${localize(language, '断言核验附录', 'Citation Appendix')}`,
    ...formatClaimVerificationAppendix(claimVerifications, context.evidenceRefs, language),
    '',
    `## ${localize(language, '推导检查附录', 'Derivation Appendix')}`,
    ...formatDerivationAppendix(derivationChecks, language),
    '',
    `## ${localize(language, '证据附录', 'Evidence Appendix')}`,
    ...formatEvidenceAppendix(context.evidenceRefs, language),
    '',
  ]
    .filter(Boolean)
    .join('\n');
}

function buildEvidenceSummary(
  context: NonNullable<Stage['paperContext']>,
  orderedScenes: Scene[],
  language: Language,
): string[] {
  const formulaLines = context.keyFormulas.map((formula) => {
    const pageText =
      formula.page != null
        ? language === 'zh-CN'
          ? `（第 ${formula.page} 页）`
          : ` (page ${formula.page})`
        : '';

    return formula.latex
      ? `${formula.description}${pageText}: ${formula.latex}`
      : `${formula.description}${pageText}`;
  });

  const figureLines = context.tablesAndFigures.map((item) =>
    item.label ? `${item.label}: ${item.summary}` : item.summary,
  );

  return [
    ...formulaLines,
    ...figureLines,
    ...context.evidenceRefs
      .filter((ref) => ref.kind === 'search')
      .slice(0, 2)
      .map((ref) =>
        ref.url ? `${ref.title}: ${ref.summary} (${ref.url})` : `${ref.title}: ${ref.summary}`,
      ),
    ...context.experimentSetup,
    ...extractSceneKeyPoints(orderedScenes, [
      'formula',
      'symbol',
      'experiment',
      'result',
      '公式',
      '符号',
      '实验',
      '结果',
    ]),
    localize(
      language,
      '如需复查，请回到对应 scene 查看生成内容与课堂讲解笔记。',
      'Return to the corresponding scene if you need to re-check the generated content and lecture notes.',
    ),
  ];
}

function buildTodoItems(
  context: NonNullable<Stage['paperContext']>,
  lecturePath: string[],
  language: Language,
): string[] {
  const todo: string[] = [];

  if (context.keyFormulas[0]) {
    todo.push(
      localize(
        language,
        `复查公式推导：${context.keyFormulas[0].description}`,
        `Re-derive the main formula: ${context.keyFormulas[0].description}`,
      ),
    );
  }

  if (context.experimentSetup[0]) {
    todo.push(
      localize(
        language,
        `补做实验核对：${context.experimentSetup[0]}`,
        `Re-check the experiment setup: ${context.experimentSetup[0]}`,
      ),
    );
  }

  if (context.limitations[0]) {
    todo.push(
      localize(
        language,
        `围绕局限继续追问：${context.limitations[0]}`,
        `Follow up on the main limitation: ${context.limitations[0]}`,
      ),
    );
  }

  if (context.discussionPrompts[0]) {
    todo.push(
      localize(
        language,
        `准备讨论问题：${context.discussionPrompts[0]}`,
        `Prepare a discussion around: ${context.discussionPrompts[0]}`,
      ),
    );
  }

  if (lecturePath[0]) {
    todo.push(
      localize(
        language,
        `按课堂结构回顾一遍：${lecturePath.join(' -> ')}`,
        `Review the lecture path once: ${lecturePath.join(' -> ')}`,
      ),
    );
  }

  todo.push(
    localize(
      language,
      '整理下一次 reading group 需要重点讨论的问题。',
      'Prepare the main discussion questions for the next reading group.',
    ),
  );

  return dedupe(todo);
}

function formatSceneEvidenceRiskSummary(
  scenes: Scene[],
  context: NonNullable<Stage['paperContext']>,
  language: Language,
  evidenceDiscipline?: EvidenceDiscipline,
): string[] {
  const sceneLines = scenes
    .filter((scene) => scene.paperSection)
    .flatMap((scene) => {
      const summary = getSceneEvidenceSummaryForScene({
        language,
        scene,
        paperContext: context,
        evidenceDiscipline,
      });

      if (!summary) {
        return [
          `### ${sanitizeText(scene.title)}`,
          `- ${localize(
            language,
            '没有可用的 scene 证据摘要。',
            'No scene evidence summary is available.',
          )}`,
          '',
        ];
      }

      return [
        `### ${sanitizeText(scene.title)}`,
        `- ${localize(language, '状态', 'Status')}: ${getSceneEvidenceStatusLabel(summary.status, language)}`,
        `- ${localize(language, '说明', 'Guidance')}: ${sanitizeText(summary.note)}`,
        '',
      ];
    });

  if (sceneLines.length > 0) {
    return sceneLines;
  }

  return [
    `- ${localize(
      language,
      '当前没有带 paperSection 的 scene，因此没有 scene 级证据风险摘要。',
      'No paper-section scenes were captured, so no scene-level evidence risk summary is available.',
    )}`,
  ];
}

function extractLectureHighlights(orderedScenes: Scene[]): string[] {
  const highlights: string[] = [];

  for (const scene of orderedScenes) {
    for (const action of scene.actions || []) {
      if (action.type !== 'speech' || !('text' in action) || typeof action.text !== 'string') {
        continue;
      }

      const text = sanitizeText(action.text);
      if (!text) continue;
      highlights.push(truncate(text, 80));

      if (highlights.length >= 3) {
        return highlights;
      }
    }
  }

  return highlights;
}

function extractSceneKeyPoints(orderedScenes: Scene[], keywords: string[]): string[] {
  const matches: string[] = [];

  for (const scene of orderedScenes) {
    const haystack = [scene.title, ...(scene.actions || []).map((action) => action.type)].join(' ');
    if (!hasKeyword(haystack, keywords)) continue;

    matches.push(scene.title);
    if (matches.length >= 3) break;
  }

  return matches;
}

function formatBullets(items: string[], limit: number): string[] {
  return dedupe(items)
    .slice(0, limit)
    .map((item) => `- ${sanitizeText(item)}`);
}

function formatPendingCheckSummary(
  claimVerifications: PaperClaimVerification[],
  evidenceRefs: PaperEvidenceRef[],
  language: Language,
): string[] {
  const pendingClaims = claimVerifications
    .filter((claim) => claim.status !== 'verified')
    .map((claim) =>
      localize(
        language,
        `${claim.claim}（${getClaimStatusLabel(claim.status, language)}）`,
        `${claim.claim} (${getClaimStatusLabel(claim.status, language)})`,
      ),
    );
  const claimGaps = evidenceRefs
    .filter((ref) => ref.kind === 'claim-gap')
    .map((ref) => `${ref.title}: ${ref.summary}`);

  const items = dedupe([...pendingClaims, ...claimGaps]);
  if (items.length === 0) {
    return [
      `- ${localize(
        language,
        '当前没有额外待核查项。',
        'No additional pending verification items were captured.',
      )}`,
    ];
  }

  return items.map((item) => `- ${sanitizeText(item)}`);
}

function formatClaimGapAppendix(evidenceRefs: PaperEvidenceRef[], language: Language): string[] {
  const claimGaps = evidenceRefs.filter((ref) => ref.kind === 'claim-gap');
  if (claimGaps.length === 0) {
    return [
      `- ${localize(
        language,
        '当前没有单独记录 claim-gap 项。',
        'No dedicated claim-gap items were captured.',
      )}`,
    ];
  }

  return claimGaps.map((ref) => {
    const sectionLabel = ref.sceneSection
      ? localize(
          language,
          `；关联部分：${getSectionLabel(ref.sceneSection, language)}`,
          `; linked section: ${getSectionLabel(ref.sceneSection, language)}`,
        )
      : '';
    const paperLabel = ref.paperTitle
      ? localize(
          language,
          `；来源论文：${sanitizeText(ref.paperTitle)}`,
          `; paper: ${sanitizeText(ref.paperTitle)}`,
        )
      : '';

    return `- ${sanitizeText(ref.title)}: ${sanitizeText(ref.summary)}${paperLabel}${sectionLabel}`;
  });
}

function formatEvidenceAppendix(evidenceRefs: PaperEvidenceRef[], language: Language): string[] {
  return evidenceRefs.map((ref) => {
    const paperLabel = ref.paperTitle
      ? localize(
          language,
          `；来源论文：${sanitizeText(ref.paperTitle)}`,
          `; paper: ${sanitizeText(ref.paperTitle)}`,
        )
      : '';
    const sceneLabel = ref.sceneSection
      ? localize(
          language,
          `；关联部分：${getSectionLabel(ref.sceneSection, language)}`,
          `; linked section: ${getSectionLabel(ref.sceneSection, language)}`,
        )
      : '';
    const pageLabel =
      ref.page != null ? localize(language, `；第 ${ref.page} 页`, `; page ${ref.page}`) : '';
    const urlLabel = ref.url ? `；${ref.url}` : '';

    return `- [${getEvidenceKindLabel(ref.kind, language)}] ${sanitizeText(ref.title)}: ${sanitizeText(ref.summary)}${paperLabel}${pageLabel}${sceneLabel}${urlLabel}`;
  });
}

function formatClaimVerificationAppendix(
  claimVerifications: PaperClaimVerification[],
  evidenceRefs: PaperEvidenceRef[],
  language: Language,
): string[] {
  if (claimVerifications.length === 0) {
    return [
      `- ${localize(
        language,
        '本次导出没有 claim-level citation verify 结果。',
        'No claim-level citation verification was captured for this export.',
      )}`,
    ];
  }

  const evidenceById = new Map(evidenceRefs.map((ref) => [ref.id, ref] as const));
  const groups: Array<{
    status: PaperClaimVerification['status'];
    heading: string;
    items: PaperClaimVerification[];
  }> = [
    {
      status: 'verified',
      heading: localize(language, '### 已验证断言', '### Verified Claims'),
      items: claimVerifications.filter((claim) => claim.status === 'verified'),
    },
    {
      status: 'needs_review',
      heading: localize(language, '### 待复核断言', '### Needs Review'),
      items: claimVerifications.filter((claim) => claim.status === 'needs_review'),
    },
    {
      status: 'not_found',
      heading: localize(language, '### 未定位到直接证据', '### Not Found / No Direct Support'),
      items: claimVerifications.filter((claim) => claim.status === 'not_found'),
    },
  ];

  const lines: string[] = [];

  for (const group of groups) {
    if (group.items.length === 0) continue;
    if (lines.length > 0) lines.push('');
    lines.push(group.heading);
    lines.push('');

    for (const claim of group.items) {
      const sources = collectClaimCitationSources(claim, evidenceById, language);
      lines.push(`- ${sanitizeText(claim.claim)}`);
      lines.push(
        `  ${localize(language, '说明', 'Rationale')}: ${sanitizeText(claim.rationale) || localize(language, '未提供。', 'Not provided.')}`,
      );
      if (sources.length > 0) {
        lines.push(`  ${localize(language, '来源', 'Sources')}: ${sources.join('; ')}`);
      } else {
        lines.push(
          `  ${localize(
            language,
            '来源',
            'Sources',
          )}: ${localize(language, '未记录到直接证据来源。', 'No direct citation source was captured.')}`,
        );
      }
    }
  }

  return lines;
}

function formatRepoWalkthrough(params: {
  repoTargetPath?: string;
  repoEntries: Array<{ path: string; reason: string; summary: string }>;
  repoModules: Array<{ path: string; reason: string; summary: string }>;
  language: Language;
}): string[] {
  if (
    !params.repoTargetPath &&
    params.repoEntries.length === 0 &&
    params.repoModules.length === 0
  ) {
    return [
      `- ${localize(
        params.language,
        '本次导出没有 repo read 结果。',
        'No repo-read result was captured for this export.',
      )}`,
    ];
  }

  const lines: string[] = [];
  if (params.repoTargetPath) {
    lines.push(
      `- ${localize(params.language, 'Workspace 路径', 'Workspace path')}: ${sanitizeText(params.repoTargetPath)}`,
    );
  }

  if (params.repoEntries.length > 0) {
    lines.push(`- ${localize(params.language, '入口文件', 'Entry files')}:`);
    for (const entry of params.repoEntries) {
      lines.push(
        `  - ${sanitizeText(entry.path)}: ${sanitizeText(entry.summary)} (${sanitizeText(entry.reason)})`,
      );
    }
  }

  if (params.repoModules.length > 0) {
    lines.push(`- ${localize(params.language, '关键模块', 'Key modules')}:`);
    for (const repoModule of params.repoModules) {
      lines.push(
        `  - ${sanitizeText(repoModule.path)}: ${sanitizeText(repoModule.summary)} (${sanitizeText(repoModule.reason)})`,
      );
    }
  }

  return lines;
}

function formatDerivationAppendix(
  derivationChecks: DerivationCheckArtifactItem[],
  language: Language,
): string[] {
  if (derivationChecks.length === 0) {
    return [
      `- ${localize(
        language,
        '本次导出没有 derivation check 结果。',
        'No derivation-check result was captured for this export.',
      )}`,
    ];
  }

  return derivationChecks.flatMap((item) => {
    const sourceSummary =
      item.relatedSources.length > 0
        ? item.relatedSources
            .map((source) => formatClaimSource(source, language))
            .join(language === 'zh-CN' ? '；' : '; ')
        : localize(language, '未记录到直接来源。', 'No direct source was captured.');

    return [
      `- ${sanitizeText(item.title)}`,
      item.formulaLatex
        ? `  ${localize(language, '公式', 'Formula')}: ${sanitizeText(item.formulaLatex)}`
        : '',
      `  ${localize(language, '状态', 'Status')}: ${getDerivationStatusLabel(item.status, language)}`,
      `  ${localize(language, '说明', 'Rationale')}: ${sanitizeText(item.rationale)}`,
      ...(item.symbols.length > 0
        ? [
            `  ${localize(language, '符号表', 'Symbols')}: ${item.symbols
              .map((symbol) => `${sanitizeText(symbol.name)}=${sanitizeText(symbol.meaning)}`)
              .join(language === 'zh-CN' ? '；' : '; ')}`,
          ]
        : []),
      ...(item.steps.length > 0
        ? item.steps.map(
            (step) =>
              `  ${localize(language, `步骤 ${step.index}`, `Step ${step.index}`)}: ${sanitizeText(step.what)} | ${sanitizeText(step.why)}`,
          )
        : []),
      ...(item.suspiciousJumps.length > 0
        ? [
            `  ${localize(language, '可疑跳步', 'Suspicious Jumps')}: ${item.suspiciousJumps
              .map((jump) => `${sanitizeText(jump.label)} - ${sanitizeText(jump.detail)}`)
              .join(language === 'zh-CN' ? '；' : '; ')}`,
          ]
        : []),
      `  ${localize(language, '来源', 'Sources')}: ${sourceSummary}`,
    ].filter(Boolean);
  });
}

function formatResearchJobProvenance(
  jobs: ResearchJob[] | undefined,
  knowledgeBase: ResearchKnowledgeBase | undefined,
  language: Language,
): string[] {
  const lines: string[] = [];

  if (knowledgeBase) {
    const knowledgeBaseSummary = [
      `${localize(language, '状态', 'Status')}: ${getKnowledgeBaseStatusLabel(knowledgeBase.status, language)}`,
      knowledgeBase.provider
        ? `${localize(language, '提供方', 'Provider')}: ${knowledgeBase.provider}`
        : '',
      knowledgeBase.vectorStoreId
        ? `${localize(language, 'Vector Store', 'Vector Store')}: ${knowledgeBase.vectorStoreId}`
        : '',
      `${localize(language, '文件数', 'File count')}: ${knowledgeBase.files.length}`,
    ]
      .filter(Boolean)
      .join(language === 'zh-CN' ? '；' : '; ');

    lines.push(`- ${localize(language, '知识库', 'Knowledge Base')}: ${knowledgeBaseSummary}`);
    if (knowledgeBase.files.length > 0) {
      for (const file of knowledgeBase.files.slice(0, 6)) {
        const fileSummary = [
          sanitizeText(file.paperTitle || file.filename) ||
            localize(language, '未命名文件', 'Untitled file'),
          file.paperInputId
            ? localize(
                language,
                `paper_input_id=${sanitizeText(file.paperInputId)}`,
                `paper_input_id=${sanitizeText(file.paperInputId)}`,
              )
            : '',
          file.fileId ? `file_id=${sanitizeText(file.fileId)}` : '',
          file.vectorStoreFileId
            ? `vector_store_file_id=${sanitizeText(file.vectorStoreFileId)}`
            : '',
        ]
          .filter(Boolean)
          .join(language === 'zh-CN' ? '；' : '; ');
        lines.push(`- ${localize(language, '知识库文件', 'Knowledge-base file')}: ${fileSummary}`);
      }
    }
    if (knowledgeBase.lastError) {
      lines.push(
        `- ${localize(language, '知识库错误', 'Knowledge-base error')}: ${sanitizeText(knowledgeBase.lastError)}`,
      );
    }
  }

  const orderedJobs = [...(jobs || [])].sort((a, b) => b.updatedAt - a.updatedAt);
  if (orderedJobs.length > 0) {
    for (const job of orderedJobs.slice(0, 6)) {
      const summary = [
        getWorkflowIntentLabel(job.intent, language),
        getResearchJobStatusLabel(job.status, language),
        `${job.provider}/${job.executionMode}`,
        job.selectionLabel
          ? localize(
              language,
              `范围=${sanitizeText(job.selectionLabel)}`,
              `scope=${sanitizeText(job.selectionLabel)}`,
            )
          : '',
        job.planSignature
          ? localize(
              language,
              `plan=${sanitizeText(job.planSignature)}`,
              `plan=${sanitizeText(job.planSignature)}`,
            )
          : '',
      ]
        .filter(Boolean)
        .join(language === 'zh-CN' ? '；' : '; ');
      lines.push(`- ${localize(language, '任务', 'Job')}: ${summary}`);
      lines.push(
        `- ${localize(language, '任务消息', 'Job message')}: ${sanitizeText(job.message) || localize(language, '未记录。', 'Not recorded.')}`,
      );
      if (job.resultSummary) {
        lines.push(
          `- ${localize(language, '任务摘要', 'Job summary')}: ${sanitizeText(job.resultSummary)}`,
        );
      }
      if (job.error) {
        lines.push(`- ${localize(language, '任务错误', 'Job error')}: ${sanitizeText(job.error)}`);
      }
    }
  }

  if (lines.length > 0) {
    return lines;
  }

  return [
    `- ${localize(
      language,
      '本次导出没有记录到知识库或后台研究任务元数据。',
      'No knowledge-base or background research job metadata was captured for this export.',
    )}`,
  ];
}

function collectClaimCitationSources(
  claim: PaperClaimVerification,
  evidenceById: Map<string, PaperEvidenceRef>,
  language: Language,
): string[] {
  const directSources = claim.sources.map((source) => formatClaimSource(source, language));
  const linkedEvidence = claim.evidenceRefIds
    .map((evidenceRefId) => evidenceById.get(evidenceRefId))
    .filter((ref): ref is PaperEvidenceRef => Boolean(ref))
    .map((ref) => formatEvidenceLocator(ref, language));

  return dedupe([...directSources, ...linkedEvidence]);
}

function formatClaimSource(source: ClaimVerificationSource, language: Language): string {
  const title = sanitizeText(source.title) || localize(language, '未命名来源', 'Untitled source');
  const locatorParts: string[] = [];

  if (source.paperTitle) {
    locatorParts.push(
      localize(
        language,
        `来源论文 ${sanitizeText(source.paperTitle)}`,
        `paper ${sanitizeText(source.paperTitle)}`,
      ),
    );
  }
  if (source.page != null) {
    locatorParts.push(localize(language, `第 ${source.page} 页`, `page ${source.page}`));
  }
  if (source.url) {
    locatorParts.push(source.url);
  }

  return locatorParts.length > 0 ? `${title} (${locatorParts.join(', ')})` : title;
}

function formatEvidenceLocator(ref: PaperEvidenceRef, language: Language): string {
  const title = sanitizeText(ref.title) || getEvidenceKindLabel(ref.kind, language);
  const locatorParts: string[] = [];

  if (ref.paperTitle) {
    locatorParts.push(
      localize(
        language,
        `来源论文 ${sanitizeText(ref.paperTitle)}`,
        `paper ${sanitizeText(ref.paperTitle)}`,
      ),
    );
  }
  if (ref.page != null) {
    locatorParts.push(localize(language, `第 ${ref.page} 页`, `page ${ref.page}`));
  }
  if (ref.url) {
    locatorParts.push(ref.url);
  }

  return locatorParts.length > 0 ? `${title} (${locatorParts.join(', ')})` : title;
}

function sanitizeText(text: string | undefined | null): string {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1).trim()}...`;
}

function hasKeyword(text: string, keywords: string[]): boolean {
  const normalized = sanitizeText(text).toLowerCase();
  return keywords.some((keyword) => normalized.includes(keyword.toLowerCase()));
}

function dedupe(items: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const item of items) {
    const normalized = sanitizeText(item);
    if (!normalized) continue;
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(normalized);
  }

  return result;
}

function localize(language: Language, zh: string, en: string): string {
  return language === 'zh-CN' ? zh : en;
}

function getSectionLabel(section: PaperSection, language: Language): string {
  switch (section) {
    case 'overview':
      return localize(language, '总览', 'Overview');
    case 'problem':
      return localize(language, '问题与贡献', 'Problem and Contributions');
    case 'method':
      return localize(language, '方法', 'Method');
    case 'formula_or_reasoning':
      return localize(language, '公式/推理', 'Formulas / Reasoning');
    case 'experiment':
      return localize(language, '实验', 'Experiments');
    case 'limitations':
      return localize(language, '局限', 'Limitations');
    case 'quiz':
      return localize(language, '测验', 'Quiz');
  }
}

function getEvidenceKindLabel(kind: PaperEvidenceRef['kind'], language: Language): string {
  switch (kind) {
    case 'formula':
      return localize(language, '公式', 'Formula');
    case 'figure':
      return localize(language, '图', 'Figure');
    case 'table':
      return localize(language, '表', 'Table');
    case 'search':
      return localize(language, '搜索', 'Search');
    case 'retrieval':
      return localize(language, '检索片段', 'Retrieved Snippet');
    case 'claim-gap':
      return localize(language, '待核实', 'Gap');
  }
}

function getDerivationStatusLabel(
  status: DerivationCheckArtifactItem['status'],
  language: Language,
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

function getKnowledgeBaseStatusLabel(
  status: ResearchKnowledgeBase['status'],
  language: Language,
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

function getResearchJobStatusLabel(status: ResearchJob['status'], language: Language): string {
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

function getWorkflowIntentLabel(intent: ResearchJob['intent'], language: Language): string {
  switch (intent) {
    case 'paper_bootstrap':
      return localize(language, '论文 Bootstrap', 'Paper Bootstrap');
    case 'deepen_selection':
      return localize(language, '范围深化', 'Scope Deepen');
    case 'repo_scan':
      return localize(language, '仓库扫描', 'Repo Scan');
  }
}

function getClaimStatusLabel(status: PaperClaimVerification['status'], language: Language): string {
  switch (status) {
    case 'verified':
      return localize(language, '已验证', 'Verified');
    case 'needs_review':
      return localize(language, '待复核', 'Needs Review');
    case 'not_found':
      return localize(language, '未定位到直接证据', 'Not Found');
  }
}
