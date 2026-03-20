import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  buildPreflightSummary,
  classifyApiKeyState,
  detectFailureCategory,
} from '../../../lib/server/provider-verification.mjs';
import {
  deriveBaselineIssue,
  formatOutlineSseDiagnosticNote,
  getOutlineSseDiagnostics,
  isOutdatedBlockedResult,
  summarizeOutlineSseResponse,
} from '../../../lib/baseline/outline-sse-diagnostics.mjs';

const require = createRequire(import.meta.url);
const yaml = require('js-yaml');

const ROOT_DIR = process.cwd();
const BASE_URL = String(process.env.BASE_URL || '')
  .trim()
  .replace(/\/$/, '');
const RUN_DIR = process.env.RUN_DIR;
const SAMPLES_FILE = process.env.SAMPLES_FILE || path.join(ROOT_DIR, 'docs/baseline/samples.yml');
const COMMIT_SHA = process.env.COMMIT_SHA || 'unknown';
const PROVIDER = process.env.PROVIDER || 'openai';
const MODEL = process.env.MODEL || 'gpt-5-mini';
const MODE = process.env.GENERATION_MODE || 'lesson';
const PREFLIGHT_ONLY = process.env.PREFLIGHT_ONLY === 'true';
const PREFLIGHT_TIMEOUT_MS = Number(process.env.PREFLIGHT_TIMEOUT_MS || 15_000);
const CLASSROOM_TIMEOUT_MS = Number(process.env.CLASSROOM_TIMEOUT_MS || 12 * 60 * 1000);
const EXPORT_TIMEOUT_MS = Number(process.env.EXPORT_TIMEOUT_MS || 12 * 60 * 1000);
const SAMPLE_IDS = new Set(
  (process.env.SAMPLE_IDS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean),
);

if (!RUN_DIR) {
  throw new Error('RUN_DIR is required');
}
if (!BASE_URL) {
  throw new Error('BASE_URL is required (for example: http://127.0.0.1:3000)');
}

const MAX_PDF_CONTENT_CHARS = 50_000;
const PREFLIGHT_PATH = path.join(RUN_DIR, 'preflight.json');
const PROVIDER_ENV_PREFIXES = {
  openai: 'OPENAI',
  anthropic: 'ANTHROPIC',
  google: 'GOOGLE',
  deepseek: 'DEEPSEEK',
  qwen: 'QWEN',
  kimi: 'KIMI',
  minimax: 'MINIMAX',
  glm: 'GLM',
  siliconflow: 'SILICONFLOW',
  doubao: 'DOUBAO',
};
const TOOL_POLICY = {
  allowWebSearch: false,
  allowImageGeneration: false,
  allowVideoGeneration: false,
  allowTTS: true,
  budgetLevel: 'low',
  allowAcademicSearch: false,
  allowRepoRead: false,
  allowDerivationCheck: false,
  allowSandbox: false,
};
const TOOL_POLICY_LABEL =
  'budget:low|web:false|image:false|video:false|tts:true|academic:false|repo:false|derivation:false|sandbox:false';
const EXPORT_BUTTON_TITLES = ['Export PPTX', '导出 PPTX'];
const EXPORT_MENU_LABELS = {
  pptx: ['Export PPTX', '导出 PPTX'],
  resourcePack: ['Export Resource Pack', '导出资源包'],
};
const LOCALE = 'en-US';
const FAILURE_TEXT_PATTERNS = [
  'Generation failed',
  '生成失败',
  'LLM returned empty response',
  'Model returned no valid outlines. Please check model configuration and try again',
  '模型未返回有效的大纲内容，请检查模型配置后重试',
];
const API_STAGE_DEFINITIONS = [
  {
    stage: 'outline_sse',
    endpoint: '/api/generate/scene-outlines-stream',
    matches: (pathname) => pathname === '/api/generate/scene-outlines-stream',
  },
  {
    stage: 'scene_content',
    endpoint: '/api/generate/scene-content',
    matches: (pathname) => pathname === '/api/generate/scene-content',
  },
  {
    stage: 'scene_actions',
    endpoint: '/api/generate/scene-actions',
    matches: (pathname) => pathname === '/api/generate/scene-actions',
  },
  {
    stage: 'agent_profiles',
    endpoint: '/api/generate/agent-profiles',
    matches: (pathname) => pathname === '/api/generate/agent-profiles',
  },
  {
    stage: 'classroom_submit',
    endpoint: '/api/generate-classroom',
    matches: (pathname) => pathname === '/api/generate-classroom',
  },
  {
    stage: 'classroom_poll',
    endpoint: '/api/generate-classroom/:jobId',
    matches: (pathname) =>
      pathname.startsWith('/api/generate-classroom/') &&
      pathname !== '/api/generate-classroom',
  },
];

function relPath(targetPath) {
  return path.relative(ROOT_DIR, targetPath) || '.';
}

async function ensureDir(dirPath) {
  await fsp.mkdir(dirPath, { recursive: true });
}

function summarizeText(text, maxLength = 240) {
  const normalized = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  return normalized.length <= maxLength ? normalized : `${normalized.slice(0, maxLength - 1)}...`;
}

function safeJsonParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function findApiStage(rawUrl) {
  try {
    const pathname = new URL(rawUrl).pathname;
    return API_STAGE_DEFINITIONS.find((entry) => entry.matches(pathname)) || null;
  } catch {
    return null;
  }
}

function summarizeJsonApiResponse(stage, responseStatus, payload, fallbackText) {
  const baseMessage = summarizeText(fallbackText || `HTTP ${responseStatus}`, 500);
  const data =
    payload && typeof payload === 'object' && payload.data && typeof payload.data === 'object'
      ? payload.data
      : payload;

  if (!data || typeof data !== 'object') {
    return {
      status: responseStatus >= 400 ? 'failed' : 'succeeded',
      message: baseMessage,
      progress: null,
      error: responseStatus >= 400 ? baseMessage : null,
    };
  }

  if (stage === 'classroom_submit' || stage === 'classroom_poll') {
    const status =
      data.status === 'failed'
        ? 'failed'
        : data.status === 'succeeded' || data.done === true
          ? 'succeeded'
          : 'running';
    const message = data.message ? summarizeText(data.message, 500) : baseMessage;
    return {
      status,
      message,
      progress: typeof data.progress === 'number' ? data.progress : null,
      error: data.error ? summarizeText(data.error, 500) : null,
    };
  }

  const payloadError =
    typeof data.error === 'string'
      ? summarizeText(data.error, 500)
      : responseStatus >= 400
        ? baseMessage
        : null;

  return {
    status: responseStatus >= 400 || data.success === false || payloadError ? 'failed' : 'succeeded',
    message:
      stage === 'scene_content'
        ? payloadError || 'Scene content response received'
        : stage === 'scene_actions'
          ? payloadError || 'Scene actions response received'
          : stage === 'agent_profiles'
            ? payloadError || 'Agent profile response received'
            : payloadError || baseMessage,
    progress: typeof data.progress === 'number' ? data.progress : null,
    error: payloadError,
  };
}

async function readPageBodyText(page) {
  try {
    return await page.evaluate(() => document.body?.innerText || '');
  } catch {
    return '';
  }
}

async function waitForFailureText(page, timeoutMs, shouldStop = () => false) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (shouldStop()) {
      return { cancelled: true };
    }

    const bodyText = await readPageBodyText(page);
    const matchedText = FAILURE_TEXT_PATTERNS.find((pattern) => bodyText.includes(pattern));
    if (matchedText) {
      return {
        matchedText,
        bodyText,
        pageUrl: page.url(),
        failureDetectedAt: new Date().toISOString(),
      };
    }

    await page.waitForTimeout(Math.min(1000, Math.max(deadline - Date.now(), 0)));
  }

  throw new Error(`Timeout ${timeoutMs}ms exceeded while waiting for classroom or failure state`);
}

async function waitForClassroomOrFailure(page, timeoutMs) {
  let settled = false;

  const navigationPromise = page
    .waitForURL(/\/classroom\/[^/?#]+$/, { timeout: timeoutMs })
    .then(() => ({ type: 'classroom' }))
    .catch((error) => ({ type: 'navigation_error', error }));

  const failurePromise = waitForFailureText(page, timeoutMs, () => settled)
    .then((outcome) => (outcome?.cancelled ? { type: 'cancelled' } : { type: 'failure', ...outcome }))
    .catch((error) => ({ type: 'failure_monitor_error', error }));

  const outcome = await Promise.race([navigationPromise, failurePromise]);
  settled = true;

  if (outcome.type === 'classroom' || outcome.type === 'failure') {
    return outcome;
  }

  if (outcome.type === 'navigation_error' || outcome.type === 'failure_monitor_error') {
    throw outcome.error;
  }

  throw new Error('Unexpected classroom/failure wait outcome');
}

function scoreSample(success, exportCount) {
  if (!success) {
    return {
      structure: 1,
      accuracy: 1,
      actionability: 1,
      export_usefulness: 1,
    };
  }

  return {
    structure: 3,
    accuracy: 3,
    actionability: 3,
    export_usefulness: exportCount >= 2 ? 3 : 2,
  };
}

function buildRequirement(sample) {
  if (sample.entry_path === 'pdf') {
    return `Teach the uploaded paper "${sample.title}" using the provided PDF.`;
  }

  return String(sample.input_ref);
}

function escapeCsv(value) {
  const text = String(value ?? '');
  if (!/[",\n]/.test(text)) {
    return text;
  }
  return `"${text.replace(/"/g, '""')}"`;
}

function formatCsvValue(value) {
  return escapeCsv(value == null ? '' : value);
}

function formatErrorMessage(error, fallback = 'Unknown error') {
  if (error instanceof Error) {
    if (error.name === 'AbortError') {
      return fallback;
    }
    return summarizeText(error.message, 500);
  }
  return summarizeText(String(error || fallback), 500);
}

function parseEnvFile(text) {
  const env = {};
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = rawLine.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    let value = match[2] ?? '';
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    env[match[1]] = value;
  }
  return env;
}

async function readFileIfExists(filePath) {
  try {
    return await fsp.readFile(filePath, 'utf8');
  } catch {
    return null;
  }
}

async function loadLocalProviderHints() {
  const providerConfigPath = path.join(ROOT_DIR, 'server-providers.yml');
  const envLocalPath = path.join(ROOT_DIR, '.env.local');
  const providerPrefix = PROVIDER_ENV_PREFIXES[PROVIDER];
  const providerApiKeyEnvName = providerPrefix ? `${providerPrefix}_API_KEY` : null;
  const providerBaseUrlEnvName = providerPrefix ? `${providerPrefix}_BASE_URL` : null;

  const [providerConfigText, envLocalText] = await Promise.all([
    readFileIfExists(providerConfigPath),
    readFileIfExists(envLocalPath),
  ]);

  const providerConfigDoc = providerConfigText ? yaml.load(providerConfigText) : null;
  const providerConfigEntry =
    providerConfigDoc &&
    typeof providerConfigDoc === 'object' &&
    providerConfigDoc.providers &&
    typeof providerConfigDoc.providers === 'object'
      ? providerConfigDoc.providers[PROVIDER]
      : null;
  const envLocal = parseEnvFile(envLocalText || '');

  const processApiKey = providerApiKeyEnvName ? process.env[providerApiKeyEnvName] || '' : '';
  const envLocalApiKey = providerApiKeyEnvName ? envLocal[providerApiKeyEnvName] || '' : '';
  const providerConfigApiKey =
    providerConfigEntry && typeof providerConfigEntry === 'object'
      ? String(providerConfigEntry.apiKey || '')
      : '';

  const processBaseUrl = providerBaseUrlEnvName ? process.env[providerBaseUrlEnvName] || '' : '';
  const envLocalBaseUrl = providerBaseUrlEnvName ? envLocal[providerBaseUrlEnvName] || '' : '';
  const providerConfigBaseUrl =
    providerConfigEntry && typeof providerConfigEntry === 'object'
      ? String(providerConfigEntry.baseUrl || '')
      : '';
  const models =
    providerConfigEntry &&
    typeof providerConfigEntry === 'object' &&
    Array.isArray(providerConfigEntry.models)
      ? providerConfigEntry.models.map((value) => String(value))
      : [];

  const effectiveApiKey =
    processApiKey || envLocalApiKey || providerConfigApiKey || process.env.OPENAI_API_KEY || '';
  const effectiveBaseUrl =
    processBaseUrl || envLocalBaseUrl || providerConfigBaseUrl || process.env.OPENAI_BASE_URL || '';
  const apiKeyState = classifyApiKeyState(effectiveApiKey);

  return {
    provider: PROVIDER,
    providerConfigPath: relPath(providerConfigPath),
    envLocalPath: relPath(envLocalPath),
    providerConfigExists: providerConfigText != null,
    envLocalExists: envLocalText != null,
    providerEntryExists: Boolean(providerConfigEntry),
    apiKeyState,
    apiKeySource: processApiKey
      ? 'process.env'
      : envLocalApiKey
        ? '.env.local'
        : providerConfigApiKey
          ? 'server-providers.yml'
          : 'none',
    baseUrlConfigured: Boolean(effectiveBaseUrl),
    baseUrlSource: processBaseUrl
      ? 'process.env'
      : envLocalBaseUrl
        ? '.env.local'
        : providerConfigBaseUrl
          ? 'server-providers.yml'
          : 'none',
    baseUrl: effectiveBaseUrl || null,
    modelListed: models.length > 0 ? models.includes(MODEL) : null,
    defaultModelConfigured: Boolean(process.env.DEFAULT_MODEL || envLocal.DEFAULT_MODEL),
  };
}

async function fetchWithTimeout(url, init = {}, timeoutMs = PREFLIGHT_TIMEOUT_MS, label = 'request') {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(`${label} timed out after ${timeoutMs}ms`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function recordPreflight(preflight) {
  await fsp.writeFile(PREFLIGHT_PATH, `${JSON.stringify(preflight, null, 2)}\n`, 'utf8');
}

async function loadPreflight() {
  try {
    const raw = await fsp.readFile(PREFLIGHT_PATH, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function createBlockedResult(sample, preflight) {
  const issueText = `Blocked by preflight (${preflight.failureCategory}): ${preflight.summary}`;
  return {
    sampleId: sample.id,
    title: sample.title,
    entryPath: sample.entry_path,
    inputRef: sample.input_ref,
    requirement: buildRequirement(sample),
    status: 'blocked',
    success: false,
    commitSha: COMMIT_SHA,
    provider: PROVIDER,
    model: MODEL,
    mode: MODE,
    toolPolicy: TOOL_POLICY_LABEL,
    structure: null,
    accuracy: null,
    actionability: null,
    export_usefulness: null,
    issues: issueText,
    classroomId: null,
    classroomUrl: null,
    pageUrl: null,
    pageBodyText: null,
    failureDetectedAt: preflight.completedAt,
    lastUiPhase: 'preflight',
    screenshotPaths: [],
    exportPaths: [],
    notes: [
      issueText,
      'No browser sample execution was started because baseline preflight failed.',
    ],
    pageErrors: [],
    consoleIssues: [],
    pdfStats: null,
    apiTrace: [],
    outlineSseDiagnostics: null,
    diagnosisSummary: 'blocked_by_preflight',
    startedAt: preflight.startedAt,
    completedAt: preflight.completedAt,
  };
}

async function writeBlockedResults(preflight) {
  for (const sample of samples) {
    const sampleDir = path.join(RUN_DIR, sample.id);
    await ensureDir(path.join(sampleDir, 'screenshots'));
    await ensureDir(path.join(sampleDir, 'exports'));
    await writeSampleArtifacts(sampleDir, createBlockedResult(sample, preflight));
  }
}

async function runPreflight() {
  const preflight = {
    status: 'running',
    startedAt: new Date().toISOString(),
    completedAt: null,
    baseUrl: BASE_URL,
    provider: PROVIDER,
    model: MODEL,
    mode: MODE,
    preflightOnly: PREFLIGHT_ONLY,
    failureCategory: null,
    summary: null,
    localProviderHints: await loadLocalProviderHints(),
    checks: {
      home: null,
      health: null,
      serverProviders: null,
      verifyModel: null,
    },
  };

  const failPreflight = async (message, category) => {
    preflight.status = 'failed';
    preflight.failureCategory = category;
    preflight.summary = message;
    preflight.completedAt = new Date().toISOString();
    await recordPreflight(preflight);
    return preflight;
  };

  try {
    const homeUrl = `${BASE_URL}/`;
    const homeResponse = await fetchWithTimeout(homeUrl, {}, PREFLIGHT_TIMEOUT_MS, 'home check');
    preflight.checks.home = {
      status: homeResponse.ok ? 'passed' : 'failed',
      url: homeUrl,
      httpStatus: homeResponse.status,
      message: homeResponse.ok ? 'Home page reachable' : `Unexpected HTTP ${homeResponse.status}`,
    };

    if (!homeResponse.ok) {
      return await failPreflight(
        buildPreflightSummary('app_unreachable', { baseUrl: BASE_URL }),
        'app_unreachable',
      );
    }
  } catch (error) {
    preflight.checks.home = {
      status: 'failed',
      url: `${BASE_URL}/`,
      httpStatus: null,
      message: formatErrorMessage(error, 'Home page check timed out'),
    };
    return await failPreflight(
      buildPreflightSummary('app_unreachable', { baseUrl: BASE_URL }),
      'app_unreachable',
    );
  }

  try {
    const healthUrl = `${BASE_URL}/api/health`;
    const healthResponse = await fetchWithTimeout(
      healthUrl,
      {},
      PREFLIGHT_TIMEOUT_MS,
      'health check',
    );
    const healthText = await healthResponse.text();
    const healthPayload = safeJsonParse(healthText);
    const healthOk = Boolean(healthResponse.ok && healthPayload?.success && healthPayload?.status === 'ok');
    preflight.checks.health = {
      status: healthOk ? 'passed' : 'failed',
      url: healthUrl,
      httpStatus: healthResponse.status,
      message: healthOk
        ? `Health check passed (version=${healthPayload?.version || 'unknown'})`
        : summarizeText(healthPayload?.error || healthText || `HTTP ${healthResponse.status}`, 500),
      payload: healthPayload,
    };

    if (!healthOk) {
      return await failPreflight(
        buildPreflightSummary('app_unreachable', { baseUrl: BASE_URL }),
        'app_unreachable',
      );
    }
  } catch (error) {
    preflight.checks.health = {
      status: 'failed',
      url: `${BASE_URL}/api/health`,
      httpStatus: null,
      message: formatErrorMessage(error, 'Health check timed out'),
    };
    return await failPreflight(
      buildPreflightSummary('app_unreachable', { baseUrl: BASE_URL }),
      'app_unreachable',
    );
  }

  try {
    const providersUrl = `${BASE_URL}/api/server-providers`;
    const providersResponse = await fetchWithTimeout(
      providersUrl,
      {},
      PREFLIGHT_TIMEOUT_MS,
      'server provider check',
    );
    const providersText = await providersResponse.text();
    const providersPayload = safeJsonParse(providersText);
    const providerInfo = providersPayload?.providers?.[PROVIDER] || null;
    preflight.checks.serverProviders = {
      status: providersResponse.ok && providersPayload?.success ? 'passed' : 'failed',
      url: providersUrl,
      httpStatus: providersResponse.status,
      message:
        providersResponse.ok && providersPayload?.success
          ? providerInfo
            ? 'Server provider metadata loaded'
            : `Provider "${PROVIDER}" not exposed by /api/server-providers`
          : summarizeText(providersPayload?.error || providersText || `HTTP ${providersResponse.status}`, 500),
      providerConfigured: Boolean(providerInfo),
      baseUrl: providerInfo?.baseUrl || null,
      modelListed: Array.isArray(providerInfo?.models) ? providerInfo.models.includes(MODEL) : null,
    };
  } catch (error) {
    preflight.checks.serverProviders = {
      status: 'failed',
      url: `${BASE_URL}/api/server-providers`,
      httpStatus: null,
      message: formatErrorMessage(error, 'Server provider check timed out'),
      providerConfigured: null,
      baseUrl: null,
      modelListed: null,
    };
  }

  try {
    const verifyUrl = `${BASE_URL}/api/verify-model`;
    const verifyResponse = await fetchWithTimeout(
      verifyUrl,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model: `${PROVIDER}:${MODEL}`,
        }),
      },
      PREFLIGHT_TIMEOUT_MS,
      'model verification',
    );
    const verifyText = await verifyResponse.text();
    const verifyPayload = safeJsonParse(verifyText);
    const verifyOk = Boolean(verifyResponse.ok && verifyPayload?.success);
    preflight.checks.verifyModel = {
      status: verifyOk ? 'passed' : 'failed',
      url: verifyUrl,
      httpStatus: verifyResponse.status,
      message: verifyOk
        ? summarizeText(verifyPayload?.message || 'Model verification passed', 500)
        : summarizeText(
            verifyPayload?.error ||
              verifyPayload?.details ||
              verifyText ||
              `HTTP ${verifyResponse.status}`,
            500,
          ),
      response: verifyOk
        ? summarizeText(verifyPayload?.response || 'OK', 500)
        : null,
    };

    if (!verifyOk) {
      const failureCategory = detectFailureCategory(preflight.checks.verifyModel.message, {
        apiKeyState: preflight.localProviderHints.apiKeyState,
        httpStatus: verifyResponse.status,
        modelListed:
          preflight.checks.serverProviders?.modelListed ?? preflight.localProviderHints.modelListed,
      });
      return await failPreflight(
        buildPreflightSummary(failureCategory, {
          provider: PROVIDER,
          model: MODEL,
          baseUrl: BASE_URL,
          providerConfigPath: preflight.localProviderHints.providerConfigPath,
        }),
        failureCategory,
      );
    }
  } catch (error) {
    const verifyMessage = formatErrorMessage(error, 'Model verification timed out');
    const failureCategory = detectFailureCategory(verifyMessage, {
      apiKeyState: preflight.localProviderHints.apiKeyState,
      httpStatus: null,
      modelListed:
        preflight.checks.serverProviders?.modelListed ?? preflight.localProviderHints.modelListed,
    });
    preflight.checks.verifyModel = {
      status: 'failed',
      url: `${BASE_URL}/api/verify-model`,
      httpStatus: null,
      message: verifyMessage,
      response: null,
    };
    return await failPreflight(
      buildPreflightSummary(failureCategory, {
        provider: PROVIDER,
        model: MODEL,
        baseUrl: BASE_URL,
        providerConfigPath: preflight.localProviderHints.providerConfigPath,
      }),
      failureCategory,
    );
  }

  preflight.status = 'passed';
  preflight.failureCategory = null;
  preflight.summary = 'Home page, /api/health, and /api/verify-model all passed.';
  preflight.completedAt = new Date().toISOString();
  await recordPreflight(preflight);
  return preflight;
}

async function resolvePlaywrightModule() {
  if (process.env.PLAYWRIGHT_MODULE) {
    return process.env.PLAYWRIGHT_MODULE;
  }

  const npxRoot = path.join(os.homedir(), '.npm', '_npx');
  const candidates = [];
  const topLevel = await fsp.readdir(npxRoot, { withFileTypes: true }).catch(() => []);
  for (const dirent of topLevel) {
    if (!dirent.isDirectory()) continue;
    const candidate = path.join(npxRoot, dirent.name, 'node_modules', 'playwright', 'index.mjs');
    try {
      const stat = await fsp.stat(candidate);
      if (stat.isFile()) {
        candidates.push({ candidate, mtimeMs: stat.mtimeMs });
      }
    } catch {
      // ignore
    }
  }

  candidates.sort((left, right) => right.mtimeMs - left.mtimeMs);
  if (candidates.length === 0) {
    throw new Error('Unable to resolve playwright module. Set PLAYWRIGHT_MODULE explicitly.');
  }

  return candidates[0].candidate;
}

const samplesDoc = yaml.load(fs.readFileSync(SAMPLES_FILE, 'utf8'));
const allSamples = Array.isArray(samplesDoc?.samples) ? samplesDoc.samples : [];
const samples = SAMPLE_IDS.size
  ? allSamples.filter((sample) => SAMPLE_IDS.has(sample.id))
  : allSamples;

if (samples.length === 0) {
  throw new Error(`No samples selected from ${SAMPLES_FILE}`);
}

async function parsePdfPayload(sample) {
  const absolutePdfPath = path.isAbsolute(sample.input_ref)
    ? sample.input_ref
    : path.join(ROOT_DIR, sample.input_ref);
  const pdfBuffer = await fsp.readFile(absolutePdfPath);

  const formData = new FormData();
  formData.set(
    'pdf',
    new File([pdfBuffer], path.basename(absolutePdfPath), { type: 'application/pdf' }),
  );
  formData.set('providerId', 'unpdf');

  const response = await fetch(`${BASE_URL}/api/parse-pdf`, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`PDF parse failed (${response.status}): ${summarizeText(errorBody, 400)}`);
  }

  const data = await response.json();
  if (!data.success || !data.data) {
    throw new Error(`PDF parse failed: ${summarizeText(JSON.stringify(data), 400)}`);
  }

  const rawText = typeof data.data.text === 'string' ? data.data.text : '';
  const pdfText =
    rawText.length > MAX_PDF_CONTENT_CHARS ? rawText.slice(0, MAX_PDF_CONTENT_CHARS) : rawText;
  const rawPdfImages = Array.isArray(data.data.metadata?.pdfImages)
    ? data.data.metadata.pdfImages
    : [];

  return {
    pdfText,
    pdfImages: [],
    imageMapping: {},
    pdfStats: {
      pdfPath: relPath(absolutePdfPath),
      textLength: rawText.length,
      truncatedTextLength: pdfText.length,
      imageCount: rawPdfImages.length,
    },
  };
}

async function waitForSettingsHydration(page) {
  await page.waitForFunction(() => {
    try {
      const raw = localStorage.getItem('settings-storage');
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      return Boolean(parsed?.state?.providerId && parsed?.state?.modelId);
    } catch {
      return false;
    }
  }, { timeout: 60_000 });
}

async function clickMenuItemByLabel(page, labels) {
  for (const label of labels) {
    const locator = page.getByText(label, { exact: true }).last();
    if (await locator.count()) {
      await locator.click();
      return;
    }
  }

  throw new Error(`Menu item not found for labels: ${labels.join(', ')}`);
}

async function captureFailureScreenshot(page, screenshotDir, name) {
  const screenshotPath = path.join(screenshotDir, name);
  try {
    await page.screenshot({ path: screenshotPath, fullPage: true });
    return relPath(screenshotPath);
  } catch {
    return null;
  }
}

async function writeSampleArtifacts(sampleDir, result) {
  const notesPath = path.join(sampleDir, 'notes.md');
  const resultPath = path.join(sampleDir, 'result.json');

  const notesLines = [
    `# ${result.sampleId}`,
    '',
    `- Status: ${result.status}`,
    `- Title: ${result.title}`,
    `- Entry path: ${result.entryPath}`,
    `- Prompt used: ${result.requirement}`,
    `- Classroom ID: ${result.classroomId || 'n/a'}`,
    `- Classroom URL: ${result.classroomUrl || 'n/a'}`,
    `- Page URL: ${result.pageUrl || 'n/a'}`,
    `- Last UI phase: ${result.lastUiPhase || 'n/a'}`,
    `- Failure detected at: ${result.failureDetectedAt || 'n/a'}`,
    `- Diagnosis summary: ${result.diagnosisSummary || 'undetermined'}`,
    `- Outline SSE diagnostics: ${
      formatOutlineSseDiagnosticNote(result.outlineSseDiagnostics) || 'none'
    }`,
    `- Screenshot paths: ${result.screenshotPaths.length ? result.screenshotPaths.join(', ') : 'none'}`,
    `- Export paths: ${result.exportPaths.length ? result.exportPaths.join(', ') : 'none'}`,
    `- Notes: ${result.notes.length ? result.notes.join(' | ') : 'none'}`,
  ];

  await fsp.writeFile(notesPath, `${notesLines.join('\n')}\n`, 'utf8');
  await fsp.writeFile(resultPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
}

async function aggregateRunArtifacts() {
  const resultFiles = [];

  async function walk(dirPath) {
    const entries = await fsp.readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile() && entry.name === 'result.json') {
        resultFiles.push(fullPath);
      }
    }
  }

  await walk(RUN_DIR);
  const results = [];
  for (const resultFile of resultFiles) {
    const raw = await fsp.readFile(resultFile, 'utf8');
    results.push(JSON.parse(raw));
  }
  results.sort((left, right) => left.sampleId.localeCompare(right.sampleId));
  const preflight = await loadPreflight();
  const derivedResults = results.map((result) => {
    const staleBlocked = isOutdatedBlockedResult(result, preflight);
    const outlineSseDiagnostics = getOutlineSseDiagnostics(result);
    const derivedIssue = deriveBaselineIssue(result, preflight);
    return {
      ...result,
      derivedIssue,
      staleBlocked,
      outlineSseDiagnostics,
    };
  });

  const scoreLines = [
    'sample_id,commit_sha,provider,model,mode,tool_policy,structure,accuracy,actionability,export_usefulness,issues',
  ];
  for (const result of derivedResults) {
    scoreLines.push(
      [
        formatCsvValue(result.sampleId),
        formatCsvValue(result.commitSha),
        formatCsvValue(result.provider),
        formatCsvValue(result.model),
        formatCsvValue(result.mode),
        formatCsvValue(result.toolPolicy),
        formatCsvValue(result.structure),
        formatCsvValue(result.accuracy),
        formatCsvValue(result.actionability),
        formatCsvValue(result.export_usefulness),
        formatCsvValue(result.derivedIssue),
      ].join(','),
    );
  }
  await fsp.writeFile(path.join(RUN_DIR, 'scores.csv'), `${scoreLines.join('\n')}\n`, 'utf8');

  const blocking = derivedResults
    .filter((result) => !result.success && !result.staleBlocked)
    .map((result) => `${result.sampleId}: ${result.derivedIssue}`);
  const nonBlocking = derivedResults
    .filter((result) => result.success && result.derivedIssue !== 'none')
    .map((result) => `${result.sampleId}: ${result.derivedIssue}`);
  const staleBlocked = derivedResults
    .filter((result) => result.staleBlocked)
    .map((result) => `${result.sampleId}: ${result.derivedIssue}`);

  const issueLines = [
    '# Baseline Issues',
    '',
    `Run ID: ${path.basename(RUN_DIR)}`,
    `Commit: ${COMMIT_SHA}`,
    `Provider: ${PROVIDER}`,
    `Model: ${MODEL}`,
    '',
  ];

  if (preflight) {
    issueLines.push('## Preflight');
    issueLines.push('');
    issueLines.push(`- Status: ${preflight.status}`);
    issueLines.push(`- Summary: ${preflight.summary || 'none'}`);
    issueLines.push(`- Failure category: ${preflight.failureCategory || 'none'}`);
    issueLines.push(`- Base URL: ${preflight.baseUrl}`);
    issueLines.push(`- Artifact path: ${relPath(PREFLIGHT_PATH)}`);
    issueLines.push('');
  }

  issueLines.push(
    '## Summary',
    '',
    `- Blocking issues: ${blocking.length ? blocking.join(' | ') : 'none'}`,
    `- Non-blocking issues: ${nonBlocking.length ? nonBlocking.join(' | ') : 'none'}`,
    `- Stale sample results: ${staleBlocked.length ? staleBlocked.join(' | ') : 'none'}`,
    '',
    '## Sample Notes',
    '',
  );

  for (const result of derivedResults) {
    issueLines.push(`### ${result.sampleId}`);
    issueLines.push('');
    issueLines.push(
      `- Symptom: ${result.success ? 'Generation and exports completed.' : result.derivedIssue}`,
    );
    issueLines.push(
      `- Likely cause: ${
        result.staleBlocked
          ? 'This sample result predates the latest passed preflight and should be rerun.'
          : !result.success &&
            result.lastUiPhase === 'outline_sse' &&
            result.outlineSseDiagnostics
          ? result.outlineSseDiagnostics.error
            ? `The outline_sse chain exhausted its retry/fallback path: ${result.outlineSseDiagnostics.error}`
            : 'The outline_sse chain did not return usable outlines.'
          : result.success && result.outlineSseDiagnostics?.fallbackUsed
            ? 'The sample succeeded only after fallback recovered the outline_sse response.'
          : result.status === 'blocked'
          ? preflight?.summary || result.issues
          : result.success
            ? 'Operational run succeeded; remaining review is qualitative.'
            : result.derivedIssue
      }`,
    );
    issueLines.push(`- Artifact path: ${relPath(path.join(RUN_DIR, result.sampleId))}`);
    issueLines.push(
      `- Outline SSE diagnostics: ${
        formatOutlineSseDiagnosticNote(result.outlineSseDiagnostics) || 'none'
      }`,
    );
    issueLines.push(
      `- Follow-up: ${
        result.staleBlocked
          ? 'Rerun this sample so its result.json matches the latest passed preflight state.'
          : !result.success &&
            result.lastUiPhase === 'outline_sse' &&
            result.outlineSseDiagnostics
          ? 'Inspect /api/generate/scene-outlines-stream diagnostics, rawPreview, and generation-preview timeout behavior before rerun.'
          : result.success && result.outlineSseDiagnostics?.fallbackUsed
            ? 'Treat this sample as recovered but not fully stable; review outline_sse diagnostics before using it as the baseline reference.'
          : result.status === 'blocked'
          ? 'Fix provider config or gateway reachability, rerun preflight, then rerun the baseline samples.'
          : result.success
            ? 'Run human rubric review before treating scores as final.'
            : 'Inspect notes.md, failure screenshot, and runtime logs before rerun.'
      }`,
    );
    issueLines.push('');
  }

  await fsp.writeFile(path.join(RUN_DIR, 'issues.md'), `${issueLines.join('\n')}\n`, 'utf8');
}

async function runSample(browser, sample) {
  const sampleDir = path.join(RUN_DIR, sample.id);
  const screenshotDir = path.join(sampleDir, 'screenshots');
  const exportDir = path.join(sampleDir, 'exports');
  await ensureDir(screenshotDir);
  await ensureDir(exportDir);

  const context = await browser.newContext({
    acceptDownloads: true,
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();

  const pageErrors = [];
  const consoleIssues = [];
  const apiTrace = [];
  const requestTrace = new WeakMap();
  const log = (message) => {
    console.log(`[${sample.id}] ${message}`);
  };

  const result = {
    sampleId: sample.id,
    title: sample.title,
    entryPath: sample.entry_path,
    inputRef: sample.input_ref,
    requirement: buildRequirement(sample),
    status: 'running',
    success: false,
    commitSha: COMMIT_SHA,
    provider: PROVIDER,
    model: MODEL,
    mode: MODE,
    toolPolicy: TOOL_POLICY_LABEL,
    structure: 1,
    accuracy: 1,
    actionability: 1,
    export_usefulness: 1,
    issues: 'not-run',
    classroomId: null,
    classroomUrl: null,
    pageUrl: null,
    pageBodyText: null,
    failureDetectedAt: null,
    lastUiPhase: null,
    screenshotPaths: [],
    exportPaths: [],
    notes: [],
    pageErrors,
    consoleIssues,
    pdfStats: null,
    apiTrace,
    outlineSseDiagnostics: null,
    diagnosisSummary: 'undetermined',
    startedAt: new Date().toISOString(),
    completedAt: null,
  };

  const ensureTraceEntry = (request) => {
    const details = findApiStage(request.url());
    if (!details) {
      return null;
    }

    let entry = requestTrace.get(request);
    if (!entry) {
      entry = {
        endpoint: details.endpoint,
        stage: details.stage,
        status: 'requested',
        startedAt: new Date().toISOString(),
        finishedAt: null,
        message: null,
        progress: null,
        error: null,
      };
      requestTrace.set(request, entry);
      apiTrace.push(entry);
    }

    result.lastUiPhase = entry.stage;
    return entry;
  };

  const updateTraceEntry = (entry, patch) => {
    if (!entry) return;
    Object.assign(entry, patch);
    result.lastUiPhase = entry.stage;
  };

  const finalizeTraceEntry = (entry, patch) => {
    if (!entry) return;
    Object.assign(entry, patch);
    entry.finishedAt = entry.finishedAt || new Date().toISOString();
    if (entry.stage === 'outline_sse' && patch?.diagnostics) {
      result.outlineSseDiagnostics = patch.diagnostics;
    }
    result.lastUiPhase = entry.stage;
  };

  page.on('pageerror', (error) => {
    if (pageErrors.length < 20) {
      pageErrors.push(summarizeText(error.message, 500));
    }
  });
  page.on('console', (msg) => {
    if (!['error', 'warning'].includes(msg.type())) return;
    if (consoleIssues.length < 20) {
      consoleIssues.push(`${msg.type()}: ${summarizeText(msg.text(), 500)}`);
    }
    console.log(`[${sample.id}] console ${msg.type()}: ${summarizeText(msg.text(), 200)}`);
  });
  page.on('request', (request) => {
    const entry = ensureTraceEntry(request);
    if (!entry) return;
    updateTraceEntry(entry, {
      status: 'requested',
      startedAt: entry.startedAt || new Date().toISOString(),
    });
  });
  page.on('response', (response) => {
    const url = response.url();
    const entry = ensureTraceEntry(response.request());
    if (entry) {
      updateTraceEntry(entry, {
        status: entry.stage === 'outline_sse' ? 'streaming' : 'response_started',
      });
    }
    if (
      url.includes('/api/generate/scene-outlines-stream') ||
      url.includes('/api/generate/scene-content') ||
      url.includes('/api/generate/scene-actions') ||
      url.includes('/api/generate/agent-profiles') ||
      url.includes('/api/generate-classroom')
    ) {
      console.log(`[${sample.id}] response ${response.status()} ${url.replace(BASE_URL, '')}`);
    }
  });
  page.on('requestfinished', (request) => {
    void (async () => {
      const entry = ensureTraceEntry(request);
      if (!entry) return;

      const response = await request.response();
      if (!response) {
        finalizeTraceEntry(entry, {
          status: 'failed',
          error: 'No response available',
        });
        return;
      }

      const details = findApiStage(request.url());
      const bodyText = await response.text().catch(() => '');

      if (details?.stage === 'outline_sse') {
        const summary = summarizeOutlineSseResponse(bodyText);
        finalizeTraceEntry(entry, summary);
        return;
      }

      const payload = safeJsonParse(bodyText);
      const summary = summarizeJsonApiResponse(
        details?.stage || entry.stage,
        response.status(),
        payload,
        bodyText,
      );
      finalizeTraceEntry(entry, summary);
    })().catch((error) => {
      const entry = requestTrace.get(request);
      finalizeTraceEntry(entry, {
        status: 'failed',
        error: summarizeText(error instanceof Error ? error.message : String(error), 500),
      });
    });
  });
  page.on('requestfailed', (request) => {
    const entry = ensureTraceEntry(request);
    if (!entry) return;
    finalizeTraceEntry(entry, {
      status: 'failed',
      error: summarizeText(request.failure()?.errorText || 'Request failed', 500),
    });
  });
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) {
      log(`navigated -> ${frame.url()}`);
    }
  });

  try {
    let pdfPayload = {
      pdfText: '',
      pdfImages: [],
      imageMapping: {},
      pdfStats: null,
    };

    if (sample.entry_path === 'pdf') {
      log(`parsing PDF ${sample.input_ref}`);
      pdfPayload = await parsePdfPayload(sample);
      result.pdfStats = pdfPayload.pdfStats;
      result.notes.push(
        `Parsed PDF with unpdf from ${pdfPayload.pdfStats.pdfPath}; text=${pdfPayload.pdfStats.truncatedTextLength} chars, images=${pdfPayload.pdfStats.imageCount}.`,
      );
      log(
        `PDF parsed; text=${pdfPayload.pdfStats.truncatedTextLength} chars images=${pdfPayload.pdfStats.imageCount}`,
      );
    }

    await page.addInitScript((locale) => {
      localStorage.setItem('locale', locale);
      localStorage.setItem('generationLanguage', locale);
    }, LOCALE);

    log('opening home page');
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    log('waiting for settings hydration');
    await waitForSettingsHydration(page);
    log('settings hydrated');
    await page.evaluate((mode) => {
      const raw = localStorage.getItem('settings-storage');
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed?.state) return;
      parsed.state.agentMode = 'preset';
      parsed.state.generationMode = mode;
      parsed.state.generationBudgetLevel = 'low';
      parsed.state.generationWebSearchEnabled = false;
      parsed.state.imageGenerationEnabled = false;
      parsed.state.videoGenerationEnabled = false;
      parsed.state.ttsEnabled = true;
      localStorage.setItem('settings-storage', JSON.stringify(parsed));
    }, MODE);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForSettingsHydration(page);
    log('settings normalized and page reloaded');

    const sessionState = {
      sessionId: `${sample.id}-${Date.now()}`,
      requirements: {
        requirement: result.requirement,
        language: LOCALE,
        mode: MODE,
        toolPolicy: TOOL_POLICY,
        webSearch: false,
      },
      pdfText: pdfPayload.pdfText,
      pdfImages: pdfPayload.pdfImages,
      imageMapping: pdfPayload.imageMapping,
      sceneOutlines: null,
      currentStep: 'generating',
    };

    await page.evaluate((state) => {
      sessionStorage.setItem('generationSession', JSON.stringify(state));
      window.location.href = '/generation-preview';
    }, sessionState);

    log('generation session injected; waiting for classroom or failure state');
    const waitOutcome = await waitForClassroomOrFailure(page, CLASSROOM_TIMEOUT_MS);
    if (waitOutcome.type === 'failure') {
      result.pageUrl = waitOutcome.pageUrl;
      result.pageBodyText = waitOutcome.bodyText;
      result.failureDetectedAt = waitOutcome.failureDetectedAt;
      throw new Error(
        `Detected failure text "${waitOutcome.matchedText}" during ${result.lastUiPhase || 'unknown_phase'}`,
      );
    }

    result.classroomUrl = page.url();
    result.classroomId = page.url().split('/').pop();
    result.pageUrl = page.url();
    log(`classroom ready: ${result.classroomId}`);

    await page.waitForLoadState('domcontentloaded');
    log('waiting for export button');
    await page.waitForFunction(
      (titles) => {
        return Array.from(document.querySelectorAll('button[title]')).some((element) => {
          const title = element.getAttribute('title');
          return titles.includes(title) && !element.disabled;
        });
      },
      EXPORT_BUTTON_TITLES,
      { timeout: EXPORT_TIMEOUT_MS },
    );
    log('export button enabled');

    const classroomScreenshot = path.join(screenshotDir, 'classroom.png');
    await page.screenshot({ path: classroomScreenshot, fullPage: true });
    result.screenshotPaths.push(relPath(classroomScreenshot));

    const exportButton = page.locator(
      EXPORT_BUTTON_TITLES.map((title) => `button[title="${title}"]`).join(', '),
    );

    const pptxDownloadPromise = page.waitForEvent('download', { timeout: 120_000 });
    await exportButton.first().click();
    await clickMenuItemByLabel(page, EXPORT_MENU_LABELS.pptx);
    const pptxDownload = await pptxDownloadPromise;
    const pptxPath = path.join(exportDir, 'slides.pptx');
    await pptxDownload.saveAs(pptxPath);
    result.exportPaths.push(relPath(pptxPath));
    log('PPTX exported');

    await page.waitForFunction(
      (titles) => {
        return Array.from(document.querySelectorAll('button[title]')).some((element) => {
          const title = element.getAttribute('title');
          return titles.includes(title) && !element.disabled;
        });
      },
      EXPORT_BUTTON_TITLES,
      { timeout: 120_000 },
    );

    const resourcePackDownloadPromise = page.waitForEvent('download', { timeout: 120_000 });
    await exportButton.first().click();
    await clickMenuItemByLabel(page, EXPORT_MENU_LABELS.resourcePack);
    const resourcePackDownload = await resourcePackDownloadPromise;
    const resourcePackPath = path.join(exportDir, 'resource-pack.zip');
    await resourcePackDownload.saveAs(resourcePackPath);
    result.exportPaths.push(relPath(resourcePackPath));
    log('resource pack exported');

    const scores = scoreSample(true, result.exportPaths.length);
    result.status = 'succeeded';
    result.success = true;
    result.structure = scores.structure;
    result.accuracy = scores.accuracy;
    result.actionability = scores.actionability;
    result.export_usefulness = scores.export_usefulness;
    result.issues =
      consoleIssues.length > 0 || pageErrors.length > 0
        ? 'Succeeded with browser/runtime warnings; review notes.'
        : 'none';
    if (result.outlineSseDiagnostics?.fallbackUsed) {
      result.issues = deriveBaselineIssue(result, null);
    }
    result.notes.push(
      'Provisional rubric scores are operational placeholders (3 on success, 1 on failure) pending human content review.',
    );
    const outlineNote = formatOutlineSseDiagnosticNote(result.outlineSseDiagnostics);
    if (outlineNote) {
      result.notes.push(outlineNote);
    }
    if (consoleIssues.length > 0) {
      result.notes.push(`Console issues: ${consoleIssues.join(' | ')}`);
    }
    if (pageErrors.length > 0) {
      result.notes.push(`Page errors: ${pageErrors.join(' | ')}`);
    }
  } catch (error) {
    const failureScreenshot = await captureFailureScreenshot(page, screenshotDir, 'failure.png');
    if (failureScreenshot) {
      result.screenshotPaths.push(failureScreenshot);
    }

    const message = error instanceof Error ? error.message : String(error);
    result.status = 'failed';
    result.success = false;
    result.structure = 1;
    result.accuracy = 1;
    result.actionability = 1;
    result.export_usefulness = 1;
    result.pageUrl = result.pageUrl || page.url();
    if (!result.pageBodyText) {
      result.pageBodyText = await readPageBodyText(page);
    }
    if (!result.failureDetectedAt) {
      result.failureDetectedAt = new Date().toISOString();
    }
    result.issues = summarizeText(message, 500);
    if (result.lastUiPhase === 'outline_sse' && result.outlineSseDiagnostics) {
      result.issues = deriveBaselineIssue(result, null);
      result.diagnosisSummary = 'outline_sse_stability_failure';
    } else if (
      /Timeout .* while waiting for classroom or failure state/.test(message) &&
      result.pageUrl?.includes('/generation-preview')
    ) {
      result.diagnosisSummary = 'generation_preview_timeout';
    }
    result.notes.push(`Failure: ${summarizeText(message, 500)}`);
    if (result.lastUiPhase) {
      result.notes.push(`Last UI phase: ${result.lastUiPhase}`);
    }
    const outlineNote = formatOutlineSseDiagnosticNote(result.outlineSseDiagnostics);
    if (outlineNote) {
      result.notes.push(outlineNote);
    }
    if (consoleIssues.length > 0) {
      result.notes.push(`Console issues: ${consoleIssues.join(' | ')}`);
    }
    if (pageErrors.length > 0) {
      result.notes.push(`Page errors: ${pageErrors.join(' | ')}`);
    }
  } finally {
    result.pageUrl = result.pageUrl || page.url();
    result.completedAt = new Date().toISOString();
    await writeSampleArtifacts(sampleDir, result);
    await context.close();
  }

  return result;
}

async function main() {
  await ensureDir(RUN_DIR);
  const preflight = await runPreflight();
  console.log(
    `Preflight ${preflight.status}: ${preflight.summary} (${relPath(PREFLIGHT_PATH)})`,
  );

  if (preflight.status !== 'passed') {
    await writeBlockedResults(preflight);
    await aggregateRunArtifacts();
    process.exitCode = 1;
    return;
  }

  if (PREFLIGHT_ONLY) {
    await aggregateRunArtifacts();
    return;
  }

  const playwrightModule = await resolvePlaywrightModule();
  const { chromium } = await import(playwrightModule);
  const browser = await chromium.launch({ headless: true });

  const results = [];
  try {
    for (const sample of samples) {
      console.log(`Running sample ${sample.id} (${sample.entry_path}) against ${BASE_URL}`);
      const result = await runSample(browser, sample);
      results.push(result);
      console.log(
        `${sample.id}: ${result.status} (${result.exportPaths.length} exports, ${result.screenshotPaths.length} screenshots)`,
      );
      if (!result.success) {
        console.log(`  issue: ${result.issues}`);
      }
    }
  } finally {
    await browser.close();
  }

  await aggregateRunArtifacts();

  const failedCount = results.filter((result) => !result.success).length;
  console.log(
    `Completed ${results.length} sample(s); failures=${failedCount}. Run dir: ${relPath(RUN_DIR)}`,
  );

  if (failedCount > 0) {
    process.exitCode = 1;
  }
}

await main();
