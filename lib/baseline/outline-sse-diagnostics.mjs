function safeJsonParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function summarizeText(text, maxLength = 240) {
  const normalized = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  return normalized.length <= maxLength
    ? normalized
    : `${normalized.slice(0, maxLength - 1).trim()}...`;
}

function normalizePositiveInteger(value) {
  const normalized = Number(value);
  return Number.isFinite(normalized) && normalized > 0 ? Math.trunc(normalized) : 0;
}

function normalizeOutlineDiagnostics(value) {
  if (!value || typeof value !== 'object') return null;

  const diagnostics = {
    finalEventType: typeof value.finalEventType === 'string' ? value.finalEventType : 'none',
    retryCount: normalizePositiveInteger(value.retryCount),
    outlineCount: normalizePositiveInteger(value.outlineCount),
    attemptCount: normalizePositiveInteger(value.attemptCount),
    failureKind:
      typeof value.failureKind === 'string' && value.failureKind
        ? value.failureKind
        : null,
    rawPreview:
      typeof value.rawPreview === 'string' && value.rawPreview
        ? summarizeText(value.rawPreview, 500)
        : '',
    fallbackUsed: Boolean(value.fallbackUsed),
    error: typeof value.error === 'string' && value.error ? summarizeText(value.error, 500) : null,
    model: typeof value.model === 'string' && value.model ? value.model : null,
  };

  if (diagnostics.attemptCount === 0 && diagnostics.finalEventType !== 'none') {
    diagnostics.attemptCount = diagnostics.retryCount > 0 ? diagnostics.retryCount + 1 : 1;
  }

  return diagnostics;
}

export function parseOutlineSseTrace(text, options = {}) {
  const eventLimit = normalizePositiveInteger(options.eventLimit) || 50;
  const lines = String(text || '').split('\n');
  const events = [];
  let retryCount = 0;
  let outlineCount = 0;
  let finalEventType = 'none';
  let error = null;
  let failureKind = null;
  let fallbackUsed = false;
  let rawPreview = '';
  let attemptCount = 0;
  let model = null;

  const pushEvent = (event) => {
    if (events.length < eventLimit) {
      events.push(event);
    }
  };

  for (const line of lines) {
    if (!line.startsWith('data: ')) continue;
    const payload = safeJsonParse(line.slice(6));
    if (!payload || typeof payload !== 'object') continue;

    if (payload.type === 'outline') {
      outlineCount += 1;
      finalEventType = 'outline';
      pushEvent({
        type: 'outline',
        index: payload.index ?? outlineCount - 1,
      });
      continue;
    }

    if (payload.type === 'retry') {
      retryCount += 1;
      finalEventType = 'retry';
      attemptCount = Math.max(attemptCount, normalizePositiveInteger(payload.attempt));
      failureKind =
        typeof payload.failureKind === 'string' && payload.failureKind
          ? payload.failureKind
          : failureKind;
      rawPreview =
        typeof payload.rawPreview === 'string' && payload.rawPreview
          ? summarizeText(payload.rawPreview, 500)
          : rawPreview;
      fallbackUsed = fallbackUsed || Boolean(payload.fallbackUsed);
      model = typeof payload.model === 'string' && payload.model ? payload.model : model;
      pushEvent({
        type: 'retry',
        attempt: normalizePositiveInteger(payload.attempt) || retryCount,
        maxAttempts: normalizePositiveInteger(payload.maxAttempts) || null,
        failureKind,
      });
      continue;
    }

    if (payload.type === 'done') {
      const diagnostics = normalizeOutlineDiagnostics(payload.diagnostics);
      finalEventType = 'done';
      outlineCount = Array.isArray(payload.outlines) ? payload.outlines.length : outlineCount;
      attemptCount = Math.max(attemptCount, diagnostics?.attemptCount || 0);
      failureKind = diagnostics?.failureKind || failureKind;
      rawPreview = diagnostics?.rawPreview || rawPreview;
      fallbackUsed = fallbackUsed || Boolean(diagnostics?.fallbackUsed);
      model = diagnostics?.model || model;
      pushEvent({
        type: 'done',
        outlineCount,
        fallbackUsed,
      });
      continue;
    }

    if (payload.type === 'error') {
      finalEventType = 'error';
      attemptCount = Math.max(attemptCount, normalizePositiveInteger(payload.attempt));
      failureKind =
        typeof payload.failureKind === 'string' && payload.failureKind
          ? payload.failureKind
          : failureKind;
      rawPreview =
        typeof payload.rawPreview === 'string' && payload.rawPreview
          ? summarizeText(payload.rawPreview, 500)
          : rawPreview;
      fallbackUsed = fallbackUsed || Boolean(payload.fallbackUsed);
      model = typeof payload.model === 'string' && payload.model ? payload.model : model;
      error = payload.error ? summarizeText(payload.error, 500) : 'Unknown SSE error';
      pushEvent({
        type: 'error',
        error,
        failureKind,
      });
    }
  }

  if (attemptCount === 0 && finalEventType !== 'none') {
    attemptCount = retryCount > 0 ? retryCount + 1 : 1;
  }

  return {
    events,
    retryCount,
    outlineCount,
    attemptCount,
    finalEventType,
    error,
    failureKind,
    rawPreview,
    fallbackUsed,
    model,
  };
}

export function summarizeOutlineSseResponse(text) {
  const diagnostics = parseOutlineSseTrace(text);
  const summaryParts = [
    `finalEvent=${diagnostics.finalEventType}`,
    `attempts=${diagnostics.attemptCount}`,
    `retries=${diagnostics.retryCount}`,
    `outlines=${diagnostics.outlineCount}`,
  ];

  if (diagnostics.failureKind) {
    summaryParts.push(`failureKind=${diagnostics.failureKind}`);
  }
  if (diagnostics.fallbackUsed) {
    summaryParts.push('fallbackUsed=true');
  }

  return {
    status: diagnostics.finalEventType === 'done' ? 'succeeded' : 'failed',
    message: summaryParts.join('; '),
    progress: null,
    error: diagnostics.error,
    diagnostics,
  };
}

export function getOutlineSseDiagnostics(result) {
  const topLevelDiagnostics = normalizeOutlineDiagnostics(result?.outlineSseDiagnostics);
  if (topLevelDiagnostics) return topLevelDiagnostics;

  const traceDiagnostics = normalizeOutlineDiagnostics(
    Array.isArray(result?.apiTrace)
      ? result.apiTrace.find((entry) => entry?.stage === 'outline_sse')?.diagnostics
      : null,
  );
  return traceDiagnostics;
}

export function formatOutlineSseDiagnosticNote(diagnostics) {
  const normalized = normalizeOutlineDiagnostics(diagnostics);
  if (!normalized) return null;

  const parts = [
    `outline_sse finalEvent=${normalized.finalEventType}`,
    `attempts=${normalized.attemptCount}`,
    `retries=${normalized.retryCount}`,
    `outlines=${normalized.outlineCount}`,
  ];

  if (normalized.failureKind) parts.push(`failureKind=${normalized.failureKind}`);
  if (normalized.fallbackUsed) parts.push('fallbackUsed=true');
  if (normalized.rawPreview) parts.push(`preview=${normalized.rawPreview}`);

  return parts.join('; ');
}

export function buildOutlineSseIssue(diagnostics, options = {}) {
  const normalized = normalizeOutlineDiagnostics(diagnostics);
  if (!normalized) return null;

  const success = Boolean(options.success);
  const parts = [];
  if (normalized.failureKind) parts.push(normalized.failureKind);
  parts.push(`attempts=${normalized.attemptCount}`);
  if (normalized.fallbackUsed) parts.push('fallbackUsed=true');
  if (normalized.error && !success) parts.push(`error=${normalized.error}`);
  if (normalized.rawPreview) parts.push(`preview=${normalized.rawPreview}`);

  return `${success ? 'outline_sse recovered via fallback' : 'outline_sse stability failure'}: ${parts.join('; ')}`;
}

function parseIsoTimestamp(value) {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

export function isOutdatedBlockedResult(result, preflight) {
  if (!preflight || preflight.status !== 'passed' || result.status !== 'blocked') {
    return false;
  }

  const resultTime = parseIsoTimestamp(result.completedAt);
  const preflightTime = parseIsoTimestamp(preflight.completedAt);
  if (resultTime == null || preflightTime == null) return false;
  return resultTime < preflightTime;
}

export function deriveBaselineIssue(result, preflight) {
  if (isOutdatedBlockedResult(result, preflight)) {
    return `Stale blocked result predates latest passed preflight: rerun sample ${result.sampleId}.`;
  }

  const diagnostics = getOutlineSseDiagnostics(result);
  if (!result.success && diagnostics && result.lastUiPhase === 'outline_sse') {
    return buildOutlineSseIssue(diagnostics) || result.issues;
  }

  if (result.success && diagnostics?.fallbackUsed) {
    return buildOutlineSseIssue(diagnostics, { success: true }) || result.issues;
  }

  return result.issues;
}
