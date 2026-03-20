import test from 'node:test';
import assert from 'node:assert/strict';
import { buildComparePaperContext } from './paper-mode.ts';
import {
  buildHeuristicClaimVerification,
  buildPaperClaimCandidates,
  canUseWebVerification,
  collectClaimVerificationSources,
  mergeClaimVerificationPasses,
} from './citation-verify.ts';
import type {
  PaperClaimCandidate,
  PaperClaimVerification,
  PaperContext,
  SinglePaperContext,
} from '../types/generation.ts';

const baseContext: PaperContext = {
  kind: 'single',
  paperSummary: 'This paper studies cache-efficient attention.',
  contributions: [
    'It introduces a tiled attention kernel with lower memory overhead.',
    'It reports speedups on long-context benchmarks.',
  ],
  methodFlow: ['Tile the key-value cache and stream blocks through shared memory.'],
  keyFormulas: [
    {
      description: 'Attention score normalization',
      latex: '\\mathrm{softmax}(QK^T / \\sqrt{d})',
      page: 4,
    },
  ],
  tablesAndFigures: [
    {
      kind: 'figure',
      label: 'Figure 2',
      summary: 'Latency drops as sequence length grows.',
      page: 6,
    },
  ],
  experimentSetup: ['Benchmarks compare throughput against FlashAttention baselines.'],
  limitations: ['The paper does not evaluate TPU deployments.'],
  discussionPrompts: [],
  readingChecklist: [],
  evidenceRefs: [
    {
      id: 'problem_claim_1',
      kind: 'claim-gap',
      title: 'Contribution basis',
      summary: 'Introduces a tiled attention kernel with lower memory overhead.',
      sceneSection: 'problem',
    },
    {
      id: 'fig_2',
      kind: 'figure',
      title: 'Figure 2',
      summary: 'Latency drops as sequence length grows.',
      page: 6,
      sceneSection: 'experiment',
    },
    {
      id: 'search_1',
      kind: 'search',
      title: 'Blog post',
      summary: 'A secondary source discussing cache-efficient attention.',
      url: 'https://example.com/blog',
      sceneSection: 'experiment',
    },
  ],
  claimVerifications: [],
  sourceSnapshot: {
    textExcerpt:
      'The tiled attention kernel reduces memory overhead and improves throughput on long-context benchmarks.',
    layout: [
      { page: 3, type: 'text', content: 'The tiled attention kernel reduces memory overhead.' },
      { page: 6, type: 'image', content: 'Latency drops as sequence length grows.' },
    ],
    tables: [
      { page: 7, caption: 'Table 1', summary: 'Throughput improves over the baseline.' },
    ],
    formulas: [{ page: 4, latex: '\\mathrm{softmax}(QK^T / \\sqrt{d})' }],
  },
};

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
    keyFormulas: [],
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
      formulas: [],
    },
  };
}

test('buildPaperClaimCandidates covers summary, method, formula, experiment, and limitation claims', () => {
  const claims = buildPaperClaimCandidates(baseContext, 'en-US');
  assert.equal(claims.length, 7);
  assert.equal(claims[0].sceneSection, 'overview');
  assert.equal(claims[1].sceneSection, 'problem');
  assert.equal(claims[3].sceneSection, 'method');
  assert.equal(claims[4].sceneSection, 'formula_or_reasoning');
  assert.equal(claims[5].sceneSection, 'experiment');
  assert.equal(claims[6].sceneSection, 'limitations');
});

test('collectClaimVerificationSources ignores search-only evidence during local verification', () => {
  const claim: PaperClaimCandidate = {
    id: 'experiment_claim_1',
    claim: baseContext.experimentSetup[0],
    sceneSection: 'experiment',
  };

  const localSources = collectClaimVerificationSources({
    claim,
    paperContext: baseContext,
    strategy: 'local',
    researchSources: [{ title: 'Extra source', url: 'https://example.com', summary: 'extra' }],
  });

  assert.ok(localSources.length > 0);
  assert.equal(localSources.some((source) => source.kind === 'search'), false);
});

test('buildHeuristicClaimVerification returns verified with strong local evidence', () => {
  const claim: PaperClaimCandidate = {
    id: 'experiment_claim_1',
    claim: 'Latency drops as sequence length grows.',
    sceneSection: 'experiment',
  };
  const sources = collectClaimVerificationSources({
    claim,
    paperContext: baseContext,
    strategy: 'local',
  });

  const result = buildHeuristicClaimVerification({
    claim,
    sources,
    mode: 'local',
    language: 'en-US',
  });

  assert.equal(result.status, 'verified');
  assert.ok(result.sources.some((source) => source.page === 6));
  assert.deepEqual(result.selectedSourceIndices, [0, 1, 2].slice(0, result.sources.length));
});

test('buildHeuristicClaimVerification returns not_found when no evidence matches', () => {
  const claim: PaperClaimCandidate = {
    id: 'missing_claim',
    claim: 'Zebra xylophone wormhole theorem.',
    sceneSection: 'limitations',
  };
  const sources = collectClaimVerificationSources({
    claim,
    paperContext: baseContext,
    strategy: 'local',
  });

  const result = buildHeuristicClaimVerification({
    claim,
    sources,
    mode: 'local',
    language: 'en-US',
  });

  assert.equal(result.status, 'not_found');
});

test('canUseWebVerification respects allowWebSearch and available sources', () => {
  assert.equal(
    canUseWebVerification({
      strategy: 'local+web',
      toolPolicy: { allowWebSearch: false },
      researchSources: [{ title: 'x', url: 'https://example.com' }],
    }),
    false,
  );

  assert.equal(
    canUseWebVerification({
      strategy: 'local+web',
      toolPolicy: { allowWebSearch: true },
      researchSources: [{ title: 'x', url: 'https://example.com' }],
    }),
    true,
  );
});

test('mergeClaimVerificationPasses downgrades conflicting local vs web results to needs_review', () => {
  const local: PaperClaimVerification[] = [
    {
      id: 'problem_claim_1',
      claim: baseContext.contributions[0],
      sceneSection: 'problem',
      status: 'verified',
      rationale: 'Local evidence is strong.',
      evidenceRefIds: ['problem_claim_1'],
      sources: [
        {
          kind: 'paper' as const,
          title: 'Contribution basis',
          summary: 'Introduces a tiled attention kernel with lower memory overhead.',
          evidenceRefId: 'problem_claim_1',
        },
      ],
      mode: 'local' as const,
      updatedAt: 1,
    },
  ];
  const supplemented: PaperClaimVerification[] = [
    {
      ...local[0],
      status: 'not_found' as const,
      rationale: 'The web sources do not confirm the contribution.',
      sources: [
        {
          kind: 'search' as const,
          title: 'Blog post',
          summary: 'A secondary source that questions the claim.',
          url: 'https://example.com/blog',
        },
      ],
      mode: 'local+web' as const,
      updatedAt: 2,
    },
  ];

  const merged = mergeClaimVerificationPasses({
    localResults: local,
    supplementedResults: supplemented,
    language: 'en-US',
  });

  assert.equal(merged[0].status, 'needs_review');
  assert.equal(merged[0].mode, 'local+web');
  assert.equal(merged[0].sources.length, 2);
});

test('buildPaperClaimCandidates includes compare formula_or_reasoning claims', () => {
  const compareContext = buildComparePaperContext(
    [
      {
        input: { id: 'paper_1', title: 'Transformer' },
        context: {
          ...buildSingleContext(
            'Transformer',
            'Transformer models long-range dependencies.',
            'Uses dense self-attention.',
            'Apply dense self-attention blocks.',
            'Strong translation results.',
            'Quadratic cost remains high.',
          ),
          keyFormulas: [
            {
              description: 'Transformer attention',
              latex: 'softmax(QK^T / sqrt(d))V',
              page: 4,
            },
          ],
        },
      },
      {
        input: { id: 'paper_2', title: 'Performer' },
        context: {
          ...buildSingleContext(
            'Performer',
            'Performer approximates long-range attention.',
            'Uses random feature attention.',
            'Approximate attention with random features.',
            'Efficient long-context benchmarks.',
            'Approximation quality depends on features.',
          ),
          keyFormulas: [
            {
              description: 'Performer attention',
              latex: 'phi(Q)(phi(K)^TV)',
              page: 5,
            },
          ],
        },
      },
    ],
    'Compare Transformer and Performer.',
    'en-US',
  );

  const claims = buildPaperClaimCandidates(compareContext, 'en-US');
  assert.ok(claims.some((claim) => claim.sceneSection === 'formula_or_reasoning'));
});

test('compare claim verification sources keep paper labels and ids', () => {
  const compareContext = buildComparePaperContext(
    [
      {
        input: { id: 'paper_1', title: 'Transformer' },
        context: buildSingleContext(
          'Transformer',
          'Transformer uses full attention.',
          'Assumes full attention is affordable.',
          'Uses dense attention.',
          'Shows strong translation results.',
          'Quadratic cost remains high.',
        ),
      },
      {
        input: { id: 'paper_2', title: 'Performer' },
        context: buildSingleContext(
          'Performer',
          'Performer approximates long-context attention.',
          'Assumes kernelized attention is acceptable.',
          'Uses random feature attention.',
          'Shows efficient long-context benchmarks.',
          'Approximation quality depends on features.',
        ),
      },
    ],
    'Compare Transformer and Performer for long-context inference.',
    'en-US',
  );

  const sources = collectClaimVerificationSources({
    claim: {
      id: 'compare_experiment_claim',
      claim:
        'Transformer: Strong translation results. Performer: Shows efficient long-context benchmarks.',
      sceneSection: 'experiment',
    },
    paperContext: compareContext,
    strategy: 'local',
  });

  assert.ok(sources.some((source) => source.paperInputId === 'paper_1'));
  assert.ok(sources.some((source) => source.paperInputId === 'paper_2'));
  assert.ok(sources.some((source) => source.paperTitle === 'Transformer'));
  assert.ok(sources.some((source) => source.paperTitle === 'Performer'));
});

test('buildHeuristicClaimVerification carries research selection metadata', () => {
  const claim: PaperClaimCandidate = {
    id: 'experiment_claim_1',
    claim: 'Latency drops as sequence length grows.',
    sceneSection: 'experiment',
  };
  const sources = collectClaimVerificationSources({
    claim,
    paperContext: baseContext,
    strategy: 'local',
  });

  const result = buildHeuristicClaimVerification({
    claim,
    sources,
    mode: 'local',
    language: 'en-US',
    selection: {
      paperInputId: 'paper_1',
      evidenceRefIds: ['fig_2'],
      selectionLabel: 'Experiment subset',
    },
  });

  assert.deepEqual(result.paperInputIds, ['paper_1']);
  assert.deepEqual(result.targetEvidenceRefIds, ['fig_2']);
  assert.equal(result.selectionLabel, 'Experiment subset');
});
