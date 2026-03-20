function normalizeWhitespace(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function redactSensitiveText(text) {
  let redacted = String(text || '');

  redacted = redacted.replace(/\bsk-[A-Za-z0-9_-]+\b/g, 'sk-***');
  redacted = redacted.replace(/\bBearer\s+[A-Za-z0-9._-]+\b/gi, 'Bearer ***');
  redacted = redacted.replace(
    /\b((?:api|access|auth)[-_ ]?key(?: provided)?\s*[:=]\s*)([^\s,;]+)/gi,
    '$1***',
  );

  return normalizeWhitespace(redacted);
}

export function normalizeProviderVerificationError(error) {
  const sanitizedMessage = redactSensitiveText(error instanceof Error ? error.message : error);
  const haystack = sanitizedMessage.toLowerCase();

  if (
    haystack.includes('incorrect api key provided') ||
    haystack.includes('invalid api key') ||
    haystack.includes('invalid_api_key') ||
    haystack.includes('invalid or expired') ||
    haystack.includes('unauthorized') ||
    haystack.includes('forbidden') ||
    haystack.includes('authentication failed') ||
    haystack.includes('auth failed') ||
    haystack.includes('401') ||
    haystack.includes('403')
  ) {
    return {
      kind: 'authentication_failed',
      message: 'API key is invalid or expired',
      sanitizedMessage,
    };
  }

  if (
    haystack.includes('model not found') ||
    haystack.includes('api endpoint error') ||
    haystack.includes('does not exist') ||
    haystack.includes('404') ||
    haystack.includes('not found')
  ) {
    return {
      kind: 'model_not_found',
      message: 'Model not found or API endpoint error',
      sanitizedMessage,
    };
  }

  if (haystack.includes('429') || haystack.includes('rate limit')) {
    return {
      kind: 'rate_limited',
      message: 'API rate limit exceeded, please try again later',
      sanitizedMessage,
    };
  }

  if (haystack.includes('timed out') || haystack.includes('timeout')) {
    return {
      kind: 'timeout',
      message: 'Connection timed out, please check your network',
      sanitizedMessage,
    };
  }

  if (
    haystack.includes('cannot connect') ||
    haystack.includes('econnrefused') ||
    haystack.includes('enotfound') ||
    haystack.includes('fetch failed') ||
    haystack.includes('network error')
  ) {
    return {
      kind: 'gateway_unreachable',
      message: 'Cannot connect to API server, please check the Base URL',
      sanitizedMessage,
    };
  }

  return {
    kind: 'unknown',
    message: sanitizedMessage || 'Connection failed',
    sanitizedMessage,
  };
}

export function classifyApiKeyState(value) {
  const normalized = normalizeWhitespace(value);
  if (!normalized) return 'missing';
  if (/replace[-_ ]?me|placeholder/i.test(normalized)) return 'placeholder';
  return 'configured';
}

export function detectFailureCategory(message, context = {}) {
  const haystack = normalizeWhitespace(message).toLowerCase();
  const httpStatus = Number.isFinite(context.httpStatus) ? Number(context.httpStatus) : null;

  if (context.apiKeyState === 'placeholder') {
    return 'placeholder_api_key';
  }

  if (
    context.apiKeyState === 'missing' ||
    haystack.includes('api key required') ||
    haystack.includes('missing api key') ||
    haystack.includes('set the appropriate key')
  ) {
    return 'missing_api_key';
  }

  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    haystack.includes('incorrect api key provided') ||
    haystack.includes('invalid api key') ||
    haystack.includes('invalid_api_key') ||
    haystack.includes('invalid or expired') ||
    haystack.includes('unauthorized') ||
    haystack.includes('forbidden') ||
    haystack.includes('authentication failed') ||
    haystack.includes('401') ||
    haystack.includes('403')
  ) {
    return 'authentication_failed';
  }

  if (
    httpStatus === 404 ||
    haystack.includes('model not found') ||
    haystack.includes('api endpoint error') ||
    haystack.includes('404') ||
    context.modelListed === false
  ) {
    return 'model_not_found';
  }

  if (
    haystack.includes('timed out') ||
    haystack.includes('timeout') ||
    haystack.includes('cannot connect') ||
    haystack.includes('econnrefused') ||
    haystack.includes('enotfound') ||
    haystack.includes('fetch failed') ||
    haystack.includes('base url')
  ) {
    return 'gateway_unreachable';
  }

  if (haystack.includes('health') || haystack.includes('home page')) {
    return 'app_unreachable';
  }

  return 'unknown_preflight_failure';
}

export function buildPreflightSummary(category, context = {}) {
  const provider = context.provider || 'unknown';
  const model = context.model || 'unknown';
  const baseUrl = context.baseUrl || 'the configured BASE_URL';
  const providerConfigPath = context.providerConfigPath || 'server-providers.yml';

  switch (category) {
    case 'placeholder_api_key':
      return `Blocked: ${providerConfigPath} still contains a placeholder API key for provider "${provider}".`;
    case 'missing_api_key':
      return `Blocked: no usable API key is configured for provider "${provider}" in the baseline runtime.`;
    case 'authentication_failed':
      return `Blocked: provider "${provider}" rejected the configured credentials during model verification.`;
    case 'model_not_found':
      return `Blocked: model "${model}" is not available from provider "${provider}" on the configured gateway.`;
    case 'gateway_unreachable':
      return 'Blocked: the configured OpenAI-compatible gateway could not be reached from this machine during model verification.';
    case 'app_unreachable':
      return `Blocked: the local OpenMAIC runtime at ${baseUrl} is not reachable or healthy.`;
    default:
      return 'Blocked: baseline preflight failed before sample execution.';
  }
}
