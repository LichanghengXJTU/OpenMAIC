import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSceneEvidenceSummary,
  formatSceneEvidenceSummaryForPrompt,
} from './evidence-discipline.ts';
import type { SinglePaperContext } from '../types/generation.ts';

const paperContext: SinglePaperContext = {
  kind: 'single',
  paperSummary: 'This paper reduces latency under contention.',
  contributions: ['Introduces a new scheduler.'],
  methodFlow: ['Measure contention, then rebalance requests.'],
  keyFormulas: [],
  tablesAndFigures: [],
  experimentSetup: ['Evaluate the scheduler against two baselines.'],
  limitations: ['No TPU evaluation was reported.'],
  discussionPrompts: [],
  readingChecklist: [],
  evidenceRefs: [],
  claimVerifications: [
    {
      id: 'method_claim_1',
      claim: 'Measure contention, then rebalance requests.',
      sceneSection: 'method',
      status: 'needs_review',
      rationale: 'Only partial support is available.',
      evidenceRefIds: [],
      sources: [],
      mode: 'local',
      updatedAt: 1,
    },
  ],
  sourceSnapshot: {
    textExcerpt: 'Measure contention, then rebalance requests.',
    layout: [{ page: 4, type: 'text', content: 'Measure contention, then rebalance requests.' }],
    tables: [],
    formulas: [],
  },
};

test('formatSceneEvidenceSummaryForPrompt carries review ids and note into the scene prompt payload', () => {
  const summary = buildSceneEvidenceSummary({
    language: 'en-US',
    paperContext,
    paperSection: 'method',
    evidenceDiscipline: 'guard',
  });

  const prompt = formatSceneEvidenceSummaryForPrompt({
    language: 'en-US',
    evidenceSummary: summary,
  });

  assert.match(prompt, /Scene Evidence Summary/);
  assert.match(prompt, /Needs-review claim ids: method_claim_1/);
  assert.match(prompt, /conservative wording/i);
});
