import { nanoid } from 'nanoid';
import { analyzeWorkspaceRepo } from '../repo-read-service.ts';
import type {
  ResearchArtifact,
  ResearchRepoTarget,
  ToolPolicy,
} from '../../types/generation.ts';

type Language = 'zh-CN' | 'en-US';

export interface RunRepoReadTaskParams {
  language: Language;
  toolPolicy?: Partial<ToolPolicy>;
  repoTarget?: ResearchRepoTarget;
  model?: unknown;
  modelString?: string;
  maxOutputTokens?: number;
}

export async function runRepoReadTask(
  params: RunRepoReadTaskParams,
): Promise<{ artifact: ResearchArtifact; repoTarget?: ResearchRepoTarget }> {
  const target = params.repoTarget;
  const now = Date.now();

  if (!params.toolPolicy?.allowRepoRead) {
    return {
      artifact: {
        id: `research_repo_read_${nanoid(8)}`,
        kind: 'repo_read',
        title: params.language === 'zh-CN' ? '仓库读取' : 'Repo Read',
        summary:
          params.language === 'zh-CN'
            ? '仓库读取当前仍受 teacher control 限制。'
            : 'Repo read is gated by the current teacher-control policy.',
        status: 'gated',
        items: [
          {
            itemType: 'repo_target' as const,
            id: 'repo_target_1',
            title: params.language === 'zh-CN' ? 'Workspace 读取请求' : 'Workspace Read Request',
            summary:
              params.language === 'zh-CN'
                ? '默认不开放真实读取；需要教师显式开启。'
                : 'Real repo reads stay disabled until the teacher explicitly enables them.',
            path: target?.path,
            status: 'gated' as const,
          },
        ],
        sources: [],
        warnings: [
          params.language === 'zh-CN'
            ? 'repo_read 当前未开放为默认执行能力。'
            : 'repo_read is not enabled by default.',
        ],
        createdAt: now,
        updatedAt: now,
      },
      repoTarget: target,
    };
  }

  if (!target?.path) {
    return {
      artifact: buildUnavailableArtifact({
        language: params.language,
        summary:
          params.language === 'zh-CN'
            ? '缺少 workspace 路径，无法执行仓库读取。'
            : 'A workspace path is required before repo read can run.',
        warning:
          params.language === 'zh-CN'
            ? 'repoTarget.path is required.'
            : 'repoTarget.path is required.',
        path: target?.path,
        createdAt: now,
      }),
    };
  }

  try {
    const analysis = await analyzeWorkspaceRepo({
      language: params.language,
      repoTarget: target,
      model: params.model,
      modelString: params.modelString,
      maxOutputTokens: params.maxOutputTokens,
    });

    return {
      artifact: {
        id: `research_repo_read_${nanoid(8)}`,
        kind: 'repo_read',
        title: params.language === 'zh-CN' ? '仓库读取' : 'Repo Read',
        summary: analysis.summary,
        status: 'ready',
        items: [
          {
            itemType: 'repo_overview' as const,
            id: 'repo_overview_1',
            title: params.language === 'zh-CN' ? '仓库总览' : 'Repo Overview',
            summary: analysis.summary,
            path: analysis.repoTarget.path,
            focus: analysis.repoTarget.focus || [],
            tree: analysis.tree,
          },
          ...analysis.entries.map((entry, index) => ({
            itemType: 'repo_entry' as const,
            id: `repo_entry_${index + 1}`,
            title: entry.title,
            summary: entry.summary,
            path: entry.path,
            reason: entry.reason,
          })),
          ...analysis.modules.map((module, index) => ({
            itemType: 'repo_module' as const,
            id: `repo_module_${index + 1}`,
            title: module.title,
            summary: module.summary,
            path: module.path,
            reason: module.reason,
            relatedEntryPaths: module.relatedEntryPaths,
          })),
        ],
        sources: [],
        warnings: analysis.warnings,
        createdAt: now,
        updatedAt: now,
      },
      repoTarget: analysis.repoTarget,
    };
  } catch (error) {
    return {
      artifact: buildUnavailableArtifact({
        language: params.language,
        summary:
          params.language === 'zh-CN'
            ? '当前 workspace 路径未通过只读安全校验。'
            : 'The current workspace path did not pass the read-only safety checks.',
        warning:
          error instanceof Error
            ? error.message
            : params.language === 'zh-CN'
              ? 'repo_read failed'
              : 'repo_read failed',
        path: target.path,
        createdAt: now,
      }),
      repoTarget: target,
    };
  }
}

function buildUnavailableArtifact(params: {
  language: Language;
  summary: string;
  warning: string;
  path?: string;
  createdAt: number;
}): ResearchArtifact {
  return {
    id: `research_repo_read_${nanoid(8)}`,
    kind: 'repo_read',
    title: params.language === 'zh-CN' ? '仓库读取' : 'Repo Read',
    summary: params.summary,
    status: 'unavailable',
    items: [
      {
        itemType: 'repo_target' as const,
        id: 'repo_target_1',
        title: params.language === 'zh-CN' ? 'Workspace 目标' : 'Workspace Target',
        summary: params.summary,
        path: params.path,
        status: 'unavailable' as const,
      },
    ],
    sources: [],
    warnings: [params.warning],
    createdAt: params.createdAt,
    updatedAt: params.createdAt,
  };
}
