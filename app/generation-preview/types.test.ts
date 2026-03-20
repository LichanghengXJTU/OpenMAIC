import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveActiveStepIds } from './step-logic.ts';

test('resolveActiveStepIds uses research-bootstrap for paper sessions', () => {
  const stepIds = resolveActiveStepIds({
    requirements: {
      mode: 'paper',
      toolPolicy: {
        allowWebSearch: true,
        allowAcademicSearch: true,
      } as never,
    },
    agentMode: 'preset',
  });

  assert.ok(stepIds.includes('research-bootstrap'));
  assert.ok(!stepIds.includes('web-search'));
});

test('resolveActiveStepIds keeps web-search for non-paper sessions when enabled', () => {
  const stepIds = resolveActiveStepIds({
    requirements: {
      mode: 'lesson',
      webSearch: true,
    },
    agentMode: 'preset',
  });

  assert.ok(stepIds.includes('web-search'));
  assert.ok(!stepIds.includes('research-bootstrap'));
});
