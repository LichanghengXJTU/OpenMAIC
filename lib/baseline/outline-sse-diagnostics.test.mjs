import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOutlineSseIssue,
  deriveBaselineIssue,
  parseOutlineSseTrace,
  summarizeOutlineSseResponse,
} from './outline-sse-diagnostics.mjs';

test('parseOutlineSseTrace captures empty_response retry/error diagnostics', () => {
  const sse = [
    'data: {"type":"retry","attempt":1,"maxAttempts":3,"failureKind":"empty_response","model":"openai:gpt-5-mini","rawPreview":"","fallbackUsed":false,"error":"LLM returned empty response"}',
    'data: {"type":"error","attempt":3,"maxAttempts":3,"failureKind":"empty_response","model":"openai:gpt-5-mini","rawPreview":"","fallbackUsed":false,"error":"LLM returned empty response"}',
  ].join('\n');

  const parsed = parseOutlineSseTrace(sse);

  assert.equal(parsed.finalEventType, 'error');
  assert.equal(parsed.retryCount, 1);
  assert.equal(parsed.attemptCount, 3);
  assert.equal(parsed.failureKind, 'empty_response');
  assert.equal(parsed.error, 'LLM returned empty response');
});

test('summarizeOutlineSseResponse preserves fallback success diagnostics', () => {
  const sse = [
    'data: {"type":"retry","attempt":1,"maxAttempts":3,"failureKind":"unparseable_response","model":"openai:gpt-5-mini","rawPreview":"not valid json","fallbackUsed":false,"error":"LLM response could not be parsed into outlines"}',
    'data: {"type":"done","outlines":[{"id":"scene_1","title":"Overview"}],"diagnostics":{"attemptCount":3,"failureKind":"unparseable_response","model":"openai:gpt-5-mini","rawPreview":"not valid json","fallbackUsed":true}}',
  ].join('\n');

  const summary = summarizeOutlineSseResponse(sse);

  assert.equal(summary.status, 'succeeded');
  assert.equal(summary.diagnostics.failureKind, 'unparseable_response');
  assert.equal(summary.diagnostics.fallbackUsed, true);
  assert.equal(summary.diagnostics.attemptCount, 3);
  assert.match(summary.message, /fallbackUsed=true/);
});

test('deriveBaselineIssue prefers outline_sse diagnostics over generic issue text on failure', () => {
  const result = {
    sampleId: 'topic-01',
    success: false,
    status: 'failed',
    lastUiPhase: 'outline_sse',
    issues: 'Generation failed',
    outlineSseDiagnostics: {
      finalEventType: 'error',
      retryCount: 2,
      outlineCount: 0,
      attemptCount: 3,
      failureKind: 'empty_response',
      rawPreview: '',
      fallbackUsed: false,
      error: 'LLM returned empty response',
      model: 'openai:gpt-5-mini',
    },
  };

  const issue = deriveBaselineIssue(result, null);

  assert.match(issue, /outline_sse stability failure/);
  assert.match(issue, /empty_response/);
  assert.match(issue, /attempts=3/);
});

test('deriveBaselineIssue marks older blocked results stale after latest passed preflight', () => {
  const result = {
    sampleId: 'topic-01',
    success: false,
    status: 'blocked',
    lastUiPhase: 'preflight',
    issues: 'Blocked by preflight (authentication_failed): old summary',
    completedAt: '2026-03-20T04:00:00.000Z',
  };
  const preflight = {
    status: 'passed',
    completedAt: '2026-03-20T04:34:44.118Z',
  };

  const issue = deriveBaselineIssue(result, preflight);

  assert.equal(
    issue,
    'Stale blocked result predates latest passed preflight: rerun sample topic-01.',
  );
});

test('buildOutlineSseIssue reports fallback recovery when success is forced', () => {
  const issue = buildOutlineSseIssue(
    {
      finalEventType: 'done',
      retryCount: 2,
      outlineCount: 4,
      attemptCount: 3,
      failureKind: 'unparseable_response',
      rawPreview: 'partial response',
      fallbackUsed: true,
      error: null,
      model: 'openai:gpt-5-mini',
    },
    { success: true },
  );

  assert.match(issue, /outline_sse recovered via fallback/);
  assert.match(issue, /unparseable_response/);
  assert.match(issue, /fallbackUsed=true/);
});
