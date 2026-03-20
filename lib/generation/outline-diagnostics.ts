import type {
  OutlineFailureKind,
  OutlineSseDiagnostics,
  SceneOutline,
} from '../types/generation.ts';
import { parseJsonResponse } from './json-repair.ts';

export type { OutlineFailureKind, OutlineSseDiagnostics } from '../types/generation.ts';

export interface OutlineRetryEventPayload {
  type: 'retry';
  attempt: number;
  maxAttempts: number;
  failureKind: OutlineFailureKind;
  model: string;
  rawPreview: string;
  fallbackUsed: boolean;
  error: string;
}

export interface OutlineErrorEventPayload {
  type: 'error';
  attempt: number;
  maxAttempts: number;
  failureKind: OutlineFailureKind;
  model: string;
  rawPreview: string;
  fallbackUsed: boolean;
  error: string;
}

export interface OutlineDoneEventPayload {
  type: 'done';
  outlines: SceneOutline[];
  diagnostics: OutlineSseDiagnostics;
}

export function buildOutlineSseDiagnostics(params: {
  finalEventType: OutlineSseDiagnostics['finalEventType'];
  attemptCount?: number;
  retryCount?: number;
  outlineCount?: number;
  failureKind?: OutlineFailureKind;
  rawPreview?: string;
  fallbackUsed?: boolean;
  error?: string;
  model?: string;
}): OutlineSseDiagnostics {
  const attemptCount =
    typeof params.attemptCount === 'number' && params.attemptCount > 0
      ? Math.trunc(params.attemptCount)
      : 0;
  const retryCount =
    typeof params.retryCount === 'number' && params.retryCount >= 0
      ? Math.trunc(params.retryCount)
      : Math.max(attemptCount - 1, 0);
  const outlineCount =
    typeof params.outlineCount === 'number' && params.outlineCount >= 0
      ? Math.trunc(params.outlineCount)
      : 0;

  return {
    finalEventType: params.finalEventType,
    retryCount,
    outlineCount,
    attemptCount,
    failureKind: params.failureKind,
    rawPreview: summarizeOutlineRawPreview(params.rawPreview || '', 500),
    fallbackUsed: Boolean(params.fallbackUsed),
    error: cleanInline(params.error) || undefined,
    model: cleanInline(params.model) || undefined,
  };
}

export function summarizeOutlineRawPreview(text: string, maxLength = 240): string {
  const normalized = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return '';
  return normalized.length <= maxLength
    ? normalized
    : `${normalized.slice(0, maxLength - 1).trim()}...`;
}

export function extractNewOutlines(buffer: string, alreadyParsed: number): SceneOutline[] {
  const results: SceneOutline[] = [];

  const stripped = buffer.replace(/^[\s\S]*?(?=\[)/, '');
  const arrayStart = stripped.indexOf('[');
  if (arrayStart === -1) return results;

  let depth = 0;
  let objectStart = -1;
  let inString = false;
  let escaped = false;
  let objectCount = 0;

  for (let i = arrayStart + 1; i < stripped.length; i++) {
    const char = stripped[i];

    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === '\\' && inString) {
      escaped = true;
      continue;
    }
    if (char === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;

    if (char === '{') {
      if (depth === 0) objectStart = i;
      depth++;
    } else if (char === '}') {
      depth--;
      if (depth === 0 && objectStart >= 0) {
        objectCount++;
        if (objectCount > alreadyParsed) {
          try {
            const obj = JSON.parse(stripped.substring(objectStart, i + 1));
            results.push(obj);
          } catch {
            // Ignore incomplete objects until the stream has more content.
          }
        }
        objectStart = -1;
      }
    }
  }

  return results;
}

export function parseOutlineArrayFromText(text: string): SceneOutline[] | null {
  const parsed = parseJsonResponse<SceneOutline[]>(text);
  return Array.isArray(parsed) ? parsed : null;
}

export function classifyOutlineFailure(params: {
  rawText?: string;
  error?: unknown;
  requestAborted?: boolean;
}): {
  failureKind: OutlineFailureKind;
  error: string;
  rawPreview: string;
} {
  const rawText = String(params.rawText || '');
  const rawPreview = summarizeOutlineRawPreview(rawText);

  if (params.requestAborted) {
    return {
      failureKind: 'client_abort',
      error: 'Client disconnected during outline generation',
      rawPreview,
    };
  }

  if (params.error) {
    const message =
      params.error instanceof Error ? params.error.message : String(params.error || 'Unknown error');
    return {
      failureKind: 'stream_error',
      error: message,
      rawPreview,
    };
  }

  if (!rawText.trim()) {
    return {
      failureKind: 'empty_response',
      error: 'LLM returned empty response',
      rawPreview,
    };
  }

  return {
    failureKind: 'unparseable_response',
    error: 'LLM response could not be parsed into outlines',
    rawPreview,
  };
}

function cleanInline(text: string | undefined): string {
  return String(text || '').replace(/\s+/g, ' ').trim();
}
