import type {
  ComparePaperContext,
  ComparePaperEntry,
  ComparePaperMatrixRow,
  EvidenceDiscipline,
  PaperContext,
  PaperEvidenceRef,
  PaperInputReference,
  PaperSection,
  SceneOutline,
  SinglePaperContext,
} from '../types/generation.ts';
import type { ParsedPdfContent } from '../types/pdf.ts';
import { buildPaperSourceSnapshot } from './citation-verify.ts';
import { buildSceneEvidenceSummary } from './evidence-discipline.ts';

type Language = 'zh-CN' | 'en-US';

interface SearchSourceSummary {
  title: string;
  url: string;
  content?: string;
}

interface PaperOutlineSpec {
  key: PaperSection;
  title: string;
  description: string;
  teachingObjective: string;
  type: SceneOutline['type'];
  estimatedDuration: number;
  keyPoints: string[];
  sceneContextBrief: string;
  keywords: string[];
}

const MAX_SUMMARY_SENTENCES = 3;
const MAX_CONTRIBUTIONS = 4;
const MAX_METHOD_STEPS = 4;
const MAX_FORMULAS = 4;
const MAX_TABLES_AND_FIGURES = 4;
const MAX_EXPERIMENT_POINTS = 4;
const MAX_LIMITATIONS = 4;

export function buildPaperContextFromParsedPdf(
  parsed: ParsedPdfContent,
  language: Language,
): SinglePaperContext {
  const normalizedText = normalizeText(parsed.text || '');
  const sentences = splitSentences(normalizedText);

  const paperSummary =
    extractAbstractSummary(normalizedText) ||
    joinSentences(sentences.slice(0, MAX_SUMMARY_SENTENCES)) ||
    localize(
      language,
      '根据现有材料生成论文导读，优先说明研究问题、方法主线和实验结论。',
      'Generate the paper walkthrough from the available material, focusing on the problem, method, and evaluation.',
    );

  const contributions = fillFallbackList(
    extractContributionPoints(normalizedText, language),
    [
      localize(language, '澄清论文试图解决的核心问题。', 'Clarify the central problem the paper tries to solve.'),
      localize(language, '概括作者声称的主要贡献。', 'Summarize the paper\'s claimed contributions.'),
    ],
    MAX_CONTRIBUTIONS,
  );

  const methodFlow = fillFallbackList(
    extractMethodFlow(parsed, normalizedText, language),
    [
      localize(language, '按顺序解释方法的主要组成部分。', 'Explain the main method components in order.'),
      localize(language, '说明输入、关键机制与输出之间的关系。', 'Describe how inputs, core mechanisms, and outputs connect.'),
    ],
    MAX_METHOD_STEPS,
  );

  const keyFormulas = extractKeyFormulas(parsed, language).slice(0, MAX_FORMULAS);

  const tablesAndFigures = extractTablesAndFigures(parsed, language).slice(0, MAX_TABLES_AND_FIGURES);

  const experimentSetup = fillFallbackList(
    extractExperimentSetup(normalizedText, tablesAndFigures, language),
    [
      localize(language, '整理实验设置、数据来源与对比基线。', 'Organize the evaluation setup, datasets, and baselines.'),
      localize(language, '指出论文声称最重要的结果。', 'Highlight the results the paper treats as most important.'),
    ],
    MAX_EXPERIMENT_POINTS,
  );

  const limitations = fillFallbackList(
    extractLimitations(normalizedText, language),
    [
      localize(language, '标记材料里尚未充分解释或验证的部分。', 'Flag the parts of the paper that remain under-explained or under-validated.'),
      localize(language, '记录最值得后续追问的边界条件。', 'Record the boundary conditions that deserve follow-up questions.'),
    ],
    MAX_LIMITATIONS,
  );

  const discussionPrompts = buildDiscussionPrompts(
    paperSummary,
    contributions,
    limitations,
    language,
  );
  const readingChecklist = buildReadingChecklist(contributions, methodFlow, limitations, language);
  const evidenceRefs = buildPaperEvidenceRefs(
    {
      paperSummary,
      contributions,
      methodFlow,
      keyFormulas,
      tablesAndFigures,
      experimentSetup,
      limitations,
    },
    language,
  );

  return {
    kind: 'single',
    paperSummary,
    contributions,
    methodFlow,
    keyFormulas,
    tablesAndFigures,
    experimentSetup,
    limitations,
    discussionPrompts,
    readingChecklist,
    evidenceRefs,
    claimVerifications: [],
    sourceSnapshot: buildPaperSourceSnapshot(parsed, language),
  };
}

export function buildFallbackPaperContext(
  requirement: string,
  language: Language,
): SinglePaperContext {
  const cleanRequirement = cleanInline(requirement);
  const summary =
    cleanRequirement ||
    localize(
      language,
      '根据现有要求生成论文导读，重点说明问题、方法、实验和局限。',
      'Generate a paper walkthrough from the current requirement, focusing on the problem, method, experiments, and limitations.',
    );

  return {
    kind: 'single',
    paperSummary: summary,
    contributions: [
      localize(language, '概括作者试图解决的核心问题。', 'Summarize the core research problem.'),
      localize(language, '整理论文最重要的贡献点。', 'Organize the paper\'s most important contributions.'),
    ],
    methodFlow: [
      localize(language, '按顺序解释方法的主要模块。', 'Explain the main method modules in order.'),
      localize(language, '指出输入、机制与输出的关系。', 'Show how inputs, mechanisms, and outputs connect.'),
    ],
    keyFormulas: [],
    tablesAndFigures: [],
    experimentSetup: [
      localize(language, '整理实验设置、数据集和对比基线。', 'Summarize the evaluation setup, datasets, and baselines.'),
    ],
    limitations: [
      localize(language, '记录局限、风险和开放问题。', 'Record limitations, risks, and open questions.'),
    ],
    discussionPrompts: buildDiscussionPrompts(
      summary,
      [
        localize(language, '概括作者试图解决的核心问题。', 'Summarize the core research problem.'),
      ],
      [
        localize(language, '记录局限、风险和开放问题。', 'Record limitations, risks, and open questions.'),
      ],
      language,
    ),
    readingChecklist: buildReadingChecklist(
      [
        localize(language, '概括作者试图解决的核心问题。', 'Summarize the core research problem.'),
      ],
      [
        localize(language, '按顺序解释方法的主要模块。', 'Explain the main method modules in order.'),
      ],
      [
        localize(language, '记录局限、风险和开放问题。', 'Record limitations, risks, and open questions.'),
      ],
      language,
    ),
    evidenceRefs: buildPaperEvidenceRefs(
      {
        paperSummary: summary,
        contributions: [
          localize(language, '概括作者试图解决的核心问题。', 'Summarize the core research problem.'),
          localize(language, '整理论文最重要的贡献点。', 'Organize the paper\'s most important contributions.'),
        ],
        methodFlow: [
          localize(language, '按顺序解释方法的主要模块。', 'Explain the main method modules in order.'),
          localize(language, '指出输入、机制与输出的关系。', 'Show how inputs, mechanisms, and outputs connect.'),
        ],
        keyFormulas: [],
        tablesAndFigures: [],
        experimentSetup: [
          localize(language, '整理实验设置、数据集和对比基线。', 'Summarize the evaluation setup, datasets, and baselines.'),
        ],
        limitations: [
          localize(language, '记录局限、风险和开放问题。', 'Record limitations, risks, and open questions.'),
        ],
      },
      language,
    ),
    claimVerifications: [],
    sourceSnapshot: undefined,
  };
}

export function isComparePaperContext(
  paperContext: PaperContext | undefined,
): paperContext is ComparePaperContext {
  return paperContext?.kind === 'compare';
}

export function isSinglePaperContext(
  paperContext: PaperContext | undefined,
): paperContext is SinglePaperContext {
  return Boolean(paperContext && paperContext.kind !== 'compare');
}

export function buildComparePaperContext(
  papers: Array<{
    input: PaperInputReference;
    context: SinglePaperContext;
  }>,
  requirement: string,
  language: Language,
): ComparePaperContext {
  const normalizedPapers = papers
    .filter((paper) => cleanInline(paper.input.title) && paper.context)
    .slice(0, 3)
    .map(({ input, context }) => {
      const paperTitle = cleanInline(input.title);
      const prefixedEvidenceRefs = context.evidenceRefs.map((ref) => ({
        ...ref,
        id: `${input.id}__${ref.id}`,
        paperInputId: input.id,
        paperTitle,
      }));

      return {
        id: input.id,
        title: paperTitle,
        summary: context.paperSummary,
        contributions: context.contributions,
        methodFlow: context.methodFlow,
        keyFormulas: context.keyFormulas.map((formula) => ({
          ...formula,
          description: `${paperTitle}: ${formula.description}`,
        })),
        tablesAndFigures: context.tablesAndFigures.map((item) => ({
          ...item,
          label: item.label ? `${paperTitle} - ${item.label}` : paperTitle,
          summary: `${paperTitle}: ${item.summary}`,
        })),
        experimentSetup: context.experimentSetup,
        limitations: context.limitations,
        evidenceRefs: prefixedEvidenceRefs,
        sourceSnapshot: context.sourceSnapshot,
      } satisfies ComparePaperEntry;
    });

  const sharedQuestion =
    cleanInline(requirement) ||
    buildSharedQuestion(normalizedPapers, language);
  const comparisonMatrix = buildComparisonMatrix(normalizedPapers, sharedQuestion, language);
  const paperSummary = ensureTerminalPunctuation(sharedQuestion, language);
  const contributions = normalizedPapers.map((paper) =>
    ensureTerminalPunctuation(`${paper.title}: ${paper.summary}`, language),
  );
  const methodFlow = comparisonMatrix
    .filter((row) => row.dimension === 'method' || row.dimension === 'assumption')
    .map((row) => ensureTerminalPunctuation(`${row.label}: ${row.summary}`, language));
  const keyFormulas = normalizedPapers.flatMap((paper) => paper.keyFormulas).slice(0, MAX_FORMULAS);
  const tablesAndFigures = normalizedPapers
    .flatMap((paper) => paper.tablesAndFigures)
    .slice(0, MAX_TABLES_AND_FIGURES);
  const experimentSetup = comparisonMatrix
    .filter((row) => row.dimension === 'evidence' || row.dimension === 'fit')
    .map((row) => ensureTerminalPunctuation(`${row.label}: ${row.summary}`, language));
  const limitations = comparisonMatrix
    .filter((row) => row.dimension === 'limitations')
    .map((row) => ensureTerminalPunctuation(row.summary, language));
  const discussionPrompts = buildCompareDiscussionPrompts(
    sharedQuestion,
    normalizedPapers,
    comparisonMatrix,
    language,
  );
  const readingChecklist = buildCompareReadingChecklist(normalizedPapers, comparisonMatrix, language);
  const evidenceRefs = normalizeEvidenceRefs(
    [
      ...buildCompareMatrixEvidenceRefs(comparisonMatrix, language),
      ...normalizedPapers.flatMap((paper) => paper.evidenceRefs),
    ],
    language,
  );

  return {
    kind: 'compare',
    papers: normalizedPapers,
    sharedQuestion: ensureTerminalPunctuation(sharedQuestion, language),
    comparisonMatrix,
    paperSummary,
    contributions,
    methodFlow,
    keyFormulas,
    tablesAndFigures,
    experimentSetup,
    limitations,
    discussionPrompts,
    readingChecklist,
    evidenceRefs,
    claimVerifications: [],
  };
}

export function enrichPaperContextWithSearchSources(
  paperContext: PaperContext | undefined,
  sources: SearchSourceSummary[],
  language: Language,
): PaperContext | undefined {
  if (!paperContext || sources.length === 0) {
    return paperContext;
  }

  const existingSearchUrls = new Set(
    paperContext.evidenceRefs
      .filter((ref) => ref.kind === 'search' && ref.url)
      .map((ref) => ref.url as string),
  );
  const sectionPlan: PaperSection[] = ['overview', 'problem', 'limitations'];
  const searchEvidenceRefs = sources
    .filter((source) => source.url && !existingSearchUrls.has(source.url))
    .slice(0, 3)
    .map((source, index) => ({
      id: `search_${index + 1}`,
      kind: 'search' as const,
      title: source.title || localize(language, `背景来源 ${index + 1}`, `Background source ${index + 1}`),
      summary: ensureTerminalPunctuation(
        cleanInline(source.content) ||
          localize(
            language,
            '可作为论文背景、时间线或外部对照的补充来源。',
            'Supplementary source for paper background, timeline, or external comparison.',
          ),
        language,
      ),
      url: source.url,
      sceneSection: sectionPlan[index] || 'overview',
    }));

  const extraDiscussionPrompts = searchEvidenceRefs.map((ref) =>
    localize(
      language,
      `结合外部来源“${ref.title}”，判断论文的背景设定或结论还需要补查什么。`,
      `Use the external source "${ref.title}" to identify what background assumptions or claims still need verification.`,
    ),
  );

  return isComparePaperContext(paperContext)
    ? {
        ...paperContext,
        evidenceRefs: normalizeEvidenceRefs(
          [...paperContext.evidenceRefs, ...searchEvidenceRefs],
          language,
        ),
        discussionPrompts: normalizeStringList(
          [...paperContext.discussionPrompts, ...extraDiscussionPrompts],
          6,
        ).map((item) => ensureTerminalPunctuation(item, language)),
      }
    : {
        ...paperContext,
        evidenceRefs: normalizeEvidenceRefs(
          [...paperContext.evidenceRefs, ...searchEvidenceRefs],
          language,
        ),
        discussionPrompts: normalizeStringList(
          [...paperContext.discussionPrompts, ...extraDiscussionPrompts],
          5,
        ).map((item) => ensureTerminalPunctuation(item, language)),
      };
}

export function formatPaperContextForPrompt(
  paperContext: PaperContext | undefined,
  requirement: string,
  language: Language,
): string {
  const context = paperContext || buildFallbackPaperContext(requirement, language);
  if (isComparePaperContext(context)) {
    return formatComparePaperContextForPrompt(context, language);
  }

  const formulaAvailability =
    context.keyFormulas.length > 0 || context.tablesAndFigures.length > 0
      ? localize(language, '已抽取到公式或图表线索，可用于专门场景。', 'Structured formulas or figures are available for a dedicated scene.')
      : localize(
          language,
          '未抽取到可靠公式或图表；相关场景必须改写为“关键概念与推理链”，并明确说明材料缺口。',
          'No reliable formulas or figures were extracted; the corresponding scene must become "Key concepts and reasoning chain" and explicitly mention that gap.',
        );

  return [
    '## Paper Mode Contract',
    '',
    localize(
      language,
      '当前是论文模式。请严格输出固定导读结构，并保持下列顺序：',
      'The current mode is paper mode. Return a fixed paper walkthrough in this exact order:',
    ),
    localize(language, '1. 论文总览', '1. Paper overview'),
    localize(language, '2. 问题定义与贡献', '2. Problem and contributions'),
    localize(language, '3. 方法主线', '3. Method walkthrough'),
    context.keyFormulas.length > 0 || context.tablesAndFigures.length > 0
      ? localize(language, '4. 关键公式与符号', '4. Key formulas and notation')
      : localize(language, '4. 关键概念与推理链', '4. Key concepts and reasoning chain'),
    localize(language, '5. 实验设置与结果', '5. Experiments and results'),
    localize(language, '6. 局限、风险与待追问问题', '6. Limitations, risks, and open questions'),
    shouldIncludePaperQuiz(requirement)
      ? localize(language, '7. 知识检查（可选 quiz）', '7. Knowledge check (optional quiz)')
      : localize(language, '7. 不要额外插入 quiz，除非用户明确要求。', '7. Do not add a quiz unless the user explicitly asks for one.'),
    '',
    formulaAvailability,
    '',
    '## Structured Paper Context',
    '',
    formatSection(language, 'Paper Summary', '论文摘要', [context.paperSummary]),
    formatSection(language, 'Contributions', '贡献列表', context.contributions),
    formatSection(language, 'Method Flow', '方法主线', context.methodFlow),
    formatFormulaSection(context, language),
    formatTablesAndFiguresSection(context, language),
    formatSection(language, 'Experiment Setup', '实验设置', context.experimentSetup),
    formatSection(language, 'Limitations', '局限与开放问题', context.limitations),
    formatSection(language, 'Discussion Prompts', '讨论问题', context.discussionPrompts),
    formatSection(language, 'Reading Checklist', '阅读检查清单', context.readingChecklist),
  ]
    .filter(Boolean)
    .join('\n');
}

export function normalizePaperModeOutlines(
  rawOutlines: SceneOutline[] | undefined,
  paperContext: PaperContext | undefined,
  requirement: string,
  language: Language,
  evidenceDiscipline: EvidenceDiscipline = 'guard',
): SceneOutline[] {
  const context = paperContext || buildFallbackPaperContext(requirement, language);
  if (isComparePaperContext(context)) {
    return normalizeCompareModeOutlines(
      rawOutlines,
      context,
      requirement,
      language,
      evidenceDiscipline,
    );
  }
  const includeQuiz =
    shouldIncludePaperQuiz(requirement) || (rawOutlines || []).some((outline) => outline.type === 'quiz');
  const specs = buildPaperOutlineSpecs(context, language, includeQuiz);
  const pool = [...(rawOutlines || [])];

  return specs.map((spec, index) => {
    const matched = takeBestOutlineMatch(pool, spec);
    if (matched) {
      pool.splice(pool.indexOf(matched), 1);
    }

    const evidenceRefs = getEvidenceRefsForSection(context.evidenceRefs, spec.key).slice(0, 3);
    const evidenceSummary = buildSceneEvidenceSummary({
      language,
      paperContext: context,
      paperSection: spec.key,
      evidenceRefs,
      evidenceDiscipline,
    });

    return {
      id: matched?.id || `scene_${index + 1}`,
      type: spec.type,
      title: spec.title,
      description: cleanInline(matched?.description) || spec.description,
      keyPoints: mergeKeyPoints(matched?.keyPoints, spec.keyPoints),
      sceneContextBrief: cleanInline(matched?.sceneContextBrief) || spec.sceneContextBrief,
      teachingObjective: cleanInline(matched?.teachingObjective) || spec.teachingObjective,
      estimatedDuration: matched?.estimatedDuration || spec.estimatedDuration,
      order: index + 1,
      language,
      paperSection: spec.key,
      evidenceRefs,
      evidenceSummary,
      suggestedImageIds: matched?.suggestedImageIds,
      mediaGenerations: matched?.mediaGenerations,
      quizConfig:
        spec.type === 'quiz'
          ? matched?.quizConfig || {
              questionCount: 2,
              difficulty: 'medium',
              questionTypes: ['single', 'multiple'],
            }
          : undefined,
    };
  });
}

export function shouldIncludePaperQuiz(requirement: string): boolean {
  const normalized = requirement.toLowerCase();
  if (/\b(quiz|knowledge check|assessment|questions?)\b/.test(normalized)) {
    return true;
  }
  if (/[测验题问答互动练习]/u.test(requirement)) {
    return true;
  }

  const durationMatch = requirement.match(/(\d+)\s*(分钟|分|min(?:ute)?s?)/i);
  if (!durationMatch) return false;

  const minutes = Number(durationMatch[1]);
  return Number.isFinite(minutes) && minutes > 12;
}

function formatComparePaperContextForPrompt(
  context: ComparePaperContext,
  language: Language,
): string {
  return [
    '## Paper Compare Contract',
    '',
    localize(
      language,
      '当前是多论文比较课堂。请把多篇论文组织成同一节 compare 课堂，而不是逐篇单独重讲。',
      'The current task is a multi-paper comparison lesson. Organize the papers into a single compare classroom rather than re-teaching each paper independently.',
    ),
    localize(
      language,
      '固定顺序如下：1. 共同问题与阅读地图 2. 论文定位与关键假设 3. 方法比较矩阵 4. 关键机制/公式分歧 5. 实验与证据比较 6. 取舍/局限/开放问题',
      'Use this exact sequence: 1. Shared question and reading map 2. Paper positioning and key assumptions 3. Method comparison matrix 4. Key mechanism/formula differences 5. Experiment and evidence comparison 6. Tradeoffs, limitations, and open questions',
    ),
    shouldIncludePaperQuiz(context.sharedQuestion)
      ? localize(language, '7. 可选 compare quiz', '7. Optional compare quiz')
      : localize(language, '7. 除非用户明确要求，否则不要额外插入 quiz。', '7. Do not add a quiz unless explicitly requested.'),
    '',
    formatSection(
      language,
      'Paper List',
      '论文列表',
      context.papers.map((paper) => `${paper.title}: ${paper.summary}`),
    ),
    formatSection(language, 'Shared Question', '共同问题', [context.sharedQuestion]),
    formatSection(
      language,
      'Comparison Matrix',
      '比较矩阵',
      context.comparisonMatrix.map((row) =>
        `${row.label}: ${row.entries
          .map((entry) => `${entry.paperTitle}=${entry.value}`)
          .join(language === 'zh-CN' ? '；' : '; ')}`,
      ),
    ),
    formatSection(language, 'Discussion Prompts', '讨论问题', context.discussionPrompts),
    formatSection(language, 'Reading Checklist', '阅读检查清单', context.readingChecklist),
  ]
    .filter(Boolean)
    .join('\n');
}

function normalizeCompareModeOutlines(
  rawOutlines: SceneOutline[] | undefined,
  paperContext: ComparePaperContext,
  requirement: string,
  language: Language,
  evidenceDiscipline: EvidenceDiscipline,
): SceneOutline[] {
  const includeQuiz =
    shouldIncludePaperQuiz(requirement) || (rawOutlines || []).some((outline) => outline.type === 'quiz');
  const specs = buildCompareOutlineSpecs(paperContext, language, includeQuiz);
  const pool = [...(rawOutlines || [])];

  return specs.map((spec, index) => {
    const matched = takeBestOutlineMatch(pool, spec);
    if (matched) {
      pool.splice(pool.indexOf(matched), 1);
    }

    const evidenceRefs = getEvidenceRefsForSection(paperContext.evidenceRefs, spec.key).slice(0, 6);
    const evidenceSummary = buildSceneEvidenceSummary({
      language,
      paperContext,
      paperSection: spec.key,
      evidenceRefs,
      evidenceDiscipline,
    });

    return {
      id: matched?.id || `scene_${index + 1}`,
      type: spec.type,
      title: spec.title,
      description: cleanInline(matched?.description) || spec.description,
      keyPoints: mergeKeyPoints(matched?.keyPoints, spec.keyPoints),
      sceneContextBrief: cleanInline(matched?.sceneContextBrief) || spec.sceneContextBrief,
      teachingObjective: cleanInline(matched?.teachingObjective) || spec.teachingObjective,
      estimatedDuration: matched?.estimatedDuration || spec.estimatedDuration,
      order: index + 1,
      language,
      paperSection: spec.key,
      evidenceRefs,
      evidenceSummary,
      suggestedImageIds: matched?.suggestedImageIds,
      mediaGenerations: matched?.mediaGenerations,
      quizConfig:
        spec.type === 'quiz'
          ? matched?.quizConfig || {
              questionCount: 3,
              difficulty: 'medium',
              questionTypes: ['single', 'multiple'],
            }
          : undefined,
    };
  });
}

function buildCompareOutlineSpecs(
  context: ComparePaperContext,
  language: Language,
  includeQuiz: boolean,
): PaperOutlineSpec[] {
  const byDimension = new Map(context.comparisonMatrix.map((row) => [row.dimension, row] as const));
  const sharedQuestion = ensureTerminalPunctuation(context.sharedQuestion, language);
  const paperList = context.papers.map((paper) => paper.title).join(language === 'zh-CN' ? '、' : ', ');

  const specs: PaperOutlineSpec[] = [
    {
      key: 'overview',
      type: 'slide',
      title: localize(language, '共同问题与阅读地图', 'Shared Question and Reading Map'),
      description: localize(
        language,
        '先建立共同问题、比较边界和阅读路线，说明这几篇论文为什么要放在一起讲。',
        'Establish the shared question, comparison boundary, and reading route before diving into individual differences.',
      ),
      teachingObjective: localize(
        language,
        '让学生先知道多篇论文在回答同一个什么问题。',
        'Help learners see the common question these papers are all trying to answer.',
      ),
      estimatedDuration: 150,
      sceneContextBrief: ensureTerminalPunctuation(
        localize(
          language,
          `这节 compare 课堂围绕“${sharedQuestion}”展开，涉及论文：${paperList}。先交代共同问题、阅读顺序和为什么要比较这些论文。`,
          `This compare lesson is centered on "${sharedQuestion}" across ${paperList}. Start by stating the shared question, reading order, and why these papers should be compared together.`,
        ),
        language,
      ),
      keyPoints: mergeKeyPoints(
        [sharedQuestion],
        context.papers.map((paper) => `${paper.title}: ${paper.summary}`),
      ),
      keywords: ['shared', 'compare', 'overview', 'map', '共同', '比较', '总览', '阅读地图'],
    },
    {
      key: 'problem',
      type: 'slide',
      title: localize(language, '论文定位与关键假设', 'Paper Positioning and Key Assumptions'),
      description: localize(
        language,
        '比较各篇论文的问题设定、切入角度和关键假设，不要只列作者结论。',
        'Compare the problem framing, positioning, and key assumptions instead of listing conclusions paper by paper.',
      ),
      teachingObjective: localize(
        language,
        '让学生知道每篇论文为什么站在当前位置，以及它依赖了什么前提。',
        'Show why each paper takes its particular position and what assumptions it relies on.',
      ),
      estimatedDuration: 180,
      sceneContextBrief: ensureTerminalPunctuation(
        localize(
          language,
          '这一页必须横向比较论文定位和关键假设，讲清不同论文各自抓住了哪一层问题。',
          'This page must compare paper positioning and assumptions side by side, showing which layer of the problem each paper addresses.',
        ),
        language,
      ),
      keyPoints: buildCompareSceneKeyPoints(context, ['problem', 'assumption'], language),
      keywords: ['position', 'assumption', 'motivation', 'problem', '定位', '假设', '问题', '动机'],
    },
    {
      key: 'method',
      type: 'slide',
      title: localize(language, '方法比较矩阵', 'Method Comparison Matrix'),
      description: localize(
        language,
        '用统一维度比较方法结构、核心机制和实现取舍。',
        'Use a shared frame to compare method structure, core mechanisms, and implementation tradeoffs.',
      ),
      teachingObjective: localize(
        language,
        '让学生能说清各方法到底不同在哪里。',
        'Enable learners to explain where the methods truly diverge.',
      ),
      estimatedDuration: 210,
      sceneContextBrief: ensureTerminalPunctuation(
        localize(
          language,
          '这一页应该显式呈现方法比较矩阵，统一按输入、机制、复杂度或设计取舍比较，而不是分论文堆叠介绍。',
          'This page should present an explicit comparison matrix and compare the papers using shared dimensions such as inputs, mechanisms, complexity, or design tradeoffs instead of stacked mini-summaries.',
        ),
        language,
      ),
      keyPoints: buildCompareSceneKeyPoints(context, ['method'], language),
      keywords: ['method', 'matrix', 'comparison', 'mechanism', '方法', '矩阵', '比较', '机制'],
    },
    {
      key: 'formula_or_reasoning',
      type: 'slide',
      title: localize(language, '关键机制 / 公式分歧', 'Key Mechanism / Formula Differences'),
      description: localize(
        language,
        '比较关键机制、公式直觉和它们真正引入的能力差异。',
        'Compare the key mechanisms, formulas, and the capabilities they actually change.',
      ),
      teachingObjective: localize(
        language,
        '让学生知道公式或机制差异对应了什么能力差别。',
        'Connect mechanism or formula differences to concrete capability differences.',
      ),
      estimatedDuration: 180,
      sceneContextBrief: ensureTerminalPunctuation(
        localize(
          language,
          '这一页聚焦机制或公式层面的真正分歧，避免把不同论文的符号孤立讲解。',
          'This page should focus on the genuine mechanism or formula-level differences rather than explaining each paper in isolation.',
        ),
        language,
      ),
      keyPoints: buildCompareSceneKeyPoints(context, ['method', 'fit'], language).concat(
        byDimension.get('method') ? [] : context.keyFormulas.map((formula) => formula.description),
      ),
      keywords: ['formula', 'reasoning', 'mechanism', 'difference', '公式', '推理', '机制', '分歧'],
    },
    {
      key: 'experiment',
      type: 'slide',
      title: localize(language, '实验与证据比较', 'Experiment and Evidence Comparison'),
      description: localize(
        language,
        '比较实验设置、支持证据和结论强度，不要把“作者解释”误写成“实验事实”。',
        'Compare the evaluation setup, supporting evidence, and strength of conclusions without collapsing them into the authors’ interpretation.',
      ),
      teachingObjective: localize(
        language,
        '让学生看清证据链而不是只记住谁赢了。',
        'Help learners follow the evidence chain rather than only remembering who won.',
      ),
      estimatedDuration: 210,
      sceneContextBrief: ensureTerminalPunctuation(
        localize(
          language,
          '这一页必须横向比较证据、基线和结果强度，明确哪些结论有直接证据，哪些仍需复核。',
          'This page must compare evidence, baselines, and result strength side by side, making clear which conclusions have direct support and which still need review.',
        ),
        language,
      ),
      keyPoints: buildCompareSceneKeyPoints(context, ['evidence', 'fit'], language),
      keywords: ['experiment', 'evidence', 'result', 'benchmark', '实验', '证据', '结果', '基准'],
    },
    {
      key: 'limitations',
      type: 'slide',
      title: localize(language, '取舍 / 局限 / 开放问题', 'Tradeoffs / Limitations / Open Questions'),
      description: localize(
        language,
        '把适用场景、局限和下一轮追问放在同一个比较视角里讲。',
        'Bring applicability, limitations, and next-step questions into one tradeoff-oriented comparison.',
      ),
      teachingObjective: localize(
        language,
        '让学生知道不同论文更适合什么场景，以及还缺什么证据。',
        'Clarify which settings each paper fits best and what evidence is still missing.',
      ),
      estimatedDuration: 180,
      sceneContextBrief: ensureTerminalPunctuation(
        localize(
          language,
          '这一页要收束取舍、边界条件和开放问题，帮助学生形成下一轮 reading group 的追问清单。',
          'This page should consolidate tradeoffs, boundary conditions, and open questions for the next reading-group discussion.',
        ),
        language,
      ),
      keyPoints: buildCompareSceneKeyPoints(context, ['limitations', 'fit'], language),
      keywords: ['tradeoff', 'limitation', 'open question', 'fit', '取舍', '局限', '开放问题', '适用场景'],
    },
  ];

  if (includeQuiz) {
    specs.push({
      key: 'quiz',
      type: 'quiz',
      title: localize(language, '比较知识检查', 'Compare Knowledge Check'),
      description: localize(
        language,
        '用简短问题检查学生是否分得清研究问题、方法差异、证据和取舍。',
        'Use a short quiz to check whether the learner can separate the shared question, method differences, evidence, and tradeoffs.',
      ),
      teachingObjective: localize(
        language,
        '确认学生能在统一框架下比较多篇论文。',
        'Confirm that learners can compare the papers within one shared frame.',
      ),
      estimatedDuration: 120,
      sceneContextBrief: ensureTerminalPunctuation(
        localize(
          language,
          'quiz 应优先检查：共同问题、方法差异、证据来源和适用场景。',
          'The quiz should prioritize the shared question, method differences, evidence sources, and suitable settings.',
        ),
        language,
      ),
      keyPoints: [
        localize(language, '检查共同问题是否理解准确。', 'Check whether the shared question is understood correctly.'),
        localize(language, '检查方法差异是否能按统一维度复述。', 'Check whether method differences can be restated using shared dimensions.'),
        localize(language, '检查证据、局限和适用场景是否分得清。', 'Check whether evidence, limitations, and suitable settings are clearly distinguished.'),
      ],
      keywords: ['compare', 'quiz', 'knowledge check', '比较', '测验', '知识检查'],
    });
  }

  return specs;
}

function buildPaperOutlineSpecs(
  context: PaperContext,
  language: Language,
  includeQuiz: boolean,
): PaperOutlineSpec[] {
  const hasStructuredFormulaScene =
    context.keyFormulas.length > 0 || context.tablesAndFigures.length > 0;

  const specs: PaperOutlineSpec[] = [
    {
      key: 'overview',
      type: 'slide',
      title: localize(language, '论文总览', 'Paper Overview'),
      description: localize(
        language,
        '建立整篇论文的阅读地图，先讲清研究问题、结论和阅读顺序。',
        'Establish the paper map first so learners understand the problem, takeaways, and reading order.',
      ),
      teachingObjective: localize(
        language,
        '让学生先建立对论文整体结构的把握。',
        'Give learners a reliable high-level map of the paper.',
      ),
      estimatedDuration: 120,
      sceneContextBrief: ensureTerminalPunctuation(
        localize(
          language,
          `先建立论文总览，再按总览、问题、方法、证据和局限展开。重点问题：${context.paperSummary}`,
          `Build the paper map first, then move through the problem, method, evidence, and limitations. Core framing: ${context.paperSummary}`,
        ),
        language,
      ),
      keyPoints: mergeKeyPoints(
        context.paperSummary ? [context.paperSummary] : [],
        [
          localize(language, '说明论文试图解决什么问题。', 'State the problem the paper tries to solve.'),
          localize(language, '概括最重要的结论。', 'Summarize the most important conclusion.'),
        ],
      ),
      keywords: ['overview', 'summary', 'introduction', 'abstract', '总览', '导读', '摘要', '背景'],
    },
    {
      key: 'problem',
      type: 'slide',
      title: localize(language, '问题定义与贡献', 'Problem and Contributions'),
      description: localize(
        language,
        '拆开问题设定、动机和作者声称的贡献点。',
        'Break down the problem setting, motivation, and the paper\'s claimed contributions.',
      ),
      teachingObjective: localize(
        language,
        '让学生知道论文为什么值得读、贡献具体在哪里。',
        'Show why the paper matters and what its contributions actually are.',
      ),
      estimatedDuration: 150,
      sceneContextBrief: ensureTerminalPunctuation(
        localize(
          language,
          `这一页要把问题设定、动机和主要贡献讲清楚。优先围绕这些要点：${context.contributions.join('；')}`,
          `This page should clarify the problem setting, motivation, and claimed contributions. Prioritize these points: ${context.contributions.join('; ')}`,
        ),
        language,
      ),
      keyPoints: context.contributions,
      keywords: ['problem', 'motivation', 'contribution', '贡献', '问题', '动机'],
    },
    {
      key: 'method',
      type: 'slide',
      title: localize(language, '方法主线', 'Method Walkthrough'),
      description: localize(
        language,
        '顺着方法链路解释核心模块和信息流。',
        'Explain the core modules and information flow of the method in order.',
      ),
      teachingObjective: localize(
        language,
        '帮助学生把方法从名词解释变成结构化理解。',
        'Turn the method from a list of terms into a structured understanding.',
      ),
      estimatedDuration: 180,
      sceneContextBrief: ensureTerminalPunctuation(
        localize(
          language,
          `顺着方法链路讲清模块之间如何衔接，避免把方法讲成散点。主线：${context.methodFlow.join('；')}`,
          `Explain how the method components connect in sequence rather than as isolated bullets. Main flow: ${context.methodFlow.join('; ')}`,
        ),
        language,
      ),
      keyPoints: context.methodFlow,
      keywords: ['method', 'approach', 'model', 'framework', 'algorithm', '方法', '模型', '框架'],
    },
    {
      key: 'formula_or_reasoning',
      type: 'slide',
      title: hasStructuredFormulaScene
        ? localize(language, '关键公式与符号', 'Key Formulas and Notation')
        : localize(language, '关键概念与推理链', 'Key Concepts and Reasoning Chain'),
      description: hasStructuredFormulaScene
        ? localize(
            language,
            '挑出最值得解释的公式、符号和图表线索。',
            'Highlight the formulas, notation, and figure/table cues that matter most.',
          )
        : localize(
            language,
            '当前材料没有抽取到可靠公式或表格，转而讲清核心概念和推理主线。',
            'No reliable formulas or tables were extracted, so this scene should explain the core concepts and reasoning chain instead.',
          ),
      teachingObjective: hasStructuredFormulaScene
        ? localize(language, '让学生知道公式各自代表什么。', 'Help learners understand what the main formulas and symbols represent.')
        : localize(language, '在缺少结构化符号时仍讲清推理主线。', 'Keep the reasoning clear even when structured math content is missing.'),
      estimatedDuration: 150,
      sceneContextBrief: ensureTerminalPunctuation(
        hasStructuredFormulaScene
          ? localize(
              language,
              '这一页要解释最值得讲的公式、符号或关键机制，并指出它们支撑了哪一部分方法。',
              'This page should explain the most important formulas, notation, or mechanisms and connect them back to the method.',
            )
          : localize(
              language,
              '这一页没有可靠结构化公式时，应改讲关键概念、约束和推理链，并明确材料缺口。',
              'When no reliable structured formulas are available, explain the core concepts, constraints, and reasoning chain explicitly.',
            ),
        language,
      ),
      keyPoints: hasStructuredFormulaScene
        ? buildFormulaKeyPoints(context, language)
        : [
            localize(language, '原文未抽取到可用公式或表格。', 'No usable formulas or tables were extracted from the source.'),
            localize(language, '改为解释关键概念之间的逻辑关系。', 'Explain the logical relationship between the core concepts instead.'),
            ...context.methodFlow.slice(0, 2),
          ],
      keywords: ['formula', 'equation', 'notation', 'symbol', '推导', '公式', '符号', '概念'],
    },
    {
      key: 'experiment',
      type: 'slide',
      title: localize(language, '实验设置与结果', 'Experiments and Results'),
      description: localize(
        language,
        '整理实验设置、对比基线、关键结果和图表证据。',
        'Organize the evaluation setup, baselines, key results, and supporting figures/tables.',
      ),
      teachingObjective: localize(
        language,
        '让学生区分实验设置、结果和作者想证明的结论。',
        'Help learners distinguish setup, results, and the claims the experiments are meant to support.',
      ),
      estimatedDuration: 180,
      sceneContextBrief: ensureTerminalPunctuation(
        localize(
          language,
          `这一页聚焦实验设置、基线与证据，不要把作者解释混同为实验事实。关键线索：${context.experimentSetup.join('；')}`,
          `This page should focus on evaluation setup, baselines, and evidence without collapsing them into the authors' interpretation. Key cues: ${context.experimentSetup.join('; ')}`,
        ),
        language,
      ),
      keyPoints: mergeKeyPoints(context.experimentSetup, context.tablesAndFigures.map((item) => item.summary)),
      keywords: ['experiment', 'evaluation', 'result', 'benchmark', 'dataset', '实验', '评估', '结果'],
    },
    {
      key: 'limitations',
      type: 'slide',
      title: localize(language, '局限、风险与待追问问题', 'Limitations, Risks, and Open Questions'),
      description: localize(
        language,
        '把局限、风险和后续追问收束到同一页。',
        'Bring the limitations, risks, and follow-up questions together in one scene.',
      ),
      teachingObjective: localize(
        language,
        '避免只记住结论而忽略边界条件。',
        'Prevent learners from remembering only the conclusions while missing the boundary conditions.',
      ),
      estimatedDuration: 150,
      sceneContextBrief: ensureTerminalPunctuation(
        localize(
          language,
          `这一页要收束局限、风险和待追问问题，避免把论文讲成无条件成立。重点：${context.limitations.join('；')}`,
          `This page should gather limitations, risks, and follow-up questions so the paper is not presented as universally valid. Focus on: ${context.limitations.join('; ')}`,
        ),
        language,
      ),
      keyPoints: mergeKeyPoints(context.limitations, context.discussionPrompts),
      keywords: ['limitation', 'risk', 'future', 'discussion', 'open question', '局限', '风险', '未来', '追问'],
    },
  ];

  if (includeQuiz) {
    specs.push({
      key: 'quiz',
      type: 'quiz',
      title: localize(language, '知识检查', 'Knowledge Check'),
      description: localize(
        language,
        '用简短问题检查对问题、方法和结论的理解。',
        'Use a short quiz to check understanding of the problem, method, and conclusions.',
      ),
      teachingObjective: localize(
        language,
        '确认学生是否抓住了论文最关键的三个点。',
        'Confirm that learners captured the three most important parts of the paper.',
      ),
      estimatedDuration: 120,
      sceneContextBrief: ensureTerminalPunctuation(
        localize(
          language,
          'quiz 应检查学生是否分得清研究问题、方法主线、证据与局限。',
          'The quiz should check whether the learner can distinguish the research question, method flow, evidence, and limitations.',
        ),
        language,
      ),
      keyPoints: [
        localize(language, '检查研究问题是否理解准确。', 'Check whether the research problem is understood correctly.'),
        localize(language, '检查方法主线是否能复述。', 'Check whether the method can be restated.'),
        localize(language, '检查实验结论和局限是否分得清。', 'Check whether the learner can distinguish results from limitations.'),
      ],
      keywords: ['quiz', 'knowledge check', 'assessment', '测验', '问答', '检查'],
    });
  }

  return specs;
}

function buildDiscussionPrompts(
  paperSummary: string,
  contributions: string[],
  limitations: string[],
  language: Language,
): string[] {
  return normalizeStringList(
    [
      contributions[0]
        ? localize(
            language,
            `作者最关键的贡献里，哪一项最需要额外证据支持：${contributions[0]}`,
            `Which claimed contribution most needs extra supporting evidence: ${contributions[0]}`,
          )
        : '',
      limitations[0]
        ? localize(
            language,
            `围绕这个局限继续追问：${limitations[0]}`,
            `Push further on this limitation: ${limitations[0]}`,
          )
        : '',
      paperSummary
        ? localize(
            language,
            `如果把论文压缩成一句问题陈述，你会怎么改写：${paperSummary}`,
            `If you compress the paper into one problem statement, how would you rewrite it: ${paperSummary}`,
          )
        : '',
      localize(
        language,
        '哪些结果是真的被实验支撑，哪些只是作者的解释性推断？',
        'Which conclusions are directly supported by the experiments, and which remain interpretive claims?',
      ),
    ],
    4,
  ).map((item) => ensureTerminalPunctuation(item, language));
}

function buildReadingChecklist(
  contributions: string[],
  methodFlow: string[],
  limitations: string[],
  language: Language,
): string[] {
  return normalizeStringList(
    [
      contributions[0]
        ? localize(
            language,
            `确认自己能复述论文的核心贡献：${contributions[0]}`,
            `Make sure you can restate the paper's core contribution: ${contributions[0]}`,
          )
        : '',
      methodFlow[0]
        ? localize(
            language,
            `确认自己能按顺序讲清方法主线：${methodFlow[0]}`,
            `Make sure you can explain the method in order: ${methodFlow[0]}`,
          )
        : '',
      localize(
        language,
        '区分“实验设置”“实验结果”“作者解释”这三层内容。',
        'Separate experiment setup, observed results, and the authors\' interpretation.',
      ),
      limitations[0]
        ? localize(
            language,
            `记录至少一个仍未解决的边界条件：${limitations[0]}`,
            `Record at least one unresolved boundary condition: ${limitations[0]}`,
          )
        : '',
    ],
    4,
  ).map((item) => ensureTerminalPunctuation(item, language));
}

function buildFormulaKeyPoints(context: PaperContext, language: Language): string[] {
  const formulaPoints = context.keyFormulas.map((formula) => {
    const pageText =
      formula.page != null ? localize(language, `（第 ${formula.page} 页）`, ` (page ${formula.page})`) : '';
    if (formula.latex) {
      return `${formula.description}${pageText}: ${formula.latex}`;
    }
    return `${formula.description}${pageText}`;
  });

  const figurePoints = context.tablesAndFigures
    .slice(0, 2)
    .map((item) =>
      item.label ? `${item.label}: ${item.summary}` : item.summary,
    );

  return mergeKeyPoints(formulaPoints, figurePoints);
}

function buildSharedQuestion(
  papers: ComparePaperEntry[],
  language: Language,
): string {
  if (papers.length === 0) {
    return localize(
      language,
      '这些论文在试图解决什么共同问题？',
      'What shared question are these papers trying to solve?',
    );
  }

  const fragments = papers
    .map((paper) => cleanInline(paper.summary))
    .filter(Boolean)
    .slice(0, 2)
    .join(language === 'zh-CN' ? '；' : '; ');

  if (!fragments) {
    return localize(
      language,
      '这些论文在试图解决什么共同问题？',
      'What shared question are these papers trying to solve?',
    );
  }

  return localize(
    language,
    `围绕这些论文的共同主题，最值得比较的核心问题是什么：${fragments}`,
    `What is the core shared question worth comparing across these papers: ${fragments}`,
  );
}

function buildComparisonMatrix(
  papers: ComparePaperEntry[],
  sharedQuestion: string,
  language: Language,
): ComparePaperMatrixRow[] {
  const rows: Array<{
    id: string;
    dimension: ComparePaperMatrixRow['dimension'];
    label: string;
    summary: string;
    entries: ComparePaperMatrixRow['entries'];
  }> = [
    {
      id: 'matrix_problem',
      dimension: 'problem',
      label: localize(language, '共同问题', 'Shared Question'),
      summary: ensureTerminalPunctuation(sharedQuestion, language),
      entries: papers.map((paper) => ({
        paperInputId: paper.id,
        paperTitle: paper.title,
        value: paper.summary,
      })),
    },
    {
      id: 'matrix_assumption',
      dimension: 'assumption',
      label: localize(language, '关键假设', 'Key Assumptions'),
      summary: localize(
        language,
        '比较每篇论文依赖的前提、近似或约束条件。',
        'Compare the assumptions, approximations, or constraints each paper relies on.',
      ),
      entries: papers.map((paper) => ({
        paperInputId: paper.id,
        paperTitle: paper.title,
        value:
          paper.contributions[0] ||
          localize(language, '需结合正文进一步确认。', 'Needs closer confirmation from the paper text.'),
      })),
    },
    {
      id: 'matrix_method',
      dimension: 'method',
      label: localize(language, '方法路径', 'Method Path'),
      summary: localize(
        language,
        '统一比较各篇论文的核心机制与实现路径。',
        'Compare the core mechanism and implementation path of each paper with a shared frame.',
      ),
      entries: papers.map((paper) => ({
        paperInputId: paper.id,
        paperTitle: paper.title,
        value:
          paper.methodFlow[0] ||
          localize(language, '方法主线未完全抽取。', 'Method flow was not fully extracted.'),
      })),
    },
    {
      id: 'matrix_evidence',
      dimension: 'evidence',
      label: localize(language, '实验 / 证据', 'Experiment / Evidence'),
      summary: localize(
        language,
        '比较证据类型、实验设置和支撑强度，而不是只看结论。', 
        'Compare evidence type, evaluation setup, and support strength rather than only conclusions.',
      ),
      entries: papers.map((paper) => ({
        paperInputId: paper.id,
        paperTitle: paper.title,
        value:
          paper.experimentSetup[0] ||
          localize(language, '实验证据尚不充分。', 'Experimental evidence is not yet sufficient.'),
      })),
    },
    {
      id: 'matrix_limitations',
      dimension: 'limitations',
      label: localize(language, '局限', 'Limitations'),
      summary: localize(
        language,
        '比较每篇论文最需要额外说明或补证据的地方。',
        'Compare the places where each paper most needs clarification or additional evidence.',
      ),
      entries: papers.map((paper) => ({
        paperInputId: paper.id,
        paperTitle: paper.title,
        value:
          paper.limitations[0] ||
          localize(language, '尚未抽取到明确局限。', 'No explicit limitation was extracted.'),
      })),
    },
    {
      id: 'matrix_fit',
      dimension: 'fit',
      label: localize(language, '适用场景 / 取舍', 'Fit / Tradeoffs'),
      summary: localize(
        language,
        '比较不同论文更适合什么场景，以及代价来自哪里。',
        'Compare which settings each paper fits best and where its tradeoffs come from.',
      ),
      entries: papers.map((paper) => ({
        paperInputId: paper.id,
        paperTitle: paper.title,
        value:
          paper.limitations[1] ||
          paper.experimentSetup[1] ||
          localize(language, '需要结合局限与实验一起判断。', 'Needs to be inferred jointly from limitations and evaluation.'),
      })),
    },
  ];

  return rows.map((row) => ({
    ...row,
    summary: ensureTerminalPunctuation(row.summary, language),
    entries: row.entries.map((entry) => ({
      ...entry,
      value: ensureTerminalPunctuation(cleanInline(entry.value), language),
    })),
  }));
}

function buildCompareDiscussionPrompts(
  sharedQuestion: string,
  papers: ComparePaperEntry[],
  comparisonMatrix: ComparePaperMatrixRow[],
  language: Language,
): string[] {
  return normalizeStringList(
    [
      localize(
        language,
        `如果只保留一个共同问题来串起这几篇论文，你会怎么改写：${sharedQuestion}`,
        `If you had to keep only one shared question to connect these papers, how would you rewrite it: ${sharedQuestion}`,
      ),
      comparisonMatrix.find((row) => row.dimension === 'method')?.summary || '',
      comparisonMatrix.find((row) => row.dimension === 'evidence')?.summary || '',
      papers[0]
        ? localize(
            language,
            `哪一篇论文最依赖额外条件或额外证据：${papers[0].title}`,
            `Which paper seems to rely most on extra assumptions or evidence: ${papers[0].title}`,
          )
        : '',
      localize(
        language,
        '如果面向新的应用场景，你会优先选哪篇论文，为什么？',
        'If you had to choose one paper for a new setting, which would you pick and why?',
      ),
    ],
    6,
  ).map((item) => ensureTerminalPunctuation(item, language));
}

function buildCompareReadingChecklist(
  papers: ComparePaperEntry[],
  comparisonMatrix: ComparePaperMatrixRow[],
  language: Language,
): string[] {
  return normalizeStringList(
    [
      localize(
        language,
        '确认自己能先说共同问题，再说比较维度，不要逐篇分开背诵。',
        'Make sure you can state the shared question first and the comparison dimensions second instead of reciting the papers separately.',
      ),
      comparisonMatrix.find((row) => row.dimension === 'method')?.summary || '',
      comparisonMatrix.find((row) => row.dimension === 'evidence')?.summary || '',
      papers[0]
        ? localize(
            language,
            `确认自己能说出 ${papers[0].title} 最关键的局限。`,
            `Make sure you can name the main limitation of ${papers[0].title}.`,
          )
        : '',
      localize(
        language,
        '区分“直接证据支持”和“作者解释性推断”两层内容。',
        'Separate what is directly supported by evidence from the authors’ interpretive claims.',
      ),
    ],
    6,
  ).map((item) => ensureTerminalPunctuation(item, language));
}

function buildCompareMatrixEvidenceRefs(
  rows: ComparePaperMatrixRow[],
  language: Language,
): PaperEvidenceRef[] {
  const sectionMap: Record<ComparePaperMatrixRow['dimension'], PaperSection> = {
    problem: 'overview',
    assumption: 'problem',
    method: 'method',
    evidence: 'experiment',
    limitations: 'limitations',
    fit: 'formula_or_reasoning',
  };

  return rows.map((row) => ({
    id: row.id,
    kind: 'claim-gap' as const,
    title: row.label,
    summary: ensureTerminalPunctuation(row.summary, language),
    sceneSection: sectionMap[row.dimension],
  }));
}

function buildCompareSceneKeyPoints(
  context: ComparePaperContext,
  dimensions: ComparePaperMatrixRow['dimension'][],
  language: Language,
): string[] {
  const rows = context.comparisonMatrix.filter((row) => dimensions.includes(row.dimension));
  const flattened = rows.flatMap((row) => [
    `${row.label}: ${row.summary}`,
    ...row.entries.map((entry) => `${entry.paperTitle}: ${entry.value}`),
  ]);

  return normalizeStringList(flattened, 5).map((item) => ensureTerminalPunctuation(item, language));
}

function takeBestOutlineMatch(
  outlines: SceneOutline[],
  spec: PaperOutlineSpec,
): SceneOutline | undefined {
  let bestScore = 0;
  let bestMatch: SceneOutline | undefined;

  for (const outline of outlines) {
    if (spec.type === 'quiz' && outline.type !== 'quiz') continue;
    if (spec.type !== 'quiz' && outline.type === 'quiz') continue;

    const haystack = [
      outline.title,
      outline.description,
      outline.sceneContextBrief,
      ...(outline.keyPoints || []),
    ]
      .join(' ')
      .toLowerCase();

    const score = spec.keywords.reduce((total, keyword) => {
      return total + (haystack.includes(keyword.toLowerCase()) ? 1 : 0);
    }, 0);

    if (score > bestScore) {
      bestScore = score;
      bestMatch = outline;
    }
  }

  if (bestMatch) return bestMatch;

  if (spec.type === 'quiz') {
    return outlines.find((outline) => outline.type === 'quiz');
  }

  return outlines.find((outline) => outline.type !== 'quiz');
}

function buildPaperEvidenceRefs(
  context: Pick<
    PaperContext,
    | 'paperSummary'
    | 'contributions'
    | 'methodFlow'
    | 'keyFormulas'
    | 'tablesAndFigures'
    | 'experimentSetup'
    | 'limitations'
  >,
  language: Language,
): PaperEvidenceRef[] {
  const refs: PaperEvidenceRef[] = [];

  context.keyFormulas.slice(0, 3).forEach((formula, index) => {
    refs.push({
      id: `formula_${index + 1}`,
      kind: 'formula',
      title: formula.description,
      summary: ensureTerminalPunctuation(
        formula.latex ? `${formula.description}: ${formula.latex}` : formula.description,
        language,
      ),
      page: formula.page,
      sceneSection: 'formula_or_reasoning',
    });
  });

  context.tablesAndFigures.slice(0, 4).forEach((item, index) => {
    refs.push({
      id: `${item.kind}_${index + 1}`,
      kind: item.kind,
      title: item.label || localize(language, item.kind === 'table' ? `表 ${index + 1}` : `图 ${index + 1}`, item.kind === 'table' ? `Table ${index + 1}` : `Figure ${index + 1}`),
      summary: ensureTerminalPunctuation(item.summary, language),
      page: item.page,
      sceneSection:
        index === 0 && context.keyFormulas.length === 0 ? 'formula_or_reasoning' : 'experiment',
    });
  });

  if (context.keyFormulas.length === 0) {
    refs.push({
      id: 'gap_formula',
      kind: 'claim-gap',
      title: localize(language, '公式证据缺口', 'Formula evidence gap'),
      summary: localize(
        language,
        '当前材料未抽取到可靠公式，相关讲解应明确说明这是概念与推理链的近似重建。',
        'No reliable formula was extracted, so this section should be framed as a reconstruction of the reasoning chain.',
      ),
      sceneSection: 'formula_or_reasoning',
    });
  }

  if (context.tablesAndFigures.length === 0) {
    refs.push({
      id: 'gap_experiment',
      kind: 'claim-gap',
      title: localize(language, '实验图表缺口', 'Experiment evidence gap'),
      summary: localize(
        language,
        '当前材料缺少可靠图表或表格，实验结论需要明确标记为待补证据。',
        'Reliable tables or figures are missing, so experimental claims should be marked as needing more evidence.',
      ),
      sceneSection: 'experiment',
    });
  }

  refs.push(
    {
      id: 'overview_context',
      kind: 'claim-gap',
      title: localize(language, '导读依据', 'Walkthrough basis'),
      summary: ensureTerminalPunctuation(
        context.paperSummary ||
          localize(
            language,
            '当前总览主要基于摘要、标题和引言抽取结果。',
            'The overview currently relies on extracted abstract, title, and introduction content.',
          ),
        language,
      ),
      sceneSection: 'overview',
    },
    {
      id: 'problem_context',
      kind: 'claim-gap',
      title: localize(language, '问题与贡献依据', 'Problem and contribution basis'),
      summary: ensureTerminalPunctuation(
        context.contributions[0] ||
          localize(
            language,
            '当前问题定义与贡献页主要依赖贡献列表抽取结果。',
            'The problem-and-contributions scene currently relies on extracted contribution statements.',
          ),
        language,
      ),
      sceneSection: 'problem',
    },
    {
      id: 'method_context',
      kind: 'claim-gap',
      title: localize(language, '方法链路依据', 'Method walkthrough basis'),
      summary: ensureTerminalPunctuation(
        context.methodFlow[0] ||
          localize(
            language,
            '当前方法页主要依赖正文中的方法描述抽取结果。',
            'The method scene currently relies on extracted method descriptions from the main text.',
          ),
        language,
      ),
      sceneSection: 'method',
    },
    {
      id: 'limitations_context',
      kind: 'claim-gap',
      title: localize(language, '局限与开放问题依据', 'Limitations basis'),
      summary: ensureTerminalPunctuation(
        context.limitations[0] ||
          localize(
            language,
            '当前局限页主要基于论文已显式说明的不足与后续工作抽取结果。',
            'The limitations scene currently relies on extracted weaknesses and future-work statements.',
          ),
        language,
      ),
      sceneSection: 'limitations',
    },
  );

  return normalizeEvidenceRefs(refs, language);
}

function normalizeEvidenceRefs(refs: PaperEvidenceRef[], language: Language): PaperEvidenceRef[] {
  const seen = new Set<string>();
  const result: PaperEvidenceRef[] = [];

  for (const ref of refs) {
    const title = cleanInline(ref.title);
    const summary = ensureTerminalPunctuation(cleanInline(ref.summary), language);
    if (!title || !summary) continue;
    const key = `${ref.kind}:${title.toLowerCase()}:${ref.url || ''}:${ref.page || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      ...ref,
      title,
      summary,
    });
  }

  return result;
}

function getEvidenceRefsForSection(
  refs: PaperEvidenceRef[],
  section: PaperSection,
): PaperEvidenceRef[] {
  return refs.filter((ref) => ref.sceneSection === section);
}

function extractContributionPoints(text: string, language: Language): string[] {
  const candidates = [
    ...extractSentencesByKeywords(text, ['contribution', 'contributions', 'we propose', 'we introduce', 'our method', '贡献', '提出', '本文']),
    ...extractNumberedLines(text),
  ];

  return normalizeStringList(candidates, MAX_CONTRIBUTIONS).map((item) =>
    ensureTerminalPunctuation(item, language),
  );
}

function extractMethodFlow(parsed: ParsedPdfContent, text: string, language: Language): string[] {
  const titleCandidates =
    parsed.layout
      ?.filter((item) => item.type === 'title' && item.content)
      .map((item) => cleanInline(item.content))
      .filter((item) => hasKeyword(item, ['method', 'approach', 'model', 'framework', 'algorithm', 'training', '方法', '模型', '框架', '算法'])) || [];

  const textCandidates = extractSentencesByKeywords(text, [
    'method',
    'approach',
    'framework',
    'algorithm',
    'training',
    'inference',
    'pipeline',
    '方法',
    '框架',
    '算法',
    '训练',
    '推理',
  ]);

  return normalizeStringList([...titleCandidates, ...textCandidates], MAX_METHOD_STEPS).map((item) =>
    ensureTerminalPunctuation(item, language),
  );
}

function extractKeyFormulas(parsed: ParsedPdfContent, language: Language): PaperContext['keyFormulas'] {
  return (parsed.formulas || [])
    .filter((formula) => cleanInline(formula.latex))
    .map((formula, index) => ({
      latex: cleanInline(formula.latex),
      description: localize(
        language,
        `关键公式 ${index + 1}`,
        `Key formula ${index + 1}`,
      ),
      page: formula.page,
    }));
}

function extractTablesAndFigures(
  parsed: ParsedPdfContent,
  language: Language,
): PaperContext['tablesAndFigures'] {
  const tableItems = (parsed.tables || []).map((table, index) => ({
    kind: 'table' as const,
    label:
      table.caption ||
      localize(language, `表 ${index + 1}`, `Table ${index + 1}`),
    summary: cleanInline(
      table.caption ||
        localize(language, `第 ${table.page} 页的实验表格。`, `Experimental table on page ${table.page}.`),
    ),
    page: table.page,
  }));

  const figureItems =
    parsed.layout
      ?.filter((item) => item.type === 'image' && item.content)
      .map((item, index) => ({
        kind: 'figure' as const,
        label: localize(language, `图 ${index + 1}`, `Figure ${index + 1}`),
        summary: ensureTerminalPunctuation(cleanInline(item.content), language),
        page: item.page,
      })) || [];

  return normalizeStructuredList([...tableItems, ...figureItems], MAX_TABLES_AND_FIGURES);
}

function extractExperimentSetup(
  text: string,
  tablesAndFigures: PaperContext['tablesAndFigures'],
  language: Language,
): string[] {
  const textCandidates = extractSentencesByKeywords(text, [
    'experiment',
    'evaluation',
    'dataset',
    'benchmark',
    'baseline',
    'result',
    'ablation',
    '实验',
    '评估',
    '数据集',
    '基线',
    '结果',
    '消融',
  ]);

  const figureCandidates = tablesAndFigures.map((item) => item.summary);

  return normalizeStringList([...textCandidates, ...figureCandidates], MAX_EXPERIMENT_POINTS).map((item) =>
    ensureTerminalPunctuation(item, language),
  );
}

function extractLimitations(text: string, language: Language): string[] {
  return normalizeStringList(
    extractSentencesByKeywords(text, [
      'limitation',
      'limitations',
      'future work',
      'discussion',
      'challenge',
      'weakness',
      'risk',
      '局限',
      '不足',
      '未来工作',
      '讨论',
      '挑战',
      '风险',
    ]),
    MAX_LIMITATIONS,
  ).map((item) => ensureTerminalPunctuation(item, language));
}

function extractAbstractSummary(text: string): string {
  const normalized = normalizeText(text);
  if (!normalized) return '';

  const abstractMatch = normalized.match(
    /(?:^|\n)(abstract|摘要)\s*[:：]?\s*([\s\S]{0,2400}?)(?:\n\s*(?:1\.|i\.|introduction|引言|keywords|关键词)\b|$)/i,
  );
  const abstractText = abstractMatch?.[2] || normalized.slice(0, 1600);
  return joinSentences(splitSentences(abstractText).slice(0, MAX_SUMMARY_SENTENCES));
}

function extractSentencesByKeywords(text: string, keywords: string[]): string[] {
  const sentences = splitSentences(text);
  return sentences.filter((sentence) => hasKeyword(sentence, keywords));
}

function extractNumberedLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => cleanInline(line))
    .filter(Boolean)
    .filter((line) => /^(\d+[\).\s]|[-*•])/.test(line));
}

function mergeKeyPoints(primary: string[] | undefined, fallback: string[]): string[] {
  return normalizeStringList([...(primary || []), ...fallback], 5);
}

function normalizeStringList(items: string[], maxItems: number): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const rawItem of items) {
    const item = cleanInline(rawItem);
    if (!item) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
    if (result.length >= maxItems) break;
  }

  return result;
}

function normalizeStructuredList<T extends { summary: string }>(items: T[], maxItems: number): T[] {
  const seen = new Set<string>();
  const result: T[] = [];

  for (const item of items) {
    const summary = cleanInline(item.summary);
    if (!summary) continue;
    const key = summary.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ ...item, summary });
    if (result.length >= maxItems) break;
  }

  return result;
}

function fillFallbackList(items: string[], fallback: string[], maxItems: number): string[] {
  return normalizeStringList([...items, ...fallback], maxItems);
}

function normalizeText(text: string): string {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\u0000/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function splitSentences(text: string): string[] {
  return normalizeText(text)
    .split(/(?<=[。！？.!?])\s+/u)
    .map((sentence) => cleanInline(sentence))
    .filter(Boolean);
}

function joinSentences(sentences: string[]): string {
  return normalizeStringList(sentences, MAX_SUMMARY_SENTENCES).join(' ');
}

function cleanInline(text: string | undefined | null): string {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .replace(/^[-*•\d.)\s]+/, '')
    .trim();
}

function hasKeyword(text: string, keywords: string[]): boolean {
  const normalized = cleanInline(text).toLowerCase();
  return keywords.some((keyword) => normalized.includes(keyword.toLowerCase()));
}

function ensureTerminalPunctuation(text: string, language: Language): string {
  if (!text) return text;
  if (/[。！？.!?]$/.test(text)) return text;
  return `${text}${language === 'zh-CN' ? '。' : '.'}`;
}

function localize(language: Language, zh: string, en: string): string {
  return language === 'zh-CN' ? zh : en;
}

function formatSection(language: Language, enTitle: string, zhTitle: string, lines: string[]): string {
  if (lines.length === 0) return '';
  return [
    `### ${language === 'zh-CN' ? zhTitle : enTitle}`,
    ...lines.map((line) => `- ${line}`),
    '',
  ].join('\n');
}

function formatFormulaSection(context: PaperContext, language: Language): string {
  if (context.keyFormulas.length === 0) {
    return formatSection(
      language,
      'Key Formulas',
      '关键公式',
      [
        localize(
          language,
          '当前未抽取到可靠公式，请改讲关键概念与推理链，不要虚构公式编号。',
          'No reliable formulas were extracted; explain the reasoning chain instead of inventing formula identifiers.',
        ),
      ],
    );
  }

  return formatSection(
    language,
    'Key Formulas',
    '关键公式',
    context.keyFormulas.map((formula) =>
      formula.page != null
        ? `${formula.description} (${language === 'zh-CN' ? `第 ${formula.page} 页` : `page ${formula.page}`})${formula.latex ? `: ${formula.latex}` : ''}`
        : `${formula.description}${formula.latex ? `: ${formula.latex}` : ''}`,
    ),
  );
}

function formatTablesAndFiguresSection(context: PaperContext, language: Language): string {
  if (context.tablesAndFigures.length === 0) {
    return formatSection(
      language,
      'Tables and Figures',
      '图表线索',
      [
        localize(
          language,
          '当前未抽取到可靠图表线索，相关场景必须显式说明这一点。',
          'No reliable table or figure cues were extracted; the corresponding scene must say so explicitly.',
        ),
      ],
    );
  }

  return formatSection(
    language,
    'Tables and Figures',
    '图表线索',
    context.tablesAndFigures.map((item) =>
      item.label ? `${item.label}: ${item.summary}` : item.summary,
    ),
  );
}
