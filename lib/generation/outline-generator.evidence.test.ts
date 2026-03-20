import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSceneEvidenceSummary,
  formatEvidenceDisciplineContext,
} from './evidence-discipline.ts';
import type { SinglePaperContext } from '../types/generation.ts';

const paperContext: SinglePaperContext = {
  kind: 'single',
  paperSummary: 'This paper reduces latency under contention.',
  contributions: ['Introduces a new scheduler.'],
  methodFlow: ['Measure contention, then rebalance requests.'],
  keyFormulas: [
    {
      description: 'Latency score',
      latex: 'L = T / N',
      page: 4,
    },
  ],
  tablesAndFigures: [
    {
      kind: 'figure',
      label: 'Figure 4',
      summary: 'Latency drops by 37% under contention.',
      page: 7,
    },
  ],
  experimentSetup: ['Evaluate the scheduler against two baselines.'],
  limitations: ['No TPU evaluation was reported.'],
  discussionPrompts: [],
  readingChecklist: [],
  evidenceRefs: [
    {
      id: 'fig_4',
      kind: 'figure',
      title: 'Figure 4',
      summary: 'Latency drops by 37% under contention.',
      page: 7,
      sceneSection: 'experiment',
    },
  ],
  claimVerifications: [
    {
      id: 'experiment_claim_1',
      claim: 'Latency drops by 37% under contention.',
      sceneSection: 'experiment',
      status: 'verified',
      rationale: 'Figure 4 directly supports the claim.',
      evidenceRefIds: ['fig_4'],
      sources: [],
      mode: 'local',
      updatedAt: 1,
    },
    {
      id: 'method_claim_1',
      claim: 'Measure contention, then rebalance requests.',
      sceneSection: 'method',
      status: 'needs_review',
      rationale: 'The paper sketches the step but does not fully localize it.',
      evidenceRefIds: [],
      sources: [],
      mode: 'local',
      updatedAt: 2,
    },
    {
      id: 'limitations_claim_1',
      claim: 'The scheduler generalizes to TPU deployments.',
      sceneSection: 'limitations',
      status: 'not_found',
      rationale: 'No direct support was found in the provided material.',
      evidenceRefIds: [],
      sources: [],
      mode: 'local',
      updatedAt: 3,
    },
  ],
  sourceSnapshot: {
    textExcerpt: 'The scheduler reduces latency but the TPU behavior is not evaluated.',
    layout: [{ page: 7, type: 'image', content: 'Latency drops by 37% under contention.' }],
    tables: [],
    formulas: [{ page: 4, latex: 'L = T / N' }],
  },
};

test('formatEvidenceDisciplineContext includes explicit rules for review and missing-support claims', () => {
  const prompt = formatEvidenceDisciplineContext({
    language: 'en-US',
    paperContext,
    evidenceDiscipline: 'guard',
  });

  assert.match(prompt, /Evidence Discipline/);
  assert.match(prompt, /needs_review/);
  assert.match(prompt, /not_found/);
  assert.match(prompt, /Missing Direct Support/);
});

test('buildSceneEvidenceSummary marks unresolved method scenes as guarded', () => {
  const summary = buildSceneEvidenceSummary({
    language: 'en-US',
    paperContext,
    paperSection: 'method',
    evidenceDiscipline: 'guard',
  });

  assert.equal(summary?.status, 'guarded');
  assert.match(summary?.note || '', /need review/i);
});
