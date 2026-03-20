import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOutlineSseDiagnostics,
  classifyOutlineFailure,
  extractNewOutlines,
  parseOutlineArrayFromText,
} from './outline-diagnostics.ts';

test('extractNewOutlines parses incremental JSON objects from a streamed array', () => {
  const buffer = `[
    {"title":"Intro","type":"slide","description":"d1","keyPoints":["k1"],"order":1},
    {"title":"Method","type":"slide","description":"d2","keyPoints":["k2"],"order":2}
  ]`;

  const first = extractNewOutlines(buffer.slice(0, 88), 0);
  assert.equal(first.length, 1);
  assert.equal(first[0].title, 'Intro');

  const second = extractNewOutlines(buffer, 1);
  assert.equal(second.length, 1);
  assert.equal(second[0].title, 'Method');
});

test('parseOutlineArrayFromText handles fenced JSON responses', () => {
  const response = [
    'Here is the outline:',
    '```json',
    '[{"title":"Overview","type":"slide","description":"d","keyPoints":["a"],"order":1}]',
    '```',
  ].join('\n');

  const parsed = parseOutlineArrayFromText(response);
  assert.ok(parsed);
  assert.equal(parsed?.length, 1);
  assert.equal(parsed?.[0].title, 'Overview');
});

test('classifyOutlineFailure distinguishes empty, unparseable, and aborted responses', () => {
  const empty = classifyOutlineFailure({ rawText: '' });
  assert.equal(empty.failureKind, 'empty_response');

  const unparseable = classifyOutlineFailure({ rawText: 'not valid json but not empty' });
  assert.equal(unparseable.failureKind, 'unparseable_response');

  const aborted = classifyOutlineFailure({ rawText: 'partial', requestAborted: true });
  assert.equal(aborted.failureKind, 'client_abort');
});

test('buildOutlineSseDiagnostics derives retryCount from attempts when omitted', () => {
  const diagnostics = buildOutlineSseDiagnostics({
    finalEventType: 'done',
    attemptCount: 3,
    outlineCount: 4,
    failureKind: 'unparseable_response',
    fallbackUsed: true,
    rawPreview: 'partial response',
    model: 'openai:gpt-5-mini',
  });

  assert.equal(diagnostics.retryCount, 2);
  assert.equal(diagnostics.outlineCount, 4);
  assert.equal(diagnostics.fallbackUsed, true);
  assert.equal(diagnostics.failureKind, 'unparseable_response');
});
