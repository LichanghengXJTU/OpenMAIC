import { formatSearchResultsAsContext, searchWithTavily } from '../../web-search/tavily.ts';
import { buildAcademicSearchArtifact } from '../artifact-builders.ts';
import type {
  ResearchArtifact,
  ResearchSourceSummary,
  ToolPolicy,
} from '../../types/generation.ts';

type Language = 'zh-CN' | 'en-US';

export interface RunAcademicSearchTaskParams {
  language: Language;
  query: string;
  toolPolicy?: Partial<ToolPolicy>;
  apiKey?: string;
}

export interface RunAcademicSearchTaskResult {
  artifact: ResearchArtifact;
  context: string;
  sources: ResearchSourceSummary[];
}

export async function runAcademicSearchTask(
  params: RunAcademicSearchTaskParams,
): Promise<RunAcademicSearchTaskResult> {
  if (!params.toolPolicy?.allowWebSearch || !params.toolPolicy?.allowAcademicSearch) {
    return {
      artifact: buildGatedAcademicSearchArtifact(params.language),
      context: '',
      sources: [],
    };
  }

  if (!params.query.trim()) {
    return {
      artifact: buildAcademicSearchArtifact({
        language: params.language,
        sources: [],
        warnings: [
          params.language === 'zh-CN'
            ? '未提供检索问题，已跳过背景检索。'
            : 'No query was provided, so background search was skipped.',
        ],
      }),
      context: '',
      sources: [],
    };
  }

  if (!params.apiKey) {
    return {
      artifact: buildAcademicSearchArtifact({
        language: params.language,
        sources: [],
        warnings: [
          params.language === 'zh-CN'
            ? '未配置 Tavily API key，背景检索不可用。'
            : 'Tavily API key is not configured, so background search is unavailable.',
        ],
        status: 'unavailable',
      }),
      context: '',
      sources: [],
    };
  }

  const result = await searchWithTavily({
    query: params.query,
    apiKey: params.apiKey,
  });

  const sources = result.sources.map((source) => ({
    title: source.title,
    url: source.url,
    summary: source.content,
  }));

  return {
    artifact: buildAcademicSearchArtifact({
      language: params.language,
      sources,
      summaryOverride:
        result.answer ||
        (params.language === 'zh-CN'
          ? `已整理 ${sources.length} 条背景来源。`
          : `Collected ${sources.length} background sources.`),
    }),
    context: formatSearchResultsAsContext(result),
    sources,
  };
}

export { buildAcademicSearchArtifact } from '../artifact-builders.ts';

function buildGatedAcademicSearchArtifact(language: Language): ResearchArtifact {
  return buildAcademicSearchArtifact({
    language,
    sources: [],
    warnings: [
      language === 'zh-CN'
        ? '当前 teacher control 未开启 academic search。'
        : 'Academic search is not enabled by the current teacher-control policy.',
    ],
    status: 'gated',
  });
}
