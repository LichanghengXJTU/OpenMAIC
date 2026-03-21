import { Buffer } from 'node:buffer';
import OpenAI, { toFile } from 'openai';
import { nanoid } from 'nanoid';
import { parseModelString } from '@/lib/ai/providers';
import { createLogger } from '@/lib/logger';
import { resolveApiKey, resolveBaseUrl } from '@/lib/server/provider-config';
import { parseJsonResponse } from '../generation/json-repair.ts';
import { buildPaperClaimCandidates } from '../generation/citation-verify.ts';
import { buildClaimVerifyArtifact } from './artifact-builders.ts';
import { readKnowledgeBaseBySignature, writeKnowledgeBaseBySignature } from './knowledge-base-store.ts';
import { upsertResearchArtifact } from './artifacts.ts';
import type {
  ClaimVerificationStatus,
  ComparePaperContext,
  PaperClaimVerification,
  PaperEvidenceRef,
  PaperSection,
  ResearchArtifact,
  ResearchJob,
  ResearchKnowledgeBase,
  ResearchKnowledgeBaseFile,
  ResearchTaskSelection,
  ResearchWorkflowPlan,
  ResearchWorkflowRun,
  ResearchWorkspace,
  ResearchWorkspacePatch,
  ToolPolicy,
} from '../types/generation.ts';
import type {
  Response,
  ResponseFileSearchToolCall,
} from 'openai/resources/responses/responses';

const log = createLogger('ResearchOpenAIResponses');
const POLL_INTERVAL_MS = 1800;
const MAX_FILE_TEXT_CHARS = 120_000;
const MAX_FILE_SEARCH_RESULTS = 8;

type Language = 'zh-CN' | 'en-US';

interface CompareBootstrapResponse {
  comparisonMatrix?: Array<{
    id?: string;
    summary?: string;
    entries?: Array<{
      paperInputId?: string;
      value?: string;
    }>;
  }>;
  discussionPrompts?: string[];
  readingChecklist?: string[];
  claimVerifications?: Array<{
    id?: string;
    claim?: string;
    sceneSection?: PaperSection;
    status?: ClaimVerificationStatus;
    rationale?: string;
    selectedSourceIndices?: number[];
    paperInputIds?: string[];
  }>;
}

export interface OpenAIResearchClientConfig {
  apiKey: string;
  baseURL?: string;
  model: string;
}

export interface OpenAICompareBootstrapResult {
  artifact: ResearchArtifact;
  knowledgeBase: ResearchKnowledgeBase;
  taskRuns: ResearchWorkflowRun[];
  workspacePatch: ResearchWorkspacePatch;
  responseId?: string;
  resultSummary: string;
}

export function resolveOpenAIResearchClientConfig(
  headers: Headers,
): OpenAIResearchClientConfig | null {
  const modelString = headers.get('x-model') || process.env.DEFAULT_MODEL || 'openai:gpt-5-mini';
  const { providerId, modelId } = parseModelString(modelString);
  const requestUsesOpenAI = providerId === 'openai';
  const apiKey = requestUsesOpenAI
    ? resolveApiKey('openai', headers.get('x-api-key') || '')
    : resolveApiKey('openai');
  const baseURL = requestUsesOpenAI
    ? headers.get('x-base-url') || resolveBaseUrl('openai')
    : resolveBaseUrl('openai');

  if (!apiKey) {
    return null;
  }

  return {
    apiKey,
    baseURL: cleanInline(baseURL) || undefined,
    model: requestUsesOpenAI ? modelId : 'gpt-5-mini',
  };
}

export async function runOpenAICompareBootstrap(params: {
  language: Language;
  workspace: ResearchWorkspace;
  toolPolicy?: Partial<ToolPolicy>;
  plan: ResearchWorkflowPlan;
  config: OpenAIResearchClientConfig;
  query?: string;
  background?: boolean;
  maxOutputTokens?: number;
  onProgress?: (params: {
    message: string;
    phase?: string;
    responseId?: string;
    canCancel?: boolean;
  }) => Promise<void> | void;
}): Promise<OpenAICompareBootstrapResult> {
  const compareContext = params.workspace.paperContext;
  if (!compareContext || compareContext.kind !== 'compare') {
    throw new Error('OpenAI compare bootstrap requires a compare paper context');
  }

  const client = new OpenAI({
    apiKey: params.config.apiKey,
    ...(params.config.baseURL ? { baseURL: params.config.baseURL } : {}),
  });
  const contextSignature = cleanInline(params.workspace.contextSignature);
  if (!contextSignature) {
    throw new Error('contextSignature is required for OpenAI compare bootstrap');
  }

  await params.onProgress?.({
    phase: 'knowledge_base',
    message:
      params.language === 'zh-CN'
        ? '正在准备多论文知识库...'
        : 'Preparing the multi-paper knowledge base...',
  });
  const knowledgeBase = await ensureOpenAIKnowledgeBase({
    client,
    compareContext,
    paperInputs: params.workspace.paperInputs,
    contextSignature,
  });

  const claimCandidates =
    params.workspace.claimCandidates && params.workspace.claimCandidates.length > 0
      ? params.workspace.claimCandidates
      : buildPaperClaimCandidates(compareContext, params.language);

  await params.onProgress?.({
    phase: 'dispatch',
    message:
      params.language === 'zh-CN'
        ? '正在提交 compare bootstrap 到 OpenAI Responses...'
        : 'Submitting compare bootstrap to OpenAI Responses...',
  });
  let response = await client.responses.create({
    model: params.config.model,
    background: Boolean(params.background),
    include: ['file_search_call.results'],
    max_output_tokens: params.maxOutputTokens || 4096,
    parallel_tool_calls: false,
    metadata: {
      openmaic_intent: params.plan.intent,
      openmaic_signature: contextSignature,
      openmaic_mode: 'compare_bootstrap',
    },
    tools: [
      {
        type: 'file_search',
        vector_store_ids: [knowledgeBase.vectorStoreId as string],
        max_num_results: MAX_FILE_SEARCH_RESULTS,
      },
    ],
    instructions: buildCompareBootstrapInstructions(params.language),
    input: [
      {
        role: 'user',
        content: buildCompareBootstrapPrompt({
          language: params.language,
          query: params.query,
          compareContext,
          claimCandidates,
        }),
      },
    ],
  });

  await params.onProgress?.({
    phase: 'waiting',
    responseId: response.id,
    canCancel: true,
    message:
      params.language === 'zh-CN'
        ? '正在等待 OpenAI compare bootstrap 完成...'
        : 'Waiting for the OpenAI compare bootstrap to finish...',
  });

  if (params.background) {
    while (response.status === 'queued' || response.status === 'in_progress') {
      await sleep(POLL_INTERVAL_MS);
      response = await client.responses.retrieve(response.id);
      await params.onProgress?.({
        phase: 'waiting',
        responseId: response.id,
        canCancel: true,
        message:
          params.language === 'zh-CN'
            ? `OpenAI compare bootstrap 运行中：${response.status}`
            : `OpenAI compare bootstrap is ${response.status}`,
      });
    }
  }

  if (response.status !== 'completed') {
    throw new Error(
      response.error?.message ||
        response.incomplete_details?.reason ||
        `OpenAI response ended with status=${response.status}`,
    );
  }

  await params.onProgress?.({
    phase: 'mapping',
    responseId: response.id,
    canCancel: false,
    message:
      params.language === 'zh-CN'
        ? '正在把 File Search grounding 写回课堂上下文...'
        : 'Mapping File Search grounding back into the classroom context...',
  });

  const searchResults = extractFileSearchResults(response);
  const parsed = parseJsonResponse<CompareBootstrapResponse>(response.output_text);
  if (!parsed) {
    throw new Error('OpenAI compare bootstrap returned unparseable JSON');
  }

  const merged = mergeCompareBootstrapResult({
    language: params.language,
    compareContext,
    parsed,
    searchResults,
  });
  const artifact = buildClaimVerifyArtifact({
    language: params.language,
    claimVerifications: merged.claimVerifications,
    usedWebSources: [],
    warnings: merged.warnings,
  });
  const taskRuns = buildOpenAITaskRuns({
    plan: params.plan,
    artifact,
    language: params.language,
    warnings: merged.warnings,
  });
  const researchArtifacts = upsertResearchArtifact(
    params.workspace.researchArtifacts,
    artifact,
  );

  return {
    artifact,
    knowledgeBase,
    responseId: response.id,
    resultSummary: artifact.summary,
    taskRuns,
    workspacePatch: {
      paperContext: merged.paperContext,
      claimCandidates: buildPaperClaimCandidates(merged.paperContext, params.language),
      researchArtifacts,
      knowledgeBase,
    },
  };
}

async function ensureOpenAIKnowledgeBase(params: {
  client: OpenAI;
  compareContext: ComparePaperContext;
  paperInputs?: ResearchWorkspace['paperInputs'];
  contextSignature: string;
}): Promise<ResearchKnowledgeBase> {
  const existing = await readKnowledgeBaseBySignature(params.contextSignature);
  if (existing?.vectorStoreId) {
    try {
      const remote = await params.client.vectorStores.retrieve(existing.vectorStoreId);
      if (remote.status === 'completed') {
        return {
          ...existing,
          status: 'ready',
          updatedAt: Date.now(),
        };
      }
    } catch (error) {
      log.warn('cached knowledge base retrieval failed:', error);
    }
  }

  const eligibleInputs = (params.paperInputs || [])
    .filter((input) => cleanInline(input.parsedPdfText))
    .slice(0, 3);
  if (eligibleInputs.length < 2) {
    throw new Error('OpenAI compare bootstrap requires 2-3 parsed paper inputs');
  }

  const vectorStore = await params.client.vectorStores.create({
    name: `openmaic-compare-${params.contextSignature.slice(0, 12)}`,
    metadata: {
      session_signature: params.contextSignature.slice(0, 64),
      paper_count: String(eligibleInputs.length),
    },
  });

  const files: ResearchKnowledgeBaseFile[] = [];
  for (const input of eligibleInputs) {
    const filename = sanitizeFilename(input.title || input.pdfFileName || input.id || 'paper');
    const file = await toFile(
      Buffer.from((input.parsedPdfText || '').slice(0, MAX_FILE_TEXT_CHARS), 'utf-8'),
      `${filename}.txt`,
      { type: 'text/plain' },
    );
    const uploaded = await params.client.files.create({
      file,
      purpose: 'user_data',
    });
    const attributes = {
      paper_input_id: input.id,
      paper_title: input.title || filename,
      session_signature: params.contextSignature.slice(0, 64),
    } satisfies Record<string, string>;
    const attached = await params.client.vectorStores.files.createAndPoll(vectorStore.id, {
      file_id: uploaded.id,
      attributes,
    });

    files.push({
      fileId: uploaded.id,
      vectorStoreFileId: attached.id,
      filename: uploaded.filename,
      paperInputId: input.id,
      paperTitle: input.title,
      attributes,
    });
  }

  const knowledgeBase: ResearchKnowledgeBase = {
    provider: 'openai_file_search',
    status: 'ready',
    contextSignature: params.contextSignature,
    vectorStoreId: vectorStore.id,
    files,
    updatedAt: Date.now(),
  };
  await writeKnowledgeBaseBySignature(params.contextSignature, knowledgeBase);
  return knowledgeBase;
}

function buildCompareBootstrapInstructions(language: Language): string {
  return language === 'zh-CN'
    ? [
        '你是 OpenMAIC 的研究网关 compare bootstrap 模块。',
        '你会同时读取本地给出的多论文比较上下文，以及 OpenAI File Search 返回的检索结果。',
        '只返回 JSON，不要返回 Markdown，不要解释。',
        '比较矩阵必须保留给定的 row id，并尽量用检索证据补强 summary 和 per-paper value。',
        'claimVerifications 必须优先引用 selectedSourceIndices；证据不足时返回 needs_review，不要硬判 verified。',
      ].join('\n')
    : [
        'You are the OpenMAIC research-gateway compare bootstrap module.',
        'Use both the provided local multi-paper comparison context and the OpenAI File Search results.',
        'Return JSON only. No markdown and no explanation.',
        'Keep the provided comparison row ids and strengthen summaries/per-paper values with retrieved evidence.',
        'Claim verifications must rely on selectedSourceIndices when possible; use needs_review instead of over-claiming.',
      ].join('\n');
}

function buildCompareBootstrapPrompt(params: {
  language: Language;
  query?: string;
  compareContext: ComparePaperContext;
  claimCandidates: ResearchWorkspace['claimCandidates'];
}): string {
  const matrix = params.compareContext.comparisonMatrix
    .map((row) => ({
      id: row.id,
      label: row.label,
      summary: row.summary,
      entries: row.entries.map((entry) => ({
        paperInputId: entry.paperInputId,
        paperTitle: entry.paperTitle,
        value: entry.value,
      })),
    }));
  const claims = (params.claimCandidates || []).map((claim) => ({
    id: claim.id,
    claim: claim.claim,
    sceneSection: claim.sceneSection,
  }));

  const payload = {
    query: params.query || '',
    sharedQuestion: params.compareContext.sharedQuestion,
    papers: params.compareContext.papers.map((paper) => ({
      id: paper.id,
      title: paper.title,
      summary: paper.summary,
      contributions: paper.contributions.slice(0, 3),
      methodFlow: paper.methodFlow.slice(0, 3),
      limitations: paper.limitations.slice(0, 2),
    })),
    comparisonMatrix: matrix,
    claimCandidates: claims,
  };

  const contract = {
    comparisonMatrix: [
      {
        id: 'keep_existing_row_id',
        summary: 'updated matrix row summary',
        entries: [
          { paperInputId: 'paper_a', value: 'updated evidence-grounded value' },
          { paperInputId: 'paper_b', value: 'updated evidence-grounded value' },
        ],
      },
    ],
    discussionPrompts: ['3-6 prompts'],
    readingChecklist: ['3-6 checklist items'],
    claimVerifications: [
      {
        id: 'claim_id_from_input',
        claim: 'claim text',
        sceneSection: 'experiment',
        status: 'verified',
        rationale: 'why',
        selectedSourceIndices: [0, 1],
        paperInputIds: ['paper_a'],
      },
    ],
  };

  return [
    params.language === 'zh-CN'
      ? '请基于以下多论文比较上下文和 File Search 结果，返回 compare bootstrap JSON。'
      : 'Use the following multi-paper comparison context and File Search results to return the compare bootstrap JSON.',
    JSON.stringify(payload, null, 2),
    params.language === 'zh-CN'
      ? '严格按这个 JSON 结构返回：'
      : 'Return JSON matching this shape exactly:',
    JSON.stringify(contract, null, 2),
  ].join('\n\n');
}

function extractFileSearchResults(response: Response): ResponseFileSearchToolCall.Result[] {
  return response.output.flatMap((item) => {
    if (item.type !== 'file_search_call' || !item.results?.length) {
      return [];
    }
    return item.results;
  });
}

function mergeCompareBootstrapResult(params: {
  language: Language;
  compareContext: ComparePaperContext;
  parsed: CompareBootstrapResponse;
  searchResults: ResponseFileSearchToolCall.Result[];
}): {
  paperContext: ComparePaperContext;
  claimVerifications: PaperClaimVerification[];
  warnings: string[];
} {
  const warnings: string[] = [];
  const matrixById = new Map(
    (params.parsed.comparisonMatrix || [])
      .filter((row) => cleanInline(row.id))
      .map((row) => [row.id as string, row] as const),
  );
  const nextMatrix = params.compareContext.comparisonMatrix.map((row) => {
    const override = matrixById.get(row.id);
    if (!override) return row;

    const entryOverrides = new Map(
      (override.entries || [])
        .filter((entry) => cleanInline(entry.paperInputId))
        .map((entry) => [entry.paperInputId as string, cleanInline(entry.value)] as const),
    );
    return {
      ...row,
      summary: cleanInline(override.summary) || row.summary,
      entries: row.entries.map((entry) => ({
        ...entry,
        value: entryOverrides.get(entry.paperInputId) || entry.value,
      })),
    };
  });

  const evidenceRefByKey = new Map<string, PaperEvidenceRef>();
  const claimVerifications = (params.parsed.claimVerifications || []).flatMap((item, claimIndex) => {
    const claimId = cleanInline(item.id) || `claim_${claimIndex + 1}`;
    const claimText = cleanInline(item.claim);
    const rationale = cleanInline(item.rationale);
    const sceneSection = normalizePaperSection(item.sceneSection);
    if (!claimText || !sceneSection) {
      warnings.push(
        params.language === 'zh-CN'
          ? `OpenAI compare bootstrap 跳过了无法解析的断言条目：${claimId}`
          : `Skipped an unparseable compare-bootstrap claim item: ${claimId}`,
      );
      return [];
    }

    const selectedSourceIndices = dedupeNumberIndices(item.selectedSourceIndices || []);
    const sources = selectedSourceIndices.flatMap((sourceIndex, sourcePosition) => {
      const result = params.searchResults[sourceIndex];
      if (!result) return [];
      const evidenceRef = ensureRetrievalEvidenceRef({
        cache: evidenceRefByKey,
        claimId,
        sceneSection,
        result,
      });
      return [
        {
          kind: 'paper' as const,
          title:
            cleanInline(result.filename) ||
            evidenceRef.paperTitle ||
            evidenceRef.title,
          summary: evidenceRef.summary,
          evidenceRefId: evidenceRef.id,
          paperInputId: evidenceRef.paperInputId,
          paperTitle: evidenceRef.paperTitle,
          page: undefined,
          url: undefined,
        },
      ];
    });

    return [
      {
        id: claimId,
        claim: claimText,
        sceneSection,
        status: normalizeClaimStatus(item.status, sources.length),
        rationale:
          rationale ||
          (params.language === 'zh-CN'
            ? '由 OpenAI File Search compare bootstrap 生成。'
            : 'Generated by the OpenAI File Search compare bootstrap.'),
        evidenceRefIds: sources
          .map((source) => source.evidenceRefId)
          .filter((sourceId): sourceId is string => Boolean(sourceId)),
        sources,
        paperInputIds: normalizeStringList(item.paperInputIds || []),
        selectedSourceIndices,
        mode: 'local',
        updatedAt: Date.now(),
      } satisfies PaperClaimVerification,
    ];
  });

  if (claimVerifications.length === 0) {
    warnings.push(
      params.language === 'zh-CN'
        ? 'OpenAI compare bootstrap 没有返回可用的 claim verification，后续已回退为本地 explainability 视图。'
        : 'The OpenAI compare bootstrap did not return usable claim verifications; the flow falls back to the local explainability view.',
    );
  }

  return {
    warnings,
    claimVerifications,
    paperContext: {
      ...params.compareContext,
      comparisonMatrix: nextMatrix,
      discussionPrompts:
        normalizeStringList(params.parsed.discussionPrompts || []).slice(0, 6) ||
        params.compareContext.discussionPrompts,
      readingChecklist:
        normalizeStringList(params.parsed.readingChecklist || []).slice(0, 6) ||
        params.compareContext.readingChecklist,
      evidenceRefs: [
        ...params.compareContext.evidenceRefs.filter((ref) => ref.kind !== 'retrieval'),
        ...[...evidenceRefByKey.values()],
      ],
      claimVerifications,
    },
  };
}

function ensureRetrievalEvidenceRef(params: {
  cache: Map<string, PaperEvidenceRef>;
  claimId: string;
  sceneSection: PaperSection;
  result: ResponseFileSearchToolCall.Result;
}): PaperEvidenceRef {
  const paperInputId = cleanInline(String(params.result.attributes?.paper_input_id || '')) || undefined;
  const paperTitle = cleanInline(String(params.result.attributes?.paper_title || '')) || undefined;
  const text = cleanInline(params.result.text);
  const cacheKey = [
    paperInputId || 'shared',
    params.sceneSection,
    text.slice(0, 160),
  ].join('::');
  const existing = params.cache.get(cacheKey);
  if (existing) return existing;

  const ref: PaperEvidenceRef = {
    id: `retrieval_${params.claimId}_${params.cache.size + 1}`,
    kind: 'retrieval',
    title:
      paperTitle ||
      cleanInline(params.result.filename) ||
      `Retrieved snippet ${params.cache.size + 1}`,
    summary: text || 'Retrieved snippet',
    sceneSection: params.sceneSection,
    paperInputId,
    paperTitle,
  };
  params.cache.set(cacheKey, ref);
  return ref;
}

function buildOpenAITaskRuns(params: {
  plan: ResearchWorkflowPlan;
  artifact: ResearchArtifact;
  language: Language;
  warnings: string[];
}): ResearchWorkflowRun[] {
  return params.plan.steps.map((step) => ({
    planSignature: params.plan.signature,
    intent: params.plan.intent,
    trigger: params.plan.trigger,
    stepId: step.id,
    task: step.task,
    status:
      step.task === 'claim_verify'
        ? params.artifact.status === 'unavailable'
          ? 'failed'
          : params.artifact.status === 'gated'
            ? 'gated'
            : 'succeeded'
        : 'skipped',
    selectionLabel: step.selectionLabel,
    artifactStatus: step.task === 'claim_verify' ? params.artifact.status : undefined,
    summary:
      step.task === 'claim_verify'
        ? params.artifact.summary
        : params.language === 'zh-CN'
          ? '该步骤由 OpenAI File Search compare bootstrap 覆盖。'
          : 'This step was subsumed by the OpenAI File Search compare bootstrap.',
    warnings: params.warnings.length > 0 ? params.warnings : undefined,
    startedAt: Date.now(),
    completedAt: Date.now(),
  }));
}

function normalizeClaimStatus(
  status: ClaimVerificationStatus | undefined,
  sourceCount: number,
): ClaimVerificationStatus {
  if (status === 'verified' || status === 'needs_review' || status === 'not_found') {
    if (status === 'verified' && sourceCount === 0) {
      return 'needs_review';
    }
    return status;
  }
  return sourceCount > 0 ? 'needs_review' : 'not_found';
}

function normalizePaperSection(section: PaperSection | undefined): PaperSection | undefined {
  switch (section) {
    case 'overview':
    case 'problem':
    case 'method':
    case 'formula_or_reasoning':
    case 'experiment':
    case 'limitations':
    case 'quiz':
      return section;
    default:
      return undefined;
  }
}

function normalizeStringList(items: string[]): string[] {
  return [...new Set(items.map((item) => cleanInline(item)).filter(Boolean))];
}

function dedupeNumberIndices(items: number[]): number[] {
  return [...new Set(items.filter((item) => Number.isInteger(item) && item >= 0))];
}

function sanitizeFilename(name: string): string {
  return cleanInline(name).replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'paper';
}

function cleanInline(text: unknown): string {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
