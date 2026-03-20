import type { ParsedPdfContent } from '../types/pdf.ts';
import type {
  ComparePaperContext,
  ClaimVerificationMode,
  ClaimVerificationSource,
  ClaimVerificationStatus,
  PaperClaimCandidate,
  PaperClaimVerification,
  PaperContext,
  PaperSection,
  ResearchTaskSelection,
  SinglePaperContext,
  ToolPolicy,
} from '../types/generation.ts';

type Language = 'zh-CN' | 'en-US';

interface RankedVerificationSource extends ClaimVerificationSource {
  score: number;
  sceneSection?: PaperSection;
}

const MAX_AUTO_CLAIMS = 10;
const MAX_LAYOUT_ITEMS = 16;
const MAX_TEXT_EXCERPT_CHARS = 12_000;
const MAX_FORMULA_SOURCES = 4;
const MAX_TABLE_SOURCES = 4;
const MAX_CLAIM_SOURCES = 8;

export function buildPaperSourceSnapshot(
  parsed: ParsedPdfContent,
  language: Language,
): NonNullable<SinglePaperContext['sourceSnapshot']> {
  const sentences = splitSentences(parsed.text || '');
  const excerpt = sentences.join(' ').slice(0, MAX_TEXT_EXCERPT_CHARS).trim();

  return {
    textExcerpt: excerpt,
    layout: (parsed.layout || [])
      .filter((item) => cleanInline(item.content))
      .slice(0, MAX_LAYOUT_ITEMS)
      .map((item) => ({
        page: item.page,
        type: item.type,
        content: cleanInline(item.content),
      })),
    tables: (parsed.tables || []).slice(0, MAX_TABLE_SOURCES).map((table) => ({
      page: table.page,
      caption: cleanInline(table.caption),
      summary:
        cleanInline(table.caption) ||
        localize(
          language,
          `第 ${table.page} 页的实验表格摘要`,
          `Experimental table summary on page ${table.page}`,
        ),
    })),
    formulas: (parsed.formulas || [])
      .filter((formula) => cleanInline(formula.latex))
      .slice(0, MAX_FORMULA_SOURCES)
      .map((formula) => ({
        page: formula.page,
        latex: cleanInline(formula.latex),
      })),
  };
}

export function buildPaperClaimCandidates(
  paperContext: PaperContext,
  language: Language,
): PaperClaimCandidate[] {
  if (paperContext.kind === 'compare') {
    return buildCompareClaimCandidates(paperContext, language);
  }

  const candidates: Array<PaperClaimCandidate | null> = [];

  if (paperContext.paperSummary) {
    candidates.push({
      id: 'overview_claim_1',
      claim: cleanInline(paperContext.paperSummary),
      sceneSection: 'overview',
    });
  }

  paperContext.contributions.slice(0, 2).forEach((claim, index) => {
    candidates.push({
      id: `problem_claim_${index + 1}`,
      claim: cleanInline(claim),
      sceneSection: 'problem',
    });
  });

  paperContext.methodFlow.slice(0, 2).forEach((claim, index) => {
    candidates.push({
      id: `method_claim_${index + 1}`,
      claim: cleanInline(claim),
      sceneSection: 'method',
    });
  });

  paperContext.keyFormulas.slice(0, 2).forEach((formula, index) => {
    const formulaClaim = cleanInline(
      [formula.description, formula.latex].filter(Boolean).join(': '),
    );
    if (!formulaClaim) return;
    candidates.push({
      id: `formula_claim_${index + 1}`,
      claim: formulaClaim,
      sceneSection: 'formula_or_reasoning',
    });
  });

  paperContext.experimentSetup.slice(0, 2).forEach((claim, index) => {
    candidates.push({
      id: `experiment_claim_${index + 1}`,
      claim: cleanInline(claim),
      sceneSection: 'experiment',
    });
  });

  paperContext.limitations.slice(0, 1).forEach((claim, index) => {
    candidates.push({
      id: `limitations_claim_${index + 1}`,
      claim: cleanInline(claim),
      sceneSection: 'limitations',
    });
  });

  return dedupeClaims(candidates, language).slice(0, MAX_AUTO_CLAIMS);
}

export function canUseWebVerification(params: {
  strategy: ClaimVerificationMode;
  toolPolicy?: Partial<ToolPolicy>;
  researchSources?: Array<{ title: string; url: string; summary?: string }>;
}): boolean {
  return (
    params.strategy === 'local+web' &&
    Boolean(params.toolPolicy?.allowWebSearch) &&
    Boolean(params.researchSources?.length)
  );
}

export function collectClaimVerificationSources(params: {
  claim: PaperClaimCandidate;
  paperContext: PaperContext;
  strategy: ClaimVerificationMode;
  researchSources?: Array<{ title: string; url: string; summary?: string }>;
}): ClaimVerificationSource[] {
  const ranked: RankedVerificationSource[] = [];
  const allowSearch = params.strategy === 'local+web' && Boolean(params.researchSources?.length);
  const claimTokens = extractMatchTokens(params.claim.claim);

  for (const ref of params.paperContext.evidenceRefs) {
    if (ref.kind === 'search' && !allowSearch) continue;
    const score = computeSourceScore({
      claim: params.claim,
      claimTokens,
      text: `${ref.title} ${ref.summary}`,
      sceneSection: ref.sceneSection,
      kind: ref.kind === 'search' ? 'search' : 'paper',
      hasLocator: ref.page != null || Boolean(ref.url) || Boolean(ref.id),
    });
    if (score <= 0) continue;
    ranked.push({
      kind: ref.kind === 'search' ? 'search' : 'paper',
      title: ref.title,
      summary: ref.summary,
      page: ref.page,
      url: ref.url,
      evidenceRefId: ref.id,
      paperInputId: ref.paperInputId,
      paperTitle: ref.paperTitle,
      score,
      sceneSection: ref.sceneSection,
    });
  }

  params.paperContext.keyFormulas.forEach((formula, index) => {
    const title = formula.description || `Formula ${index + 1}`;
    const summary = formula.latex ? `${title}: ${formula.latex}` : title;
    const score = computeSourceScore({
      claim: params.claim,
      claimTokens,
      text: summary,
      sceneSection: 'formula_or_reasoning',
      kind: 'paper',
      hasLocator: formula.page != null,
    });
    if (score <= 0) return;
    ranked.push({
      kind: 'paper',
      title,
      summary,
      page: formula.page,
      paperTitle: paperContextLabel(params.paperContext),
      score,
      sceneSection: 'formula_or_reasoning',
    });
  });

  params.paperContext.tablesAndFigures.forEach((item, index) => {
    const title = item.label || `${item.kind} ${index + 1}`;
    const score = computeSourceScore({
      claim: params.claim,
      claimTokens,
      text: `${title} ${item.summary}`,
      sceneSection: item.kind === 'figure' || item.kind === 'table' ? 'experiment' : undefined,
      kind: 'paper',
      hasLocator: item.page != null,
    });
    if (score <= 0) return;
    ranked.push({
      kind: 'paper',
      title,
      summary: item.summary,
      page: item.page,
      paperTitle: paperContextLabel(params.paperContext),
      score,
      sceneSection: item.kind === 'figure' || item.kind === 'table' ? 'experiment' : undefined,
    });
  });

  if (params.paperContext.kind === 'single' && params.paperContext.sourceSnapshot) {
    params.paperContext.sourceSnapshot.layout.forEach((item, index) => {
      const score = computeSourceScore({
        claim: params.claim,
        claimTokens,
        text: item.content,
        sceneSection: mapLayoutTypeToSection(item.type),
        kind: 'paper',
        hasLocator: item.page != null,
      });
      if (score <= 0) return;
      ranked.push({
        kind: 'paper',
        title: `Page ${item.page} ${item.type} ${index + 1}`,
        summary: item.content,
        page: item.page,
        paperTitle: paperContextLabel(params.paperContext),
        score,
        sceneSection: mapLayoutTypeToSection(item.type),
      });
    });

    splitSentences(params.paperContext.sourceSnapshot.textExcerpt)
      .slice(0, 24)
      .forEach((sentence, index) => {
        const score = computeSourceScore({
          claim: params.claim,
          claimTokens,
          text: sentence,
          sceneSection: params.claim.sceneSection,
          kind: 'paper',
          hasLocator: false,
        });
        if (score <= 0) return;
        ranked.push({
          kind: 'paper',
          title: `Excerpt ${index + 1}`,
          summary: sentence,
          paperTitle: paperContextLabel(params.paperContext),
          score,
          sceneSection: params.claim.sceneSection,
        });
      });
  }

  if (params.paperContext.kind === 'compare') {
    params.paperContext.papers.forEach((paper) => {
      if (!paper.sourceSnapshot) return;

      paper.sourceSnapshot.layout.forEach((item, index) => {
        const score = computeSourceScore({
          claim: params.claim,
          claimTokens,
          text: item.content,
          sceneSection: mapLayoutTypeToSection(item.type),
          kind: 'paper',
          hasLocator: item.page != null,
        });
        if (score <= 0) return;
        ranked.push({
          kind: 'paper',
          title: `${paper.title} - Page ${item.page} ${item.type} ${index + 1}`,
          summary: item.content,
          page: item.page,
          paperInputId: paper.id,
          paperTitle: paper.title,
          score,
          sceneSection: mapLayoutTypeToSection(item.type),
        });
      });
    });
  }

  if (allowSearch) {
    (params.researchSources || []).forEach((source) => {
      const summary = cleanInline(source.summary) || cleanInline(source.title);
      const score = computeSourceScore({
        claim: params.claim,
        claimTokens,
        text: `${source.title} ${summary}`,
        sceneSection: params.claim.sceneSection,
        kind: 'search',
        hasLocator: Boolean(source.url),
      });
      if (score <= 0) return;
      ranked.push({
        kind: 'search',
        title: cleanInline(source.title) || source.url,
        summary,
        url: source.url,
        score,
      });
    });
  }

  const sortedSources = dedupeSources(ranked).sort((left, right) => right.score - left.score);
  const prioritizedSources =
    params.paperContext.kind === 'compare'
      ? prioritizeCompareSources(sortedSources)
      : sortedSources;

  return prioritizedSources
    .slice(0, MAX_CLAIM_SOURCES)
    .map(({ score: _score, sceneSection: _sceneSection, ...source }) => source);
}

export function buildHeuristicClaimVerification(params: {
  claim: PaperClaimCandidate;
  sources: ClaimVerificationSource[];
  mode: ClaimVerificationMode;
  language: Language;
  selection?: ResearchTaskSelection;
}): PaperClaimVerification {
  const hasStrongPaperEvidence = params.sources.some(
    (source) => source.kind === 'paper' && (source.page != null || Boolean(source.evidenceRefId)),
  );
  const hasStrongSearchEvidence = params.sources.some(
    (source) => source.kind === 'search' && Boolean(source.url),
  );
  const hasAnyEvidence = params.sources.length > 0;

  let status: ClaimVerificationStatus = 'not_found';
  if (hasStrongPaperEvidence || hasStrongSearchEvidence) {
    status = 'verified';
  } else if (hasAnyEvidence) {
    status = 'needs_review';
  }

  const rationale =
    status === 'verified'
      ? localize(
          params.language,
          '已找到可指向页码、图表、公式或明确来源的证据。',
          'Matched evidence includes a page, figure/table, formula, or explicit source.',
        )
      : status === 'needs_review'
        ? localize(
            params.language,
            '找到了弱相关线索，但还不足以支撑这条断言。',
            'Matched evidence is only weakly related and does not fully support the claim.',
          )
        : localize(
            params.language,
            '当前没有找到可用于支撑这条断言的证据。',
            'No usable supporting evidence was found for this claim.',
          );

  return {
    id: params.claim.id,
    claim: params.claim.claim,
    sceneSection: params.claim.sceneSection,
    status,
    rationale,
    evidenceRefIds: dedupeStrings(
      params.sources.map((source) => source.evidenceRefId).filter((value): value is string => Boolean(value)),
    ),
    sources: params.sources,
    paperInputIds: dedupeStrings([
      ...(params.selection?.paperInputId ? [params.selection.paperInputId] : []),
      ...params.sources
        .map((source) => source.paperInputId)
        .filter((value): value is string => Boolean(value)),
    ]),
    targetEvidenceRefIds: dedupeStrings(params.selection?.evidenceRefIds || []),
    selectedSourceIndices: params.sources
      .slice(0, Math.min(params.sources.length, 3))
      .map((_source, index) => index),
    selectionLabel: params.selection?.selectionLabel,
    mode: params.mode,
    updatedAt: Date.now(),
  };
}

export function mergeClaimVerificationPasses(params: {
  localResults: PaperClaimVerification[];
  supplementedResults: PaperClaimVerification[];
  language: Language;
}): PaperClaimVerification[] {
  const supplementedById = new Map(
    params.supplementedResults.map((result) => [result.id, result] as const),
  );

  return params.localResults.map((localResult) => {
    const supplemented = supplementedById.get(localResult.id);
    if (!supplemented) return localResult;
    if (supplemented.status === localResult.status) {
      return {
        ...supplemented,
        evidenceRefIds: dedupeStrings([
          ...localResult.evidenceRefIds,
          ...supplemented.evidenceRefIds,
        ]),
        sources: dedupeVerificationSources([...localResult.sources, ...supplemented.sources]),
        paperInputIds: dedupeStrings([
          ...(localResult.paperInputIds || []),
          ...(supplemented.paperInputIds || []),
        ]),
        targetEvidenceRefIds: dedupeStrings([
          ...(localResult.targetEvidenceRefIds || []),
          ...(supplemented.targetEvidenceRefIds || []),
        ]),
        selectionLabel: supplemented.selectionLabel || localResult.selectionLabel,
        updatedAt: Date.now(),
      };
    }

    return {
      ...supplemented,
      status: 'needs_review',
      rationale: localize(
        params.language,
        `${supplemented.rationale} 本地材料与网页补充来源给出了不一致的信号，请人工复核。`,
        `${supplemented.rationale} Local paper evidence and supplemental web sources disagree, so this claim should be reviewed manually.`,
      ),
      evidenceRefIds: dedupeStrings([
        ...localResult.evidenceRefIds,
        ...supplemented.evidenceRefIds,
      ]),
      sources: dedupeVerificationSources([...localResult.sources, ...supplemented.sources]),
      paperInputIds: dedupeStrings([
        ...(localResult.paperInputIds || []),
        ...(supplemented.paperInputIds || []),
      ]),
      targetEvidenceRefIds: dedupeStrings([
        ...(localResult.targetEvidenceRefIds || []),
        ...(supplemented.targetEvidenceRefIds || []),
      ]),
      selectionLabel: supplemented.selectionLabel || localResult.selectionLabel,
      mode: 'local+web',
      updatedAt: Date.now(),
    };
  });
}

export function mergePaperClaimVerifications(
  existing: PaperClaimVerification[],
  updates: PaperClaimVerification[],
): PaperClaimVerification[] {
  const updatesById = new Map(updates.map((item) => [item.id, item] as const));
  const merged = existing.map((item) => updatesById.get(item.id) || item);

  for (const update of updates) {
    if (!merged.some((item) => item.id === update.id)) {
      merged.push(update);
    }
  }

  return merged;
}

function dedupeClaims(
  candidates: Array<PaperClaimCandidate | null>,
  language: Language,
): PaperClaimCandidate[] {
  const seen = new Set<string>();
  const result: PaperClaimCandidate[] = [];

  for (const candidate of candidates) {
    if (!candidate?.claim) continue;
    const claim = ensureTerminalPunctuation(cleanInline(candidate.claim), language);
    if (!claim) continue;
    const key = `${candidate.sceneSection}:${claim.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      ...candidate,
      claim,
    });
  }

  return result;
}

function dedupeSources(sources: RankedVerificationSource[]): RankedVerificationSource[] {
  const bestByKey = new Map<string, RankedVerificationSource>();

  for (const source of sources) {
    const key = [
      source.kind,
      source.title.toLowerCase(),
      source.summary.toLowerCase(),
      source.page || '',
      source.url || '',
      source.evidenceRefId || '',
      source.paperInputId || '',
      source.paperTitle || '',
    ].join('|');
    const existing = bestByKey.get(key);
    if (!existing || source.score > existing.score) {
      bestByKey.set(key, source);
    }
  }

  return [...bestByKey.values()];
}

function dedupeVerificationSources(sources: ClaimVerificationSource[]): ClaimVerificationSource[] {
  const seen = new Set<string>();
  const result: ClaimVerificationSource[] = [];

  for (const source of sources) {
    const key = [
      source.kind,
      source.title.toLowerCase(),
      source.summary.toLowerCase(),
      source.page || '',
      source.url || '',
      source.evidenceRefId || '',
      source.paperInputId || '',
      source.paperTitle || '',
    ].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(source);
  }

  return result;
}

function dedupeStrings(items: string[]): string[] {
  return [...new Set(items.filter(Boolean))];
}

function computeSourceScore(params: {
  claim: PaperClaimCandidate;
  claimTokens: string[];
  text: string;
  sceneSection?: PaperSection;
  kind: 'paper' | 'search';
  hasLocator: boolean;
}): number {
  const normalizedText = normalizeForMatch(params.text);
  const normalizedClaim = normalizeForMatch(params.claim.claim);
  if (!normalizedText) return 0;

  let matchScore = 0;
  for (const token of params.claimTokens) {
    if (normalizedText.includes(token)) {
      matchScore += token.length >= 6 ? 3 : 2;
    }
  }

  if (normalizedClaim && normalizedText.includes(normalizedClaim.slice(0, 24))) {
    matchScore += 3;
  }

  if (matchScore === 0) {
    return 0;
  }

  let score = matchScore;
  if (params.sceneSection === params.claim.sceneSection) score += 4;
  if (
    params.claim.sceneSection === 'experiment' &&
    params.sceneSection === 'formula_or_reasoning'
  ) {
    score += 1;
  }

  if (params.hasLocator) score += 2;
  if (params.kind === 'search') score += 1;
  return score;
}

function extractMatchTokens(text: string): string[] {
  const normalized = normalizeForMatch(text);
  const asciiTokens = normalized.match(/[a-z0-9]{4,}/g) || [];
  const cjkTokens = normalized.match(/[\u4e00-\u9fff]{2,}/g) || [];
  return [...new Set([...asciiTokens, ...cjkTokens])].slice(0, 12);
}

function splitSentences(text: string): string[] {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .split(/(?<=[。！？.!?])\s+/u)
    .map((sentence) => cleanInline(sentence))
    .filter(Boolean);
}

function cleanInline(text: string | undefined | null): string {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .replace(/^[-*•\d.)\s]+/, '')
    .trim();
}

function normalizeForMatch(text: string): string {
  return cleanInline(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s\u4e00-\u9fff]/gu, ' ');
}

function localize(language: Language, zh: string, en: string): string {
  return language === 'zh-CN' ? zh : en;
}

function prioritizeCompareSources(
  sources: RankedVerificationSource[],
): RankedVerificationSource[] {
  const selected: RankedVerificationSource[] = [];
  const seen = new Set<string>();
  const paperIds = new Set(
    sources
      .map((source) => source.paperInputId)
      .filter((paperInputId): paperInputId is string => Boolean(paperInputId)),
  );

  for (const source of sources) {
    if (!source.paperInputId) continue;
    if (!paperIds.has(source.paperInputId)) continue;
    if (seen.has(source.paperInputId)) continue;
    selected.push(source);
    seen.add(source.paperInputId);
  }

  for (const source of sources) {
    const key = [
      source.kind,
      source.title,
      source.summary,
      source.page || '',
      source.url || '',
      source.evidenceRefId || '',
      source.paperInputId || '',
    ].join('|');
    if (selected.some((item) => {
      const itemKey = [
        item.kind,
        item.title,
        item.summary,
        item.page || '',
        item.url || '',
        item.evidenceRefId || '',
        item.paperInputId || '',
      ].join('|');
      return itemKey === key;
    })) {
      continue;
    }
    selected.push(source);
  }

  return selected;
}

function buildCompareClaimCandidates(
  paperContext: ComparePaperContext,
  language: Language,
): PaperClaimCandidate[] {
  const candidates: Array<PaperClaimCandidate | null> = [];

  candidates.push({
    id: 'compare_shared_question',
    claim: cleanInline(paperContext.sharedQuestion),
    sceneSection: 'overview',
  });

  paperContext.comparisonMatrix
    .filter(
      (row) =>
        row.dimension === 'problem' ||
        row.dimension === 'assumption' ||
        row.dimension === 'method' ||
        row.dimension === 'evidence' ||
        row.dimension === 'fit',
    )
    .slice(0, 5)
    .forEach((row, index) => {
      candidates.push({
        id: `compare_matrix_${index + 1}`,
        claim: cleanInline(
          `${row.label}: ${row.summary} ${row.entries
            .map((entry) => `${entry.paperTitle}: ${entry.value}`)
            .join(' ')}`,
        ),
        sceneSection:
          row.dimension === 'problem' || row.dimension === 'assumption'
            ? 'problem'
            : row.dimension === 'method'
              ? 'method'
              : row.dimension === 'evidence'
                ? 'experiment'
                : 'limitations',
      });
    });

  paperContext.papers
    .flatMap((paper) =>
      paper.keyFormulas.map((formula) =>
        cleanInline([formula.description, formula.latex].filter(Boolean).join(': ')),
      ),
    )
    .filter(Boolean)
    .slice(0, 2)
    .forEach((claim, index) => {
      candidates.push({
        id: `compare_formula_${index + 1}`,
        claim,
        sceneSection: 'formula_or_reasoning',
      });
    });

  paperContext.papers.slice(0, 2).forEach((paper, index) => {
    if (paper.limitations[0]) {
      candidates.push({
        id: `compare_limitation_${index + 1}`,
        claim: cleanInline(`${paper.title}: ${paper.limitations[0]}`),
        sceneSection: 'limitations',
      });
    }
  });

  return dedupeClaims(candidates, language).slice(0, MAX_AUTO_CLAIMS);
}

function paperContextLabel(paperContext: PaperContext): string | undefined {
  if (paperContext.kind === 'compare') {
    return undefined;
  }

  return undefined;
}

function ensureTerminalPunctuation(text: string, language: Language): string {
  if (!text) return text;
  if (/[。！？.!?]$/.test(text)) return text;
  return `${text}${language === 'zh-CN' ? '。' : '.'}`;
}

function mapLayoutTypeToSection(
  type: NonNullable<SinglePaperContext['sourceSnapshot']>['layout'][number]['type'],
): PaperSection | undefined {
  switch (type) {
    case 'formula':
      return 'formula_or_reasoning';
    case 'table':
    case 'image':
      return 'experiment';
    case 'title':
    case 'text':
      return undefined;
  }
}
