import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildComparePaperContext,
  buildFallbackPaperContext,
  normalizePaperModeOutlines,
} from './paper-mode.ts';
import type { SinglePaperContext } from '../types/generation.ts';

function buildSingleContext(
  title: string,
  summary: string,
  contribution: string,
  method: string,
  experiment: string,
  limitation: string,
): SinglePaperContext {
  return {
    kind: 'single',
    paperSummary: summary,
    contributions: [contribution],
    methodFlow: [method],
    keyFormulas: [
      {
        description: `${title} key formula`,
        latex: 'y = Wx',
        page: 4,
      },
    ],
    tablesAndFigures: [
      {
        kind: 'figure',
        label: `${title} Figure 1`,
        summary: experiment,
        page: 6,
      },
    ],
    experimentSetup: [experiment],
    limitations: [limitation],
    discussionPrompts: [],
    readingChecklist: [],
    evidenceRefs: [
      {
        id: `${title}_exp`,
        kind: 'figure',
        title: `${title} Figure 1`,
        summary: experiment,
        page: 6,
        sceneSection: 'experiment',
      },
    ],
    claimVerifications: [],
    sourceSnapshot: {
      textExcerpt: `${summary} ${method} ${experiment}`,
      layout: [{ page: 6, type: 'image', content: experiment }],
      tables: [],
      formulas: [{ page: 4, latex: 'y = Wx' }],
    },
  };
}

test('buildComparePaperContext produces shared question and six-row comparison matrix', () => {
  const compare = buildComparePaperContext(
    [
      {
        input: { id: 'paper_1', title: 'Transformer' },
        context: buildSingleContext(
          'Transformer',
          'Transformer models long-range dependencies with self-attention.',
          'Assumes full attention is affordable.',
          'Uses dense self-attention blocks.',
          'Strong machine translation results.',
          'Quadratic cost limits scaling.',
        ),
      },
      {
        input: { id: 'paper_2', title: 'Performer' },
        context: buildSingleContext(
          'Performer',
          'Performer approximates attention for long sequences.',
          'Assumes kernelized attention is acceptable.',
          'Uses random feature attention.',
          'Shows efficient long-context benchmarks.',
          'Approximation quality depends on features.',
        ),
      },
      {
        input: { id: 'paper_3', title: 'FlashAttention' },
        context: buildSingleContext(
          'FlashAttention',
          'FlashAttention optimizes exact attention on hardware.',
          'Assumes IO-aware tiling is the main bottleneck.',
          'Uses tiled exact attention kernels.',
          'Shows lower latency on GPU benchmarks.',
          'Hardware assumptions are strong.',
        ),
      },
    ],
    'Compare how these papers handle long-context attention.',
    'en-US',
  );

  assert.equal(compare.kind, 'compare');
  assert.equal(compare.papers.length, 3);
  assert.match(compare.sharedQuestion, /Compare how these papers handle long-context attention/);
  assert.equal(compare.comparisonMatrix.length, 6);
  assert.equal(compare.comparisonMatrix[0].entries.length, 3);
});

test('normalizePaperModeOutlines keeps compare scenes fixed while single-paper titles stay unchanged', () => {
  const single = normalizePaperModeOutlines(
    undefined,
    buildFallbackPaperContext('Explain the paper', 'en-US'),
    'Explain the paper',
    'en-US',
  );
  assert.equal(single[0].title, 'Paper Overview');

  const compare = normalizePaperModeOutlines(
    undefined,
    buildComparePaperContext(
      [
        {
          input: { id: 'paper_1', title: 'Transformer' },
          context: buildSingleContext(
            'Transformer',
            'Transformer models long-range dependencies with self-attention.',
            'Assumes full attention is affordable.',
            'Uses dense self-attention blocks.',
            'Strong machine translation results.',
            'Quadratic cost limits scaling.',
          ),
        },
        {
          input: { id: 'paper_2', title: 'Performer' },
          context: buildSingleContext(
            'Performer',
            'Performer approximates attention for long sequences.',
            'Assumes kernelized attention is acceptable.',
            'Uses random feature attention.',
            'Shows efficient long-context benchmarks.',
            'Approximation quality depends on features.',
          ),
        },
      ],
      'Compare Transformer and Performer.',
      'en-US',
    ),
    'Compare Transformer and Performer.',
    'en-US',
  );

  assert.deepEqual(
    compare.map((scene) => scene.title),
    [
      'Shared Question and Reading Map',
      'Paper Positioning and Key Assumptions',
      'Method Comparison Matrix',
      'Key Mechanism / Formula Differences',
      'Experiment and Evidence Comparison',
      'Tradeoffs / Limitations / Open Questions',
    ],
  );
  assert.ok(compare.every((scene) => scene.sceneContextBrief && scene.sceneContextBrief.length > 0));
});

test('normalizePaperModeOutlines attaches scene evidence summaries from claim verification state', () => {
  const context = buildSingleContext(
    'Latency',
    'This paper reduces latency under contention.',
    'Introduces a new scheduler.',
    'Measure contention, then rebalance requests.',
    'Latency drops by 37% under contention.',
    'No TPU evaluation was reported.',
  );

  context.claimVerifications = [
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
    {
      id: 'experiment_claim_1',
      claim: 'Latency drops by 37% under contention.',
      sceneSection: 'experiment',
      status: 'verified',
      rationale: 'Figure support is direct.',
      evidenceRefIds: ['Latency_exp'],
      sources: [],
      mode: 'local',
      updatedAt: 2,
    },
  ] as never;

  const outlines = normalizePaperModeOutlines(undefined, context, 'Explain the paper', 'en-US');
  const methodScene = outlines.find((scene) => scene.paperSection === 'method');
  const experimentScene = outlines.find((scene) => scene.paperSection === 'experiment');

  assert.equal(methodScene?.evidenceSummary?.status, 'guarded');
  assert.equal(experimentScene?.evidenceSummary?.status, 'supported');
});
