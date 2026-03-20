import { nanoid } from 'nanoid';
import { parseJsonResponse } from '../../generation/json-repair.ts';
import { collectClaimVerificationSources } from '../../generation/citation-verify.ts';
import type {
  ClaimVerificationSource,
  DerivationCheckStatus,
  DerivationStep,
  DerivationSuspiciousJump,
  DerivationSymbol,
  PaperContext,
  ResearchArtifact,
  ToolPolicy,
} from '../../types/generation.ts';

type Language = 'zh-CN' | 'en-US';

const LATEX_COMMANDS = new Set([
  'alpha',
  'beta',
  'cdot',
  'frac',
  'gamma',
  'left',
  'log',
  'max',
  'min',
  'phi',
  'psi',
  'right',
  'sigma',
  'softmax',
  'sqrt',
  'sum',
  'theta',
  'times',
]);

const TOKEN_MEANINGS: Record<string, { zh: string; en: string }> = {
  Q: { zh: 'query 表示', en: 'query representation' },
  K: { zh: 'key 表示', en: 'key representation' },
  V: { zh: 'value 表示', en: 'value representation' },
  T: { zh: '总耗时或总时延', en: 'total time or latency' },
  N: { zh: '样本数、请求数或归一化计数', en: 'sample count, request count, or normalization count' },
  L: { zh: '目标量或归一化后的指标', en: 'target quantity or normalized score' },
  d_k: { zh: 'key 向量维度', en: 'key vector dimension' },
};

interface ParsedDerivationResult {
  results?: Array<{
    id?: string;
    status?: DerivationCheckStatus;
    rationale?: string;
    symbols?: Array<{ name?: string; meaning?: string }>;
    steps?: Array<{ index?: number; what?: string; why?: string }>;
    suspiciousJumps?: Array<{ label?: string; detail?: string }>;
    selectedSourceIndices?: number[];
  }>;
}

interface DerivationCandidateItem {
  itemType: 'formula_check';
  id: string;
  title: string;
  formulaDescription: string;
  formulaLatex?: string;
  page?: number;
  sceneSection?: 'formula_or_reasoning';
  status: DerivationCheckStatus;
  rationale: string;
  evidenceRefIds: string[];
  symbols: DerivationSymbol[];
  steps: DerivationStep[];
  suspiciousJumps: DerivationSuspiciousJump[];
  relatedSources: ClaimVerificationSource[];
}

type ResearchModel = unknown;

export interface RunDerivationCheckTaskParams {
  language: Language;
  paperContext?: PaperContext;
  toolPolicy?: Partial<ToolPolicy>;
  targetEvidenceRefIds?: string[];
  model?: ResearchModel;
  modelString?: string;
  maxOutputTokens?: number;
}

export async function runDerivationCheckTask(
  params: RunDerivationCheckTaskParams,
): Promise<{ artifact: ResearchArtifact }> {
  if (!params.toolPolicy?.allowDerivationCheck) {
    return {
      artifact: buildDerivationArtifact({
        language: params.language,
        items: [],
        warnings: [
          params.language === 'zh-CN'
            ? '当前 teacher control 未开启 derivation check。'
            : 'Derivation check is not enabled by the current teacher-control policy.',
        ],
        status: 'gated',
      }),
    };
  }

  if (!params.paperContext) {
    return {
      artifact: buildDerivationArtifact({
        language: params.language,
        items: [],
        warnings: [
          params.language === 'zh-CN'
            ? '当前没有可用的论文上下文，无法执行推导核查。'
            : 'No paper context is available for derivation checking.',
        ],
        status: 'unavailable',
      }),
    };
  }

  const heuristicItems = buildHeuristicItems({
    language: params.language,
    paperContext: params.paperContext,
    targetEvidenceRefIds: params.targetEvidenceRefIds,
  });
  const enrichedItems = await enrichDerivationItemsWithModel({
    language: params.language,
    items: heuristicItems,
    model: params.model,
    modelString: params.modelString,
    maxOutputTokens: params.maxOutputTokens,
  });

  return {
    artifact: buildDerivationArtifact({
      language: params.language,
      items: enrichedItems,
    }),
  };
}

function buildHeuristicItems(params: {
  language: Language;
  paperContext: PaperContext;
  targetEvidenceRefIds?: string[];
}): DerivationCandidateItem[] {
  return params.paperContext.keyFormulas.map((formula, index) => {
    const sources = collectClaimVerificationSources({
      claim: {
        id: `derivation_claim_${index + 1}`,
        claim: [formula.description, formula.latex].filter(Boolean).join(' '),
        sceneSection: 'formula_or_reasoning',
      },
      paperContext: params.paperContext,
      strategy: 'local',
    });
    const filteredSources = filterSourcesByEvidenceIds(sources, params.targetEvidenceRefIds);
    const effectiveSources = filteredSources.length > 0 ? filteredSources : sources;
    const evidenceRefIds = [...new Set(
      effectiveSources.map((source) => source.evidenceRefId).filter(Boolean),
    )] as string[];
    const locatedSources = effectiveSources.filter(
      (source) => source.page != null || Boolean(source.evidenceRefId) || Boolean(source.url),
    );
    const hasDirectFormulaSupport =
      (formula.page != null &&
        locatedSources.some((source) => source.page === formula.page && source.kind === 'paper')) ||
      evidenceRefIds.length > 0;
    const hasWeakSupport = locatedSources.length > 0 || Boolean(formula.latex);

    const status: DerivationCheckStatus = hasDirectFormulaSupport
      ? 'supported'
      : hasWeakSupport
        ? 'needs_review'
        : 'evidence_gap';

    const symbols = extractSymbols({
      language: params.language,
      formulaLatex: formula.latex,
      formulaDescription: formula.description,
    });
    const suspiciousJumps = buildHeuristicSuspiciousJumps({
      language: params.language,
      status,
      symbols,
      hasDirectFormulaSupport,
      hasWeakSupport,
    });
    const steps = buildHeuristicSteps({
      language: params.language,
      formulaDescription: formula.description,
      formulaLatex: formula.latex,
      hasDirectFormulaSupport,
      sources: effectiveSources,
    });
    const rationale =
      status === 'supported'
        ? localize(
            params.language,
            '已定位到与该公式/推导相关的本地证据，可作为课堂讲解的直接支点。',
            'Local evidence for this formula or derivation was located and can anchor the walkthrough.',
          )
        : status === 'needs_review'
          ? localize(
              params.language,
              '找到了部分相关线索，但仍缺少足够强的页码/公式级定位，建议人工复核。',
              'Some related evidence was found, but the derivation still lacks strong page- or formula-level grounding and should be reviewed manually.',
            )
          : localize(
              params.language,
              '当前材料里没有找到足够的公式级证据，建议补充原文上下文或教师注释。',
              'The current material does not contain enough formula-level evidence; add more source context or instructor notes.',
            );

    return {
      itemType: 'formula_check',
      id: `formula_check_${index + 1}`,
      title:
        formula.description ||
        localize(params.language, `公式 ${index + 1}`, `Formula ${index + 1}`),
      formulaDescription: formula.description,
      formulaLatex: formula.latex,
      page: formula.page,
      sceneSection: 'formula_or_reasoning',
      status,
      rationale,
      evidenceRefIds,
      symbols,
      steps,
      suspiciousJumps,
      relatedSources: effectiveSources.slice(0, 4),
    };
  });
}

async function enrichDerivationItemsWithModel(params: {
  language: Language;
  items: DerivationCandidateItem[];
  model?: ResearchModel;
  modelString?: string;
  maxOutputTokens?: number;
}): Promise<DerivationCandidateItem[]> {
  if (!params.model || !params.modelString || params.items.length === 0) {
    return params.items;
  }

  try {
    const { callLLM } = await import('../../ai/llm.ts');
    const response = await callLLM(
      {
        model: params.model as Parameters<typeof callLLM>[0]['model'],
        system: buildSystemPrompt(params.language),
        prompt: buildUserPrompt(params.language, params.items),
        maxOutputTokens: params.maxOutputTokens,
      },
      'research:derivation-check',
    );
    const parsed = parseJsonResponse<ParsedDerivationResult>(response.text);
    return mergeDerivationItems(params.language, params.items, parsed);
  } catch {
    return params.items;
  }
}

function mergeDerivationItems(
  language: Language,
  items: DerivationCandidateItem[],
  parsed: ParsedDerivationResult | null,
): DerivationCandidateItem[] {
  const parsedById = new Map(
    (parsed?.results || [])
      .filter((item) => item?.id)
      .map((item) => [String(item.id), item] as const),
  );

  return items.map((item) => {
    const modelResult = parsedById.get(item.id);
    if (!modelResult) return item;

    const steps = normalizeSteps(modelResult.steps) || item.steps;
    const symbols = normalizeSymbols(modelResult.symbols) || item.symbols;
    const suspiciousJumps = normalizeSuspiciousJumps(modelResult.suspiciousJumps) || item.suspiciousJumps;
    const selectedSourceIndices = dedupeNumberIndices(
      (modelResult.selectedSourceIndices || []).filter(
        (index) => Number.isInteger(index) && index >= 0 && index < item.relatedSources.length,
      ),
    );
    const relatedSources =
      selectedSourceIndices.length > 0
        ? selectedSourceIndices
            .map((index) => item.relatedSources[index])
            .filter((source): source is ClaimVerificationSource => Boolean(source))
        : item.relatedSources;
    const status = mergeDerivationStatus(item.status, modelResult.status, steps, suspiciousJumps);

    return {
      ...item,
      status,
      rationale:
        cleanInline(modelResult.rationale) ||
        (status === 'supported' && steps.length >= 2
          ? localize(
              language,
              '证据与分步解释已经基本闭合，可直接进入课堂讲解。',
              'The evidence and step-by-step explanation are sufficiently grounded for classroom walkthroughs.',
            )
          : item.rationale),
      symbols,
      steps,
      suspiciousJumps,
      relatedSources,
    };
  });
}

function mergeDerivationStatus(
  heuristicStatus: DerivationCheckStatus,
  parsedStatus: DerivationCheckStatus | undefined,
  steps: DerivationStep[],
  suspiciousJumps: DerivationSuspiciousJump[],
): DerivationCheckStatus {
  if (heuristicStatus === 'evidence_gap') return 'evidence_gap';
  if (heuristicStatus === 'needs_review') {
    return parsedStatus === 'evidence_gap' ? 'evidence_gap' : 'needs_review';
  }

  if (parsedStatus === 'evidence_gap') {
    return suspiciousJumps.length > 0 ? 'needs_review' : 'supported';
  }

  if (parsedStatus === 'needs_review') {
    return 'needs_review';
  }

  return steps.length >= 2 && suspiciousJumps.length === 0 ? 'supported' : 'needs_review';
}

function buildDerivationArtifact(params: {
  language: Language;
  items: DerivationCandidateItem[];
  warnings?: string[];
  status?: ResearchArtifact['status'];
}): ResearchArtifact {
  const now = Date.now();
  const supportedCount = params.items.filter((item) => item.status === 'supported').length;
  const reviewCount = params.items.filter((item) => item.status === 'needs_review').length;
  const gapCount = params.items.filter((item) => item.status === 'evidence_gap').length;
  const status =
    params.status ||
    (params.items.length === 0
      ? 'empty'
      : reviewCount > 0 || gapCount > 0
        ? 'needs_review'
        : 'ready');

  const summary =
    params.language === 'zh-CN'
      ? `已检查 ${params.items.length} 处公式/推导：${supportedCount} 处有直接支撑，${reviewCount} 处待复核，${gapCount} 处存在证据缺口。`
      : `Checked ${params.items.length} formulas or derivations: ${supportedCount} directly supported, ${reviewCount} need review, ${gapCount} have evidence gaps.`;

  return {
    id: `research_derivation_check_${nanoid(8)}`,
    kind: 'derivation_check',
    title: params.language === 'zh-CN' ? '推导检查' : 'Derivation Check',
    summary,
    status,
    items: params.items,
    sources: dedupeSources(params.items.flatMap((item) => item.relatedSources)),
    warnings: params.warnings || [],
    createdAt: now,
    updatedAt: now,
  };
}

function buildSystemPrompt(language: Language): string {
  return language === 'zh-CN'
    ? [
        '你是一个严格的数学/科学推导讲解助手。',
        '只允许基于给定公式与来源摘要做解释，不要编造论文中不存在的推导。',
        '必须返回 JSON：',
        '{"results":[{"id":"...","status":"supported|needs_review|evidence_gap","rationale":"...","symbols":[{"name":"...","meaning":"..."}],"steps":[{"index":1,"what":"...","why":"..."}],"suspiciousJumps":[{"label":"...","detail":"..."}],"selectedSourceIndices":[0]}]}',
        'suspiciousJumps 只能标高价值问题：缺失前提、未定义符号、从结论倒推、关键变形未解释。',
      ].join('\n')
    : [
        'You are a strict mathematical/scientific derivation explainer.',
        'Use only the provided formulas and source summaries; do not invent derivation details that are not grounded in the material.',
        'Return JSON only:',
        '{"results":[{"id":"...","status":"supported|needs_review|evidence_gap","rationale":"...","symbols":[{"name":"...","meaning":"..."}],"steps":[{"index":1,"what":"...","why":"..."}],"suspiciousJumps":[{"label":"...","detail":"..."}],"selectedSourceIndices":[0]}]}',
        'Only use high-value suspicious jumps: missing assumption, undefined symbol, reverse reasoning, or unexplained transformation.',
      ].join('\n');
}

function buildUserPrompt(language: Language, items: DerivationCandidateItem[]): string {
  return JSON.stringify(
    {
      language,
      formulas: items.map((item) => ({
        id: item.id,
        title: item.title,
        formulaDescription: item.formulaDescription,
        formulaLatex: item.formulaLatex,
        page: item.page,
        heuristicStatus: item.status,
        heuristicRationale: item.rationale,
        evidenceRefIds: item.evidenceRefIds,
        sources: item.relatedSources.map((source, index) => ({
          index,
          title: source.title,
          summary: source.summary,
          page: source.page,
          evidenceRefId: source.evidenceRefId,
        })),
      })),
    },
    null,
    2,
  );
}

function extractSymbols(params: {
  language: Language;
  formulaLatex?: string;
  formulaDescription: string;
}): DerivationSymbol[] {
  const text = `${params.formulaDescription || ''} ${params.formulaLatex || ''}`;
  const tokens = [...new Set(Array.from(text.matchAll(/[A-Za-z][A-Za-z0-9_]*|d_[a-zA-Z]/g)).map((match) => match[0]))]
    .filter((token) => !LATEX_COMMANDS.has(token))
    .slice(0, 6);

  return tokens.map((token) => ({
    name: token,
    meaning:
      TOKEN_MEANINGS[token]?.[params.language === 'zh-CN' ? 'zh' : 'en'] ||
      localize(
        params.language,
        '公式中出现的符号，当前材料未给出更细定义。',
        'A symbol appearing in the formula; the current material does not define it more precisely.',
      ),
  }));
}

function buildHeuristicSteps(params: {
  language: Language;
  formulaDescription: string;
  formulaLatex?: string;
  hasDirectFormulaSupport: boolean;
  sources: ClaimVerificationSource[];
}): DerivationStep[] {
  const steps: DerivationStep[] = [
    {
      index: 1,
      what:
        params.formulaDescription ||
        localize(params.language, '定位公式及其角色', 'Locate the formula and its role'),
      why: params.hasDirectFormulaSupport
        ? localize(
            params.language,
            '这一步有直接页码或证据锚点，可作为课堂解释的起点。',
            'This step has a direct page- or evidence-level anchor and can start the walkthrough.',
          )
        : localize(
            params.language,
            '这一步目前更多依赖公式文本本身，需要结合上下文补足。',
            'This step currently depends mostly on the formula text and still needs surrounding context.',
          ),
    },
  ];

  if (params.formulaLatex) {
    steps.push({
      index: 2,
      what: localize(
        params.language,
        '拆解公式中的主要量与它们之间的关系',
        'Break the expression into its main quantities and their relationships',
      ),
      why: localize(
        params.language,
        '如果不先解释符号和变换关系，学生很难判断推导是否成立。',
        'Without clarifying the symbols and transformations first, learners cannot judge whether the derivation is valid.',
      ),
    });
  }

  if (params.sources.length > 0) {
    steps.push({
      index: steps.length + 1,
      what: localize(
        params.language,
        '回到原文证据，核对该推导是否真的被作者写出或图示支撑',
        'Return to the cited source and check whether the derivation is explicitly shown or supported',
      ),
      why: localize(
        params.language,
        '这一步决定讲解是“已支撑”还是“待复核”。',
        'This step determines whether the walkthrough should be treated as supported or still needs review.',
      ),
    });
  }

  return steps.slice(0, 4);
}

function buildHeuristicSuspiciousJumps(params: {
  language: Language;
  status: DerivationCheckStatus;
  symbols: DerivationSymbol[];
  hasDirectFormulaSupport: boolean;
  hasWeakSupport: boolean;
}): DerivationSuspiciousJump[] {
  if (params.status === 'supported') {
    return [];
  }

  const jumps: DerivationSuspiciousJump[] = [];
  if (params.symbols.length === 0) {
    jumps.push({
      label: localize(params.language, '未定义符号', 'Undefined symbol'),
      detail: localize(
        params.language,
        '当前材料没有稳定提取出关键符号定义，讲解时需要先补记号说明。',
        'The current material does not expose stable symbol definitions, so the notation should be clarified first.',
      ),
    });
  }

  if (!params.hasDirectFormulaSupport && params.hasWeakSupport) {
    jumps.push({
      label: localize(params.language, '缺失前提', 'Missing assumption'),
      detail: localize(
        params.language,
        '找到了相关上下文，但还不足以说明这一步推导依赖了哪些前提。',
        'Some related context exists, but it does not yet explain which assumptions this derivation step depends on.',
      ),
    });
  }

  if (!params.hasWeakSupport) {
    jumps.push({
      label: localize(params.language, '关键变形未解释', 'Unexplained transformation'),
      detail: localize(
        params.language,
        '当前既缺少稳定证据，也缺少足够的推导文本，无法判断公式如何从前一步得到。',
        'There is neither stable evidence nor enough derivation text to explain how the formula follows from the previous step.',
      ),
    });
  }

  return jumps.slice(0, 3);
}

function filterSourcesByEvidenceIds(
  sources: ClaimVerificationSource[],
  targetEvidenceRefIds: string[] | undefined,
): ClaimVerificationSource[] {
  if (!targetEvidenceRefIds || targetEvidenceRefIds.length === 0) {
    return sources;
  }

  const allowed = new Set(targetEvidenceRefIds);
  return sources.filter((source) => source.evidenceRefId && allowed.has(source.evidenceRefId));
}

function normalizeSymbols(
  values: Array<{ name?: string; meaning?: string }> | undefined,
): DerivationSymbol[] | null {
  if (!values?.length) return null;
  const next = values
    .map((value) => ({
      name: cleanInline(value.name),
      meaning: cleanInline(value.meaning),
    }))
    .filter((value) => value.name && value.meaning);
  return next.length > 0 ? next : null;
}

function normalizeSteps(
  values: Array<{ index?: number; what?: string; why?: string }> | undefined,
): DerivationStep[] | null {
  if (!values?.length) return null;
  const next = values
    .map((value, index) => ({
      index: Number.isInteger(value.index) ? Number(value.index) : index + 1,
      what: cleanInline(value.what),
      why: cleanInline(value.why),
    }))
    .filter((value) => value.what && value.why)
    .sort((a, b) => a.index - b.index)
    .slice(0, 5);
  return next.length > 0 ? next : null;
}

function normalizeSuspiciousJumps(
  values: Array<{ label?: string; detail?: string }> | undefined,
): DerivationSuspiciousJump[] | null {
  if (!values?.length) return null;
  const next = values
    .map((value) => ({
      label: cleanInline(value.label),
      detail: cleanInline(value.detail),
    }))
    .filter((value) => value.label && value.detail)
    .slice(0, 4);
  return next.length > 0 ? next : null;
}

function dedupeNumberIndices(values: number[]): number[] {
  return [...new Set(values)];
}

function dedupeSources(sources: ClaimVerificationSource[]) {
  const seen = new Set<string>();
  return sources
    .filter((source) => {
      const key = [
        source.kind,
        source.title,
        source.url || '',
        source.page ?? '',
        source.evidenceRefId || '',
      ].join('::');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((source) => ({
      title: source.title,
      url: source.url || '',
      summary: source.summary,
    }))
    .filter((source) => source.url);
}

function cleanInline(text: string | null | undefined): string {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function localize(language: Language, zh: string, en: string): string {
  return language === 'zh-CN' ? zh : en;
}
