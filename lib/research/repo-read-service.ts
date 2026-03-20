import { promises as fs } from 'node:fs';
import path from 'node:path';
import { parseJsonResponse } from '../generation/json-repair.ts';
import type {
  ResearchRepoFocus,
  ResearchRepoTarget,
} from '../types/generation.ts';

type Language = 'zh-CN' | 'en-US';

const DEFAULT_REPO_FOCUS: ResearchRepoFocus[] = ['entrypoints', 'configs'];
const IGNORED_DIRS = new Set([
  '.git',
  '.next',
  '.turbo',
  'build',
  'coverage',
  'dist',
  'node_modules',
  'out',
  'tmp',
]);
const TEXT_FILE_NAMES = new Set([
  'package.json',
  'pyproject.toml',
  'requirements.txt',
  'Pipfile',
  '.env.example',
  'server-providers.example.yml',
]);
const TEXT_EXTENSIONS = new Set([
  '.cjs',
  '.cts',
  '.js',
  '.json',
  '.jsx',
  '.mjs',
  '.mts',
  '.py',
  '.toml',
  '.ts',
  '.tsx',
  '.yaml',
  '.yml',
]);
const MAX_FILE_BYTES = 64 * 1024;
const MAX_SCAN_FILES = 180;
const MAX_SCAN_DEPTH = 4;
const MAX_TREE_DEPTH = 2;
const MAX_TREE_ENTRIES = 12;

type ProjectKind = 'nextjs' | 'node' | 'python' | 'generic';

interface RepoFileRecord {
  path: string;
  absolutePath: string;
  size: number;
}

interface RepoEntryRecord {
  path: string;
  title: string;
  summary: string;
  reason: string;
}

interface RepoModuleRecord extends RepoEntryRecord {
  relatedEntryPaths?: string[];
}

interface ParsedRepoSummary {
  summary?: string;
}

export interface RepoReadAnalysis {
  repoTarget: ResearchRepoTarget;
  summary: string;
  tree: string[];
  entries: RepoEntryRecord[];
  modules: RepoModuleRecord[];
  warnings: string[];
}

type ResearchModel = unknown;

export async function analyzeWorkspaceRepo(params: {
  language: Language;
  repoTarget: ResearchRepoTarget;
  model?: ResearchModel;
  modelString?: string;
  maxOutputTokens?: number;
}): Promise<RepoReadAnalysis> {
  const resolvedTarget = await resolveWorkspaceTarget(params.repoTarget);
  const warnings: string[] = [];
  const tree = await buildDirectoryTree({
    rootPath: resolvedTarget.path,
    currentPath: resolvedTarget.path,
    depth: 0,
    lines: [],
  });
  const scanResult = await collectRepoFiles({
    rootPath: resolvedTarget.path,
    currentPath: resolvedTarget.path,
    depth: 0,
    files: [],
  });
  if (scanResult.truncated) {
    warnings.push(
      params.language === 'zh-CN'
        ? '仓库扫描已按安全阈值截断；摘要只覆盖前一批高价值文件。'
        : 'Repo scanning hit the safety limit, so the summary only covers the first high-value files.',
    );
  }

  const projectKind = await detectProjectKind(resolvedTarget.path);
  const focus = normalizeFocus(resolvedTarget.focus);
  const entries = await detectRepoEntries({
    language: params.language,
    rootPath: resolvedTarget.path,
    files: scanResult.files,
    focus,
    projectKind,
  });
  const modules = await detectRepoModules({
    language: params.language,
    rootPath: resolvedTarget.path,
    files: scanResult.files,
    focus,
    projectKind,
    entries,
  });
  const staticSummary = buildStaticRepoSummary({
    language: params.language,
    projectKind,
    focus,
    entries,
    modules,
  });
  const summary =
    (await enhanceRepoSummary({
      language: params.language,
      projectKind,
      focus,
      tree,
      entries,
      modules,
      staticSummary,
      model: params.model,
      modelString: params.modelString,
      maxOutputTokens: params.maxOutputTokens,
    })) || staticSummary;

  return {
    repoTarget: resolvedTarget,
    summary,
    tree,
    entries,
    modules,
    warnings,
  };
}

async function resolveWorkspaceTarget(
  target: ResearchRepoTarget,
): Promise<ResearchRepoTarget> {
  if (target.kind !== 'workspace') {
    throw new Error('repoTarget.kind must be workspace');
  }

  const targetPath = target.path || '.';
  const basePath = path.isAbsolute(targetPath)
    ? targetPath
    : path.resolve(process.cwd(), targetPath);
  const joinedPath = target.subpath
    ? path.resolve(basePath, target.subpath)
    : basePath;
  const realPath = await fs.realpath(joinedPath);
  const allowedRoots = await getAllowedRoots();

  if (!allowedRoots.some((root) => isInsideRoot(realPath, root))) {
    throw new Error('repoTarget.path is outside the allowed workspace roots');
  }

  const stat = await fs.stat(realPath);
  if (!stat.isDirectory()) {
    throw new Error('repoTarget.path must resolve to a directory');
  }

  const firstAllowedRoot = allowedRoots.find((root) => isInsideRoot(realPath, root)) || allowedRoots[0];
  const relativeSubpath = path.relative(firstAllowedRoot, realPath);

  return {
    kind: 'workspace',
    path: realPath,
    focus: normalizeFocus(target.focus),
    subpath:
      relativeSubpath && relativeSubpath !== '.'
        ? relativeSubpath
        : undefined,
  };
}

async function getAllowedRoots(): Promise<string[]> {
  const configured = (process.env.RESEARCH_REPO_ALLOWED_ROOTS || '')
    .split(path.delimiter)
    .map((value) => value.trim())
    .filter(Boolean);
  const roots = configured.length > 0 ? configured : [process.cwd()];
  const resolved = await Promise.all(
    roots.map(async (root) => {
      const absolute = path.isAbsolute(root) ? root : path.resolve(process.cwd(), root);
      return fs.realpath(absolute);
    }),
  );
  return [...new Set(resolved)];
}

function isInsideRoot(candidate: string, root: string): boolean {
  return candidate === root || candidate.startsWith(`${root}${path.sep}`);
}

async function buildDirectoryTree(params: {
  rootPath: string;
  currentPath: string;
  depth: number;
  lines: string[];
}): Promise<string[]> {
  const entries = await fs.readdir(params.currentPath, { withFileTypes: true });
  const sortedEntries = [...entries]
    .filter((entry) => !shouldIgnoreEntry(entry.name))
    .sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) {
        return a.isDirectory() ? -1 : 1;
      }
      return a.name.localeCompare(b.name);
    })
    .slice(0, MAX_TREE_ENTRIES);

  for (const entry of sortedEntries) {
    const entryPath = path.join(params.currentPath, entry.name);
    const relativePath = path.relative(params.rootPath, entryPath) || '.';
    const indent = '  '.repeat(params.depth);
    params.lines.push(`${indent}${relativePath}${entry.isDirectory() ? '/' : ''}`);

    if (entry.isDirectory() && params.depth < MAX_TREE_DEPTH) {
      await buildDirectoryTree({
        rootPath: params.rootPath,
        currentPath: entryPath,
        depth: params.depth + 1,
        lines: params.lines,
      });
    }
  }

  return params.lines;
}

async function collectRepoFiles(params: {
  rootPath: string;
  currentPath: string;
  depth: number;
  files: RepoFileRecord[];
}): Promise<{ files: RepoFileRecord[]; truncated: boolean }> {
  if (params.files.length >= MAX_SCAN_FILES || params.depth > MAX_SCAN_DEPTH) {
    return {
      files: params.files,
      truncated: true,
    };
  }

  const entries = await fs.readdir(params.currentPath, { withFileTypes: true });
  const sortedEntries = [...entries]
    .filter((entry) => !shouldIgnoreEntry(entry.name))
    .sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) {
        return a.isDirectory() ? -1 : 1;
      }
      return a.name.localeCompare(b.name);
    });

  let truncated = false;
  for (const entry of sortedEntries) {
    if (params.files.length >= MAX_SCAN_FILES) {
      truncated = true;
      break;
    }

    const entryPath = path.join(params.currentPath, entry.name);
    const relativePath = path.relative(params.rootPath, entryPath);
    if (entry.isDirectory()) {
      const next = await collectRepoFiles({
        rootPath: params.rootPath,
        currentPath: entryPath,
        depth: params.depth + 1,
        files: params.files,
      });
      truncated = truncated || next.truncated;
      continue;
    }

    if (!isInterestingFile(relativePath)) {
      continue;
    }

    const stat = await fs.stat(entryPath);
    if (stat.size > MAX_FILE_BYTES) {
      continue;
    }

    params.files.push({
      path: relativePath,
      absolutePath: entryPath,
      size: stat.size,
    });
  }

  return {
    files: params.files,
    truncated,
  };
}

async function detectProjectKind(rootPath: string): Promise<ProjectKind> {
  const packageJsonPath = path.join(rootPath, 'package.json');
  const pyprojectPath = path.join(rootPath, 'pyproject.toml');
  const requirementsPath = path.join(rootPath, 'requirements.txt');
  const nextConfigCandidates = [
    'next.config.js',
    'next.config.mjs',
    'next.config.ts',
    'next.config.cjs',
  ];

  if (await pathExists(pyprojectPath) || await pathExists(requirementsPath)) {
    return 'python';
  }

  if (await pathExists(packageJsonPath)) {
    try {
      const parsed = JSON.parse(await fs.readFile(packageJsonPath, 'utf-8')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      if (
        parsed.dependencies?.next ||
        parsed.devDependencies?.next ||
        (await anyPathExists(rootPath, nextConfigCandidates))
      ) {
        return 'nextjs';
      }
      return 'node';
    } catch {
      return 'node';
    }
  }

  return 'generic';
}

async function detectRepoEntries(params: {
  language: Language;
  rootPath: string;
  files: RepoFileRecord[];
  focus: ResearchRepoFocus[];
  projectKind: ProjectKind;
}): Promise<RepoEntryRecord[]> {
  const candidates: Array<{ path: string; reason: string }> = [];
  const seen = new Set<string>();
  const addCandidate = (candidatePath: string, reason: string) => {
    if (seen.has(candidatePath)) return;
    seen.add(candidatePath);
    candidates.push({ path: candidatePath, reason });
  };

  if (params.projectKind === 'nextjs' || params.projectKind === 'node') {
    if (await pathExists(path.join(params.rootPath, 'package.json'))) {
      addCandidate(
        'package.json',
        localize(
          params.language,
          '定义包脚本、依赖和常见启动入口。',
          'Defines package scripts, dependencies, and the common startup surface.',
        ),
      );
    }

    for (const candidate of ['next.config.ts', 'next.config.mjs', 'next.config.js', 'next.config.cjs']) {
      if (await pathExists(path.join(params.rootPath, candidate))) {
        addCandidate(
          candidate,
          localize(
            params.language,
            '控制 Next.js 运行时与构建行为。',
            'Controls runtime and build behavior for Next.js.',
          ),
        );
      }
    }

    for (const candidate of ['app', 'src', 'scripts']) {
      if (await pathExists(path.join(params.rootPath, candidate))) {
        addCandidate(
          candidate,
          candidate === 'scripts'
            ? localize(
                params.language,
                '集中放置自动化和本地运维脚本。',
                'Collects automation and local maintenance scripts.',
              )
            : localize(
                params.language,
                '承接用户入口或应用主干代码。',
                'Carries the main user-facing or application entry flow.',
              ),
        );
      }
    }
  }

  if (params.projectKind === 'python') {
    for (const candidate of ['main.py', 'train.py', 'inference.py', 'serve.py', 'configs']) {
      if (await pathExists(path.join(params.rootPath, candidate))) {
        addCandidate(
          candidate,
          candidate === 'configs'
            ? localize(
                params.language,
                '聚合训练或推理参数。',
                'Collects training or inference parameters.',
              )
            : localize(
                params.language,
                '作为脚本化训练或推理的直接入口。',
                'Acts as a direct entrypoint for scripted training or inference.',
              ),
        );
      }
    }
  }

  if (params.focus.includes('configs')) {
    for (const candidate of ['server-providers.example.yml', '.env.example', 'requirements.txt', 'pyproject.toml']) {
      if (await pathExists(path.join(params.rootPath, candidate))) {
        addCandidate(
          candidate,
          localize(
            params.language,
            '记录环境、provider 或依赖配置。',
            'Captures environment, provider, or dependency configuration.',
          ),
        );
      }
    }
  }

  if (candidates.length === 0) {
    const fallback = params.files
      .map((file) => file.path)
      .filter((filePath) =>
        /(^|\/)(main|index|app|server|cli|train|inference)\.[a-z]+$/i.test(filePath),
      )
      .slice(0, 4);
    for (const candidate of fallback) {
      addCandidate(
        candidate,
        localize(
          params.language,
          '文件名模式显示它可能是主要入口。',
          'Its filename pattern suggests it is a primary entrypoint.',
        ),
      );
    }
  }

  return Promise.all(
    candidates.slice(0, 6).map(async (candidate) => ({
      path: candidate.path,
      title: formatRepoLabel(candidate.path),
      summary: await summarizeRepoPath(params.rootPath, candidate.path, params.language),
      reason: candidate.reason,
    })),
  );
}

async function detectRepoModules(params: {
  language: Language;
  rootPath: string;
  files: RepoFileRecord[];
  focus: ResearchRepoFocus[];
  projectKind: ProjectKind;
  entries: RepoEntryRecord[];
}): Promise<RepoModuleRecord[]> {
  const candidates: Array<{ path: string; reason: string; relatedEntryPaths?: string[] }> = [];
  const seen = new Set<string>();
  const entryPaths = params.entries.map((entry) => entry.path);
  const addCandidate = (
    candidatePath: string,
    reason: string,
    relatedEntryPaths?: string[],
  ) => {
    if (seen.has(candidatePath) || entryPaths.includes(candidatePath)) return;
    seen.add(candidatePath);
    candidates.push({ path: candidatePath, reason, relatedEntryPaths });
  };

  if (params.projectKind === 'nextjs' || params.projectKind === 'node') {
    for (const candidate of ['app/api', 'lib', 'components', 'configs']) {
      if (await pathExists(path.join(params.rootPath, candidate))) {
        addCandidate(
          candidate,
          getModuleReason(params.language, candidate),
          entryPaths,
        );
      }
    }
  }

  if (params.projectKind === 'python') {
    for (const candidate of ['model', 'models', 'trainer', 'training', 'configs', 'data']) {
      if (await pathExists(path.join(params.rootPath, candidate))) {
        addCandidate(
          candidate,
          getModuleReason(params.language, candidate),
          entryPaths,
        );
      }
    }
  }

  if (params.focus.includes('training')) {
    for (const candidate of ['trainer', 'training', 'configs']) {
      if (await pathExists(path.join(params.rootPath, candidate))) {
        addCandidate(
          candidate,
          localize(
            params.language,
            '这些模块通常决定训练流程与参数注入方式。',
            'These modules usually define the training flow and parameter injection path.',
          ),
          entryPaths,
        );
      }
    }
  }

  if (params.focus.includes('inference')) {
    for (const candidate of ['inference.py', 'serve.py', 'app/api', 'lib/server']) {
      if (await pathExists(path.join(params.rootPath, candidate))) {
        addCandidate(
          candidate,
          localize(
            params.language,
            '这些位置通常承接推理、服务化或请求编排。',
            'These locations usually carry inference, serving, or request orchestration.',
          ),
          entryPaths,
        );
      }
    }
  }

  if (params.focus.includes('configs')) {
    for (const candidate of ['server-providers.example.yml', '.env.example', 'configs']) {
      if (await pathExists(path.join(params.rootPath, candidate))) {
        addCandidate(
          candidate,
          localize(
            params.language,
            '这里决定运行时配置、provider 选择或实验参数。',
            'This area controls runtime config, provider selection, or experiment parameters.',
          ),
          entryPaths,
        );
      }
    }
  }

  if (candidates.length === 0) {
    const fallbackDirectories = await listTopLevelDirectories(params.rootPath);
    for (const directory of fallbackDirectories.slice(0, 4)) {
      addCandidate(
        directory,
        localize(
          params.language,
          '目录层级显示它是仓库骨架的一部分。',
          'Its directory position suggests it is part of the repo skeleton.',
        ),
        entryPaths,
      );
    }
  }

  return Promise.all(
    candidates.slice(0, 6).map(async (candidate) => ({
      path: candidate.path,
      title: formatRepoLabel(candidate.path),
      summary: await summarizeRepoPath(params.rootPath, candidate.path, params.language),
      reason: candidate.reason,
      relatedEntryPaths: candidate.relatedEntryPaths,
    })),
  );
}

function buildStaticRepoSummary(params: {
  language: Language;
  projectKind: ProjectKind;
  focus: ResearchRepoFocus[];
  entries: RepoEntryRecord[];
  modules: RepoModuleRecord[];
}): string {
  const entryText =
    params.entries.length > 0
      ? params.entries.map((entry) => entry.path).slice(0, 4).join(', ')
      : localize(params.language, '暂无明确入口', 'no explicit entrypoints detected');
  const moduleText =
    params.modules.length > 0
      ? params.modules.map((module) => module.path).slice(0, 4).join(', ')
      : localize(params.language, '暂无明确关键模块', 'no obvious key modules detected');
  const projectLabel =
    params.projectKind === 'nextjs'
      ? localize(params.language, 'Next.js / TypeScript', 'Next.js / TypeScript')
      : params.projectKind === 'node'
        ? localize(params.language, 'Node.js', 'Node.js')
        : params.projectKind === 'python'
          ? 'Python'
          : localize(params.language, '通用项目', 'a general project');
  const focusText = params.focus.join(', ');

  return localize(
    params.language,
    `该 workspace 看起来是一个以 ${projectLabel} 为主的仓库。当前扫描重点是 ${focusText}，主入口集中在 ${entryText}，关键模块主要落在 ${moduleText}。`,
    `This workspace looks like a ${projectLabel} repository. The current scan focuses on ${focusText}, with primary entrypoints around ${entryText} and key modules centered on ${moduleText}.`,
  );
}

async function enhanceRepoSummary(params: {
  language: Language;
  projectKind: ProjectKind;
  focus: ResearchRepoFocus[];
  tree: string[];
  entries: RepoEntryRecord[];
  modules: RepoModuleRecord[];
  staticSummary: string;
  model?: ResearchModel;
  modelString?: string;
  maxOutputTokens?: number;
}): Promise<string | null> {
  if (!params.model || !params.modelString) {
    return null;
  }

  try {
    const { callLLM } = await import('../ai/llm.ts');
    const response = await callLLM(
      {
        model: params.model as Parameters<typeof callLLM>[0]['model'],
        system:
          params.language === 'zh-CN'
            ? '你是一个谨慎的代码库讲解助手。只基于给定仓库骨架、入口和关键模块，输出 1 段简洁摘要。必须返回 JSON：{"summary":"..."}。不要编造未给出的实现细节。'
            : 'You are a careful codebase walkthrough assistant. Use only the provided repo skeleton, entrypoints, and key modules to write one concise summary paragraph. Return JSON only: {"summary":"..."}. Do not invent implementation details.',
        prompt: JSON.stringify(
          {
            projectKind: params.projectKind,
            focus: params.focus,
            tree: params.tree.slice(0, 20),
            entries: params.entries.map(({ path, reason, summary }) => ({
              path,
              reason,
              summary,
            })),
            modules: params.modules.map(({ path, reason, summary }) => ({
              path,
              reason,
              summary,
            })),
            fallbackSummary: params.staticSummary,
          },
          null,
          2,
        ),
        maxOutputTokens: params.maxOutputTokens,
      },
      'research:repo-read:summary',
    );
    const parsed = parseJsonResponse<ParsedRepoSummary>(response.text);
    const summary = cleanInline(parsed?.summary);
    return summary || null;
  } catch {
    return null;
  }
}

async function summarizeRepoPath(
  rootPath: string,
  relativePath: string,
  language: Language,
): Promise<string> {
  const absolutePath = path.join(rootPath, relativePath);
  const stat = await fs.stat(absolutePath);

  if (stat.isDirectory()) {
    const entries = await fs.readdir(absolutePath, { withFileTypes: true });
    const visibleEntries = entries
      .filter((entry) => !shouldIgnoreEntry(entry.name))
      .slice(0, 4)
      .map((entry) => `${entry.name}${entry.isDirectory() ? '/' : ''}`);
    return visibleEntries.length > 0
      ? localize(
          language,
          `目录下首先能看到：${visibleEntries.join(', ')}。`,
          `Top visible items: ${visibleEntries.join(', ')}.`,
        )
      : localize(language, '这是一个当前没有可见内容的目录。', 'This directory is currently empty or hidden.');
  }

  const preview = await readFilePreview(absolutePath);
  if (!preview) {
    return localize(
      language,
      '该文件没有读取到稳定的文本预览，建议结合路径判断用途。',
      'No stable text preview was extracted from this file, so infer its role from the path.',
    );
  }

  return preview;
}

async function readFilePreview(filePath: string): Promise<string | null> {
  const buffer = await fs.readFile(filePath);
  if (looksBinary(buffer)) {
    return null;
  }

  const text = buffer.toString('utf-8');
  const preview = text
    .split('\n')
    .map((line) => cleanInline(line))
    .find(
      (line) =>
        Boolean(line) &&
        !line.startsWith('import ') &&
        !line.startsWith('export ') &&
        !line.startsWith('{') &&
        !line.startsWith('}'),
    );

  return preview ? preview.slice(0, 160) : null;
}

function looksBinary(buffer: Buffer): boolean {
  return buffer.includes(0);
}

function shouldIgnoreEntry(entryName: string): boolean {
  return IGNORED_DIRS.has(entryName);
}

function isInterestingFile(relativePath: string): boolean {
  const basename = path.basename(relativePath);
  const extension = path.extname(relativePath);
  return TEXT_FILE_NAMES.has(basename) || TEXT_EXTENSIONS.has(extension);
}

async function listTopLevelDirectories(rootPath: string): Promise<string[]> {
  const entries = await fs.readdir(rootPath, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory() && !shouldIgnoreEntry(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
}

async function pathExists(candidatePath: string): Promise<boolean> {
  try {
    await fs.access(candidatePath);
    return true;
  } catch {
    return false;
  }
}

async function anyPathExists(rootPath: string, candidates: string[]): Promise<boolean> {
  for (const candidate of candidates) {
    if (await pathExists(path.join(rootPath, candidate))) {
      return true;
    }
  }
  return false;
}

function normalizeFocus(focus: ResearchRepoTarget['focus']): ResearchRepoFocus[] {
  const nextFocus = [...new Set((focus || []).filter(Boolean))];
  return nextFocus.length > 0 ? nextFocus : DEFAULT_REPO_FOCUS;
}

function formatRepoLabel(relativePath: string): string {
  return relativePath === '.'
    ? '.'
    : path.basename(relativePath) || relativePath;
}

function getModuleReason(language: Language, modulePath: string): string {
  if (modulePath === 'app/api') {
    return localize(
      language,
      '这里通常承接服务端路由和请求编排。',
      'This location usually hosts server routes and request orchestration.',
    );
  }
  if (modulePath === 'lib') {
    return localize(
      language,
      '这里通常沉淀核心领域逻辑和共享能力。',
      'This directory usually contains shared domain logic and reusable capabilities.',
    );
  }
  if (modulePath === 'components') {
    return localize(
      language,
      '这里通常组织可视化和交互层。',
      'This directory usually organizes the visual and interaction layer.',
    );
  }
  if (modulePath === 'configs') {
    return localize(
      language,
      '这里通常统一实验、provider 或环境参数。',
      'This directory usually centralizes experiment, provider, or environment parameters.',
    );
  }

  return localize(
    language,
    '目录名称和层级显示它是仓库骨架中的高价值位置。',
    'Its name and position make it a high-value part of the repo skeleton.',
  );
}

function cleanInline(text: string | null | undefined): string {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function localize(language: Language, zh: string, en: string): string {
  return language === 'zh-CN' ? zh : en;
}
