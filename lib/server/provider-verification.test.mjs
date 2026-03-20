import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildPreflightSummary,
  classifyApiKeyState,
  detectFailureCategory,
  normalizeProviderVerificationError,
  redactSensitiveText,
} from './provider-verification.mjs';

test('classifyApiKeyState detects placeholder keys', () => {
  assert.equal(classifyApiKeyState('sk-replace-me'), 'placeholder');
  assert.equal(
    detectFailureCategory('Connection timed out, please check your network', {
      apiKeyState: 'placeholder',
      httpStatus: 500,
      modelListed: true,
    }),
    'placeholder_api_key',
  );
});

test('detectFailureCategory reports missing_api_key', () => {
  assert.equal(classifyApiKeyState(''), 'missing');
  assert.equal(
    detectFailureCategory('No API key configured for provider "openai"', {
      apiKeyState: 'missing',
      httpStatus: 500,
      modelListed: true,
    }),
    'missing_api_key',
  );
});

test('detectFailureCategory reports authentication_failed for invalid credentials', () => {
  assert.equal(
    detectFailureCategory('API key is invalid or expired', {
      apiKeyState: 'configured',
      httpStatus: 500,
      modelListed: true,
    }),
    'authentication_failed',
  );
  assert.equal(
    detectFailureCategory('Incorrect API key provided: sk-proj-example-secret', {
      apiKeyState: 'configured',
      httpStatus: 401,
      modelListed: true,
    }),
    'authentication_failed',
  );
});

test('detectFailureCategory reports model_not_found', () => {
  assert.equal(
    detectFailureCategory('Model not found or API endpoint error', {
      apiKeyState: 'configured',
      httpStatus: 404,
      modelListed: false,
    }),
    'model_not_found',
  );
});

test('detectFailureCategory reports gateway_unreachable', () => {
  assert.equal(
    detectFailureCategory('Cannot connect to API server, please check the Base URL', {
      apiKeyState: 'configured',
      httpStatus: 500,
      modelListed: true,
    }),
    'gateway_unreachable',
  );
  assert.equal(
    detectFailureCategory('model verification timed out after 15000ms', {
      apiKeyState: 'configured',
      httpStatus: null,
      modelListed: true,
    }),
    'gateway_unreachable',
  );
});

test('detectFailureCategory falls back to unknown_preflight_failure', () => {
  assert.equal(
    detectFailureCategory('API rate limit exceeded, please try again later', {
      apiKeyState: 'configured',
      httpStatus: 429,
      modelListed: true,
    }),
    'unknown_preflight_failure',
  );
});

test('normalizeProviderVerificationError redacts secrets and stabilizes auth errors', () => {
  const normalized = normalizeProviderVerificationError(
    new Error('Incorrect API key provided: sk-proj-example-secret'),
  );

  assert.equal(normalized.kind, 'authentication_failed');
  assert.equal(normalized.message, 'API key is invalid or expired');
  assert.equal(normalized.sanitizedMessage.includes('sk-proj-example-secret'), false);
});

test('buildPreflightSummary keeps auth blocker wording stable', () => {
  assert.equal(
    buildPreflightSummary('authentication_failed', {
      provider: 'openai',
    }),
    'Blocked: provider "openai" rejected the configured credentials during model verification.',
  );
  assert.equal(
    redactSensitiveText('Incorrect API key provided: sk-proj-example-secret'),
    'Incorrect API key provided: ***',
  );
});
