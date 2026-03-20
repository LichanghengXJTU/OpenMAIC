import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { parseOutlineSseTrace, summarizeText } from '../../../lib/baseline/outline-sse-diagnostics.mjs';

const require = createRequire(import.meta.url);
const yaml = require('js-yaml');

const ROOT_DIR = process.cwd();
const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:3001';
const RUN_DIR = process.env.RUN_DIR;
const SAMPLE_ID = process.env.SAMPLE_ID || 'topic-01';
const SAMPLES_FILE = process.env.SAMPLES_FILE || path.join(ROOT_DIR, 'docs/baseline/samples.yml');
const PROVIDER = process.env.PROVIDER || 'openai';
const MODEL = process.env.MODEL || 'gpt-5-mini';
const MODE = 'lesson';
const LOCALE = 'en-US';
const DIRECT_OUTLINE_TIMEOUT_MS = Number(process.env.DIRECT_OUTLINE_TIMEOUT_MS || 10 * 60 * 1000);
const DIRECT_CLASSROOM_TIMEOUT_MS = Number(
  process.env.DIRECT_CLASSROOM_TIMEOUT_MS || 12 * 60 * 1000,
);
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

if (!RUN_DIR) {
  throw new Error('RUN_DIR is required');
}

const samplesDoc = yaml.load(fs.readFileSync(SAMPLES_FILE, 'utf8'));
const allSamples = Array.isArray(samplesDoc?.samples) ? samplesDoc.samples : [];
const sample = allSamples.find((entry) => entry.id === SAMPLE_ID);

if (!sample) {
  throw new Error(`Sample ${SAMPLE_ID} not found in ${SAMPLES_FILE}`);
}

if (sample.entry_path !== 'topic') {
  throw new Error(`Direct API diagnosis currently supports topic samples only, got ${sample.entry_path}`);
}

function buildRequirement(targetSample) {
  return String(targetSample.input_ref);
}

function safeJsonParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function ensureDir(dirPath) {
  await fsp.mkdir(dirPath, { recursive: true });
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildUiLikeHeaders() {
  return {
    'Content-Type': 'application/json',
    'x-model': `${PROVIDER}:${MODEL}`,
    'x-api-key': process.env.API_KEY || '',
    'x-base-url': process.env.MODEL_BASE_URL || '',
    'x-provider-type': process.env.PROVIDER_TYPE || '',
    'x-requires-api-key': process.env.REQUIRES_API_KEY || 'false',
    'x-image-generation-enabled': 'false',
    'x-video-generation-enabled': 'false',
  };
}

function extractApiData(payload) {
  if (payload && typeof payload === 'object' && payload.data && typeof payload.data === 'object') {
    return payload.data;
  }
  return payload;
}

async function runSceneOutlinesDiagnosis(targetSample) {
  const requirement = buildRequirement(targetSample);
  const requestBody = {
    requirements: {
      requirement,
      language: LOCALE,
      mode: MODE,
      toolPolicy: TOOL_POLICY,
      webSearch: false,
    },
    pdfText: '',
    pdfImages: [],
    imageMapping: {},
  };

  const startedAt = new Date().toISOString();
  let statusCode = null;
  let responseText = '';
  let requestError = null;

  try {
    const response = await fetch(`${BASE_URL}/api/generate/scene-outlines-stream`, {
      method: 'POST',
      headers: buildUiLikeHeaders(),
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(DIRECT_OUTLINE_TIMEOUT_MS),
    });

    statusCode = response.status;
    responseText = await response.text();
  } catch (error) {
    requestError = error instanceof Error ? error.message : String(error);
  }

  const parsed = parseOutlineSseTrace(responseText);
  const emptyResponseDetected =
    parsed.failureKind === 'empty_response' ||
    /LLM returned empty response/.test(parsed.error || '') ||
    /LLM returned empty response/.test(responseText);

  return {
    sampleId: targetSample.id,
    title: targetSample.title,
    endpoint: '/api/generate/scene-outlines-stream',
    baseUrl: BASE_URL,
    startedAt,
    completedAt: new Date().toISOString(),
    request: requestBody,
    response: {
      statusCode,
      requestError,
      finalEventType: parsed.finalEventType,
      retryCount: parsed.retryCount,
      attemptCount: parsed.attemptCount,
      outlineCount: parsed.outlineCount,
      error: parsed.error,
      failureKind: parsed.failureKind,
      rawPreview: parsed.rawPreview,
      fallbackUsed: parsed.fallbackUsed,
      diagnostics: {
        finalEventType: parsed.finalEventType,
        retryCount: parsed.retryCount,
        attemptCount: parsed.attemptCount,
        outlineCount: parsed.outlineCount,
        error: parsed.error,
        failureKind: parsed.failureKind,
        rawPreview: parsed.rawPreview,
        fallbackUsed: parsed.fallbackUsed,
        model: parsed.model,
      },
      bodyPreview: responseText ? summarizeText(responseText, 1200) : null,
      events: parsed.events,
    },
    success: !requestError && statusCode != null && statusCode < 400 && parsed.finalEventType === 'done',
    emptyResponseDetected,
  };
}

async function runClassroomDiagnosis(targetSample) {
  const requirement = buildRequirement(targetSample);
  const requestBody = {
    requirement,
    language: LOCALE,
    enableWebSearch: false,
    enableImageGeneration: false,
    enableVideoGeneration: false,
    enableTTS: true,
    agentMode: 'default',
  };

  const startedAt = new Date().toISOString();
  let submitStatusCode = null;
  let submitError = null;
  let submitPayload = null;

  try {
    const response = await fetch(`${BASE_URL}/api/generate-classroom`, {
      method: 'POST',
      headers: buildUiLikeHeaders(),
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(60_000),
    });

    submitStatusCode = response.status;
    submitPayload = safeJsonParse(await response.text());
  } catch (error) {
    submitError = error instanceof Error ? error.message : String(error);
  }

  const submitData = extractApiData(submitPayload);
  const polls = [];
  let finalStatus = submitData?.status || 'failed';
  let finalStep = submitData?.step || 'queued';
  let finalProgress = typeof submitData?.progress === 'number' ? submitData.progress : null;
  let finalMessage = submitData?.message ? summarizeText(submitData.message, 500) : null;
  let finalError = submitData?.error ? summarizeText(submitData.error, 500) : submitError;
  let finalResult = submitData?.result || null;
  let lastObservedStep = submitData?.step || 'queued';
  let lastMeaningfulStep =
    submitData?.step && !['queued', 'failed', 'completed'].includes(submitData.step)
      ? submitData.step
      : null;

  const pollUrl = submitData?.pollUrl;
  const pollIntervalMs =
    typeof submitData?.pollIntervalMs === 'number' ? submitData.pollIntervalMs : 5000;
  const pollDeadline = Date.now() + DIRECT_CLASSROOM_TIMEOUT_MS;

  while (pollUrl && Date.now() < pollDeadline) {
    await sleep(pollIntervalMs);

    let pollStatusCode = null;
    let pollPayload = null;
    let pollError = null;

    try {
      const pollResponse = await fetch(pollUrl, {
        headers: buildUiLikeHeaders(),
        signal: AbortSignal.timeout(60_000),
      });
      pollStatusCode = pollResponse.status;
      pollPayload = safeJsonParse(await pollResponse.text());
    } catch (error) {
      pollError = error instanceof Error ? error.message : String(error);
    }

    const pollData = extractApiData(pollPayload);
    const snapshot = {
      polledAt: new Date().toISOString(),
      statusCode: pollStatusCode,
      status: pollData?.status || 'failed',
      step: pollData?.step || null,
      progress: typeof pollData?.progress === 'number' ? pollData.progress : null,
      message: pollData?.message ? summarizeText(pollData.message, 500) : null,
      error: pollData?.error ? summarizeText(pollData.error, 500) : pollError,
      result: pollData?.result || null,
      done: pollData?.done === true,
    };

    polls.push(snapshot);

    finalStatus = snapshot.status;
    finalStep = snapshot.step || finalStep;
    finalProgress = snapshot.progress;
    finalMessage = snapshot.message || finalMessage;
    finalError = snapshot.error || finalError;
    finalResult = snapshot.result || finalResult;
    lastObservedStep = snapshot.step || lastObservedStep;
    if (snapshot.step && !['queued', 'failed', 'completed'].includes(snapshot.step)) {
      lastMeaningfulStep = snapshot.step;
    }

    if (snapshot.done || snapshot.status === 'succeeded' || snapshot.status === 'failed') {
      break;
    }
  }

  if (pollUrl && Date.now() >= pollDeadline && finalStatus !== 'succeeded' && finalStatus !== 'failed') {
    finalStatus = 'timeout';
    finalError = `Polling exceeded ${DIRECT_CLASSROOM_TIMEOUT_MS}ms`;
  }

  return {
    sampleId: targetSample.id,
    title: targetSample.title,
    endpoint: '/api/generate-classroom',
    baseUrl: BASE_URL,
    startedAt,
    completedAt: new Date().toISOString(),
    request: requestBody,
    submit: {
      statusCode: submitStatusCode,
      error: submitError,
      data: submitData || null,
    },
    polls,
    final: {
      status: finalStatus,
      step: finalStep,
      progress: finalProgress,
      message: finalMessage,
      error: finalError,
      result: finalResult,
      lastObservedStep,
      lastMeaningfulStep,
    },
    success: finalStatus === 'succeeded',
  };
}

function determineDiagnosisSummary(existingResult, outlineDiagnosis, classroomDiagnosis) {
  const uiFailed = existingResult?.success === false;
  const outlineFailure =
    outlineDiagnosis.response.finalEventType !== 'done' &&
    Boolean(outlineDiagnosis.response.failureKind || outlineDiagnosis.response.error);
  const classroomOutlineFailure =
    classroomDiagnosis.final.status === 'failed' &&
    classroomDiagnosis.final.lastMeaningfulStep === 'generating_outlines';

  if (outlineFailure || outlineDiagnosis.emptyResponseDetected || classroomOutlineFailure) {
    return 'outline_sse_stability_failure';
  }

  if (uiFailed && outlineDiagnosis.success && classroomDiagnosis.success) {
    return 'ui_chain_failure';
  }

  return 'undetermined';
}

async function updateResultJson(sampleDir, diagnosisSummary, outlineDiagnosis) {
  const resultPath = path.join(sampleDir, 'result.json');

  let result = null;
  try {
    result = safeJsonParse(await fsp.readFile(resultPath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }
  }

  const nextResult =
    result && typeof result === 'object'
      ? {
          ...result,
          diagnosisSummary,
          outlineSseDiagnostics:
            outlineDiagnosis?.response?.diagnostics || result.outlineSseDiagnostics || null,
        }
      : {
          sampleId: sample.id,
          title: sample.title,
          entryPath: sample.entry_path,
          inputRef: sample.input_ref,
          requirement: buildRequirement(sample),
          status: 'not-run',
          success: false,
          diagnosisSummary,
          outlineSseDiagnostics: outlineDiagnosis?.response?.diagnostics || null,
        };

  await fsp.writeFile(resultPath, `${JSON.stringify(nextResult, null, 2)}\n`, 'utf8');
  return nextResult;
}

async function main() {
  const sampleDir = path.join(RUN_DIR, sample.id);
  await ensureDir(sampleDir);

  const outlinesDiagnosis = await runSceneOutlinesDiagnosis(sample);
  const classroomDiagnosis = await runClassroomDiagnosis(sample);

  const existingResultPath = path.join(sampleDir, 'result.json');
  let existingResult = null;
  try {
    existingResult = safeJsonParse(await fsp.readFile(existingResultPath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }
  }

  const diagnosisSummary = determineDiagnosisSummary(
    existingResult,
    outlinesDiagnosis,
    classroomDiagnosis,
  );

  await fsp.writeFile(
    path.join(sampleDir, 'direct-api-scene-outlines.json'),
    `${JSON.stringify(outlinesDiagnosis, null, 2)}\n`,
    'utf8',
  );
  await fsp.writeFile(
    path.join(sampleDir, 'direct-api-classroom.json'),
    `${JSON.stringify(classroomDiagnosis, null, 2)}\n`,
    'utf8',
  );

  const updatedResult = await updateResultJson(sampleDir, diagnosisSummary, outlinesDiagnosis);

  console.log(
    JSON.stringify(
      {
        sampleId: sample.id,
        diagnosisSummary,
        uiSuccess: updatedResult.success ?? false,
        directOutlineSuccess: outlinesDiagnosis.success,
        directClassroomSuccess: classroomDiagnosis.success,
        outlineFailureKind: outlinesDiagnosis.response.failureKind,
        outlineAttemptCount: outlinesDiagnosis.response.attemptCount,
      },
      null,
      2,
    ),
  );
}

await main();
