import { callLLM } from '../../ai/llm.ts';
import { parseJsonResponse } from '../../generation/json-repair.ts';
import {
  buildHeuristicClaimVerification,
  canUseWebVerification,
  collectClaimVerificationSources,
  mergeClaimVerificationPasses,
} from '../../generation/citation-verify.ts';
import { createLogger } from '../../logger.ts';
import { buildClaimVerifyArtifact } from '../artifact-builders.ts';
import { filterVerificationSourcesForSelection } from '../workspace.ts';
import type {
  ClaimVerificationMode,
  ClaimVerificationSource,
  ClaimVerificationStatus,
  PaperClaimCandidate,
  PaperClaimVerification,
  PaperContext,
  ResearchArtifact,
  ResearchSourceSummary,
  ResearchTaskSelection,
  ToolPolicy,
} from '../../types/generation.ts';

const log = createLogger('ResearchClaimVerify');

type Language = 'zh-CN' | 'en-US';

interface ParsedLLMResult {
  results?: Array<{
    id?: string;
    status?: ClaimVerificationStatus;
    rationale?: string;
    selectedSourceIndices?: number[];
    selectedEvidenceRefIds?: string[];
  }>;
}

export interface RunClaimVerifyTaskParams {
  language: Language;
  paperContext: PaperContext;
  claims: PaperClaimCandidate[];
  strategy?: ClaimVerificationMode;
  toolPolicy?: Partial<ToolPolicy>;
  researchSources?: ResearchSourceSummary[];
  selection?: ResearchTaskSelection;
  model: Parameters<typeof callLLM>[0]['model'];
  modelString: string;
  maxOutputTokens?: number;
}

export interface RunClaimVerifyTaskResult {
  artifact: ResearchArtifact;
  claimVerifications: PaperClaimVerification[];
  usedWebSources: ResearchSourceSummary[];
  warnings: string[];
}

export async function runClaimVerifyTask(
  params: RunClaimVerifyTaskParams,
): Promise<RunClaimVerifyTaskResult> {
  const strategy: ClaimVerificationMode = params.strategy === 'local+web' ? 'local+web' : 'local';
  const warnings: string[] = [];

  const localResults = await runVerificationPass({
    language: params.language,
    claims: params.claims,
    paperContext: params.paperContext,
    strategy: 'local',
    selection: params.selection,
    model: params.model,
    modelString: params.modelString,
    maxOutputTokens: params.maxOutputTokens,
  });

  let claimVerifications = localResults;
  let usedWebSources: ResearchSourceSummary[] = [];

  if (strategy === 'local+web') {
    const canUseWeb = canUseWebVerification({
      strategy,
      toolPolicy: params.toolPolicy,
      researchSources: params.researchSources,
    });

    if (canUseWeb) {
      const supplementedResults = await runVerificationPass({
        language: params.language,
        claims: params.claims,
        paperContext: params.paperContext,
        strategy: 'local+web',
        researchSources: params.researchSources,
        selection: params.selection,
        model: params.model,
        modelString: params.modelString,
        maxOutputTokens: params.maxOutputTokens,
      });

      claimVerifications = mergeClaimVerificationPasses({
        localResults,
        supplementedResults,
        language: params.language,
      });
      usedWebSources = params.researchSources || [];
    } else {
      warnings.push(
        params.language === 'zh-CN'
          ? '当前未启用网页补充核验；已保留本地核验结果。'
          : 'Web supplementation is not enabled for this request; only local verification was used.',
      );
    }
  }

  const artifact = buildClaimVerifyArtifact({
    language: params.language,
    claimVerifications,
    usedWebSources,
    warnings,
  });

  return {
    artifact,
    claimVerifications,
    usedWebSources,
    warnings,
  };
}

async function runVerificationPass(params: {
  language: Language;
  claims: PaperClaimCandidate[];
  paperContext: PaperContext;
  strategy: ClaimVerificationMode;
  researchSources?: ResearchSourceSummary[];
  selection?: ResearchTaskSelection;
  model: Parameters<typeof callLLM>[0]['model'];
  modelString: string;
  maxOutputTokens?: number;
}): Promise<PaperClaimVerification[]> {
  const claimInputs = params.claims.map((claim) => {
    const sources = filterVerificationSourcesForSelection(
      collectClaimVerificationSources({
        claim,
        paperContext: params.paperContext,
        strategy: params.strategy,
        researchSources: params.researchSources,
      }),
      params.selection,
    );
    const heuristic = buildHeuristicClaimVerification({
      claim,
      sources,
      mode: params.strategy,
      language: params.language,
      selection: params.selection,
    });
    return {
      claim,
      sources,
      heuristic,
    };
  });

  if (claimInputs.length === 0) {
    return [];
  }

  try {
    const result = await callLLM(
      {
        model: params.model,
        system: buildSystemPrompt(params.language),
        prompt: buildUserPrompt(params.language, params.strategy, claimInputs),
        maxOutputTokens: params.maxOutputTokens,
      },
      `research:claim-verify:${params.strategy}`,
    );

    const parsed = parseJsonResponse<ParsedLLMResult>(result.text);
    return mapVerificationResults({
      parsed,
      claimInputs,
      strategy: params.strategy,
      language: params.language,
      selection: params.selection,
    });
  } catch (error) {
    log.warn(
      `[claim-verify] Falling back to heuristic results for ${params.strategy} [model=${params.modelString}]`,
      error,
    );
    return claimInputs.map((input) => input.heuristic);
  }
}

function mapVerificationResults(params: {
  parsed: ParsedLLMResult | null;
  claimInputs: Array<{
    claim: PaperClaimCandidate;
    sources: ClaimVerificationSource[];
    heuristic: PaperClaimVerification;
  }>;
  strategy: ClaimVerificationMode;
  language: Language;
  selection?: ResearchTaskSelection;
}): PaperClaimVerification[] {
  const parsedById = new Map(
    (params.parsed?.results || [])
      .filter((item) => item?.id)
      .map((item) => [String(item.id), item] as const),
  );

  return params.claimInputs.map(({ claim, sources, heuristic }) => {
    const parsed = parsedById.get(claim.id);
    if (!parsed || !isValidStatus(parsed.status)) {
      return heuristic;
    }

    const selectedSourceIndices = dedupeNumberIndices(
      (parsed.selectedSourceIndices || []).filter(
        (index) => Number.isInteger(index) && index >= 0 && index < sources.length,
      ),
    );
    const selectedSources = dedupeVerificationSources(
      selectedSourceIndices
        .map((index) => sources[index])
        .filter((source): source is ClaimVerificationSource => Boolean(source)),
    );
    const fallbackSources = selectedSources.length > 0 ? selectedSources : sources.slice(0, 3);
    const fallbackSourceIndices =
      selectedSourceIndices.length > 0
        ? selectedSourceIndices
        : dedupeNumberIndices(
            fallbackSources
              .map((source) => sources.indexOf(source))
              .filter((index) => index >= 0),
          );
    const status =
      parsed.status === 'verified' && !hasStrongEvidence(fallbackSources)
        ? 'needs_review'
        : parsed.status;
    const evidenceRefIds = dedupeStrings([
      ...fallbackSources
        .map((source) => source.evidenceRefId)
        .filter((value): value is string => Boolean(value)),
      ...((parsed.selectedEvidenceRefIds || []).filter(Boolean) as string[]),
    ]);

    return {
      ...heuristic,
      status,
      rationale: cleanInline(parsed.rationale) || heuristic.rationale,
      evidenceRefIds,
      sources: fallbackSources,
      paperInputIds: dedupeStrings([
        ...(heuristic.paperInputIds || []),
        ...fallbackSources
          .map((source) => source.paperInputId)
          .filter((value): value is string => Boolean(value)),
      ]),
      targetEvidenceRefIds: dedupeStrings([
        ...(heuristic.targetEvidenceRefIds || []),
        ...((params.selection?.evidenceRefIds || []).filter(Boolean) as string[]),
      ]),
      selectedSourceIndices: fallbackSourceIndices,
      selectionLabel: heuristic.selectionLabel,
      mode: params.strategy,
      updatedAt: Date.now(),
    };
  });
}

function buildSystemPrompt(language: Language): string {
  if (language === 'zh-CN') {
    return [
      '你是一名严谨的论文断言核验助手。',
      '请严格依据给定的候选证据判断每条 claim 的状态。',
      '只有当候选证据里存在可指向页码、图表、公式或明确来源时，才能返回 verified。',
      '如果只有弱相关线索，返回 needs_review；如果没有可用证据，返回 not_found。',
      '不要编造新的来源、页码、evidenceRefId 或 source index。',
      '只返回 JSON，不要带 markdown。',
    ].join('\n');
  }

  return [
    'You are a strict claim-verification assistant for paper walkthroughs.',
    'Judge each claim only against the provided candidate evidence.',
    'Return verified only when the selected evidence has a page, figure/table, formula, or explicit source locator.',
    'Return needs_review for weak or partial evidence, and not_found when no usable evidence exists.',
    'Do not invent new sources, page numbers, evidenceRefIds, or source indexes.',
    'Return JSON only.',
  ].join('\n');
}

function buildUserPrompt(
  language: Language,
  strategy: ClaimVerificationMode,
  claimInputs: Array<{
    claim: PaperClaimCandidate;
    sources: ClaimVerificationSource[];
    heuristic: PaperClaimVerification;
  }>,
): string {
  const header =
    language === 'zh-CN'
      ? [
          `核验模式：${strategy === 'local+web' ? '本地证据 + 补充网页来源' : '仅本地证据'}`,
          '请返回 JSON: {"results":[{"id":"...","status":"verified|needs_review|not_found","rationale":"...","selectedSourceIndices":[0],"selectedEvidenceRefIds":["..."]}]}。',
        ]
      : [
          `Verification mode: ${strategy === 'local+web' ? 'local evidence + supplemental web sources' : 'local evidence only'}`,
          'Return JSON: {"results":[{"id":"...","status":"verified|needs_review|not_found","rationale":"...","selectedSourceIndices":[0],"selectedEvidenceRefIds":["..."]}]}',
        ];

  const blocks = claimInputs.map((input, claimIndex) => {
    const sourceLines =
      input.sources.length > 0
        ? input.sources
            .map((source, index) => {
              const locator = [
                source.page != null ? `page=${source.page}` : null,
                source.url ? `url=${source.url}` : null,
                source.evidenceRefId ? `evidenceRefId=${source.evidenceRefId}` : null,
                source.paperTitle ? `paper=${source.paperTitle}` : null,
              ]
                .filter(Boolean)
                .join(', ');
              return `${index}. [${source.kind}] ${source.title}${locator ? ` (${locator})` : ''}\n${source.summary}`;
            })
            .join('\n\n')
        : language === 'zh-CN'
          ? '  [none] 没有候选证据'
          : '  [none] no candidate evidence';

    return [
      `# Claim ${claimIndex + 1}`,
      `id=${input.claim.id}`,
      `section=${input.claim.sceneSection}`,
      `claim=${input.claim.claim}`,
      language === 'zh-CN' ? `启发式结果=${input.heuristic.status}` : `heuristic=${input.heuristic.status}`,
      '',
      sourceLines,
    ].join('\n');
  });

  return [...header, '', ...blocks].join('\n\n');
}

function hasStrongEvidence(sources: ClaimVerificationSource[]): boolean {
  return sources.some(
    (source) => source.page != null || Boolean(source.url) || Boolean(source.evidenceRefId),
  );
}

function dedupeVerificationSources(
  sources: ClaimVerificationSource[],
): ClaimVerificationSource[] {
  const seen = new Set<string>();
  const result: ClaimVerificationSource[] = [];

  for (const source of sources) {
    const key = [
      source.kind,
      source.title,
      source.summary,
      source.page ?? '',
      source.url ?? '',
      source.evidenceRefId ?? '',
      source.paperInputId ?? '',
      source.paperTitle ?? '',
    ].join('::');

    if (seen.has(key)) continue;
    seen.add(key);
    result.push(source);
  }

  return result;
}

function dedupeStrings(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function dedupeNumberIndices(values: number[]): number[] {
  return [...new Set(values)];
}

function cleanInline(text: string | undefined): string {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function isValidStatus(status: string | undefined): status is ClaimVerificationStatus {
  return status === 'verified' || status === 'needs_review' || status === 'not_found';
}
