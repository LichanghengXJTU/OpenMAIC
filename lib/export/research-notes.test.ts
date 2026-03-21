import test from 'node:test';
import assert from 'node:assert/strict';
import { buildResearchNotesMarkdown } from './research-notes.ts';
import type { Scene, Stage } from '../types/stage.ts';

function buildStage(claimVerifications: Array<Record<string, unknown>>): Stage {
  return {
    id: 'stage_1',
    name: 'Latency Paper',
    createdAt: 1,
    updatedAt: 1,
    language: 'en-US',
    paperContext: {
      kind: 'single',
      paperSummary: 'This paper reduces latency under contention.',
      contributions: ['Introduces a new scheduler.'],
      methodFlow: ['Measure contention, then rebalance requests.'],
      keyFormulas: [
        {
          description: 'Latency score',
          latex: 'L = \\frac{T}{N}',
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
      discussionPrompts: ['What assumptions break first under TPU deployment?'],
      readingChecklist: ['Verify the latency claim against Figure 4.'],
      evidenceRefs: [
        {
          id: 'fig_4',
          kind: 'figure',
          title: 'Figure 4',
          summary: 'Latency drops by 37% under contention.',
          page: 7,
          sceneSection: 'experiment',
        },
        {
          id: 'search_1',
          kind: 'search',
          title: 'Supplemental blog post',
          summary: 'External context about deployment limits.',
          url: 'https://example.com/blog',
          sceneSection: 'limitations',
        },
      ],
      claimVerifications: claimVerifications as never,
    },
    researchSources: [
      {
        title: 'Supplemental blog post',
        url: 'https://example.com/blog',
        summary: 'External context about deployment limits.',
      },
    ],
  };
}

function buildScenes(): Scene[] {
  return [
    {
      id: 'scene_1',
      stageId: 'stage_1',
      type: 'slide',
      title: 'Overview',
      order: 1,
      paperSection: 'overview',
      actions: [
        {
          id: 'action_1',
          type: 'speech',
          text: 'We begin by framing the latency problem.',
        } as never,
      ],
      content: {
        type: 'slide',
        canvas: {} as never,
      },
      evidenceSummary: {
        status: 'supported',
        verifiedClaimIds: ['claim_1'],
        reviewClaimIds: [],
        missingClaimIds: [],
        note: 'The overview scene is backed by verified evidence.',
      },
    },
    {
      id: 'scene_2',
      stageId: 'stage_1',
      type: 'slide',
      title: 'Experiment',
      order: 2,
      paperSection: 'experiment',
      content: {
        type: 'slide',
        canvas: {} as never,
      },
      evidenceSummary: {
        status: 'missing_support',
        verifiedClaimIds: [],
        reviewClaimIds: [],
        missingClaimIds: ['claim_3'],
        note: 'Do not present unsupported experimental conclusions as established fact.',
      },
    },
  ];
}

test('buildResearchNotesMarkdown exports citation appendix grouped by claim status', () => {
  const markdown = buildResearchNotesMarkdown(
    buildStage([
      {
        id: 'claim_1',
        claim: 'Latency drops by 37% under contention.',
        sceneSection: 'experiment',
        status: 'verified',
        rationale: 'Figure 4 provides direct support.',
        evidenceRefIds: ['fig_4'],
        sources: [
          {
            kind: 'paper',
            title: 'Figure 4',
            summary: 'Latency drops by 37% under contention.',
            page: 7,
            evidenceRefId: 'fig_4',
          },
        ],
        mode: 'local',
        updatedAt: 1,
      },
      {
        id: 'claim_2',
        claim: 'The scheduler generalizes to TPU deployments.',
        sceneSection: 'limitations',
        status: 'needs_review',
        rationale: 'Only an external secondary source mentions TPU constraints.',
        evidenceRefIds: ['search_1'],
        sources: [
          {
            kind: 'search',
            title: 'Supplemental blog post',
            summary: 'External context about deployment limits.',
            url: 'https://example.com/blog',
            evidenceRefId: 'search_1',
          },
        ],
        mode: 'local+web',
        updatedAt: 2,
      },
      {
        id: 'claim_3',
        claim: 'The theorem proves zero-shot convergence.',
        sceneSection: 'method',
        status: 'not_found',
        rationale: 'No direct support was located in the supplied material.',
        evidenceRefIds: [],
        sources: [],
        mode: 'local',
        updatedAt: 3,
      },
    ]),
    buildScenes(),
  );

  assert.match(markdown, /## Citation Appendix/);
  assert.match(markdown, /## Still Needs Verification/);
  assert.match(markdown, /## Scene Evidence Risk Summary/);
  assert.match(markdown, /## Boundary Condition Summary/);
  assert.match(markdown, /### Overview/);
  assert.match(markdown, /### Experiment/);
  assert.match(markdown, /Missing Direct Support/);
  assert.match(markdown, /### Verified Claims/);
  assert.match(markdown, /### Needs Review/);
  assert.match(markdown, /### Not Found \/ No Direct Support/);
  assert.match(markdown, /Latency drops by 37% under contention\./);
  assert.match(markdown, /Rationale: Figure 4 provides direct support\./);
  assert.match(markdown, /Figure 4 \(page 7\)/);
  assert.match(markdown, /Supplemental blog post \(https:\/\/example\.com\/blog\)/);
  assert.match(markdown, /No direct citation source was captured\./);
});

test('buildResearchNotesMarkdown uses an honest empty citation appendix when no claim verification exists', () => {
  const markdown = buildResearchNotesMarkdown(buildStage([]), buildScenes());

  assert.match(markdown, /## Citation Appendix/);
  assert.match(markdown, /## Boundary Condition Summary/);
  assert.match(markdown, /## Scene Evidence Risk Summary/);
  assert.match(markdown, /No claim-level citation verification was captured for this export\./);
  assert.doesNotMatch(markdown, /### Verified Claims/);
});

test('buildResearchNotesMarkdown prefers workspace-first research data over stale top-level mirrors', () => {
  const stage = buildStage([]);
  stage.researchWorkspace = {
    paperContext: stage.paperContext,
    researchSources: [
      {
        title: 'Workspace source',
        url: 'https://example.com/workspace',
        summary: 'Fresh source from workspace.',
      },
    ],
  } as never;
  stage.researchSources = [
    {
      title: 'Legacy source',
      url: 'https://example.com/legacy',
      summary: 'Stale source from top-level stage field.',
    },
  ];

  const markdown = buildResearchNotesMarkdown(stage, buildScenes());

  assert.match(markdown, /Workspace source/);
  assert.doesNotMatch(markdown, /Legacy source/);
});

test('buildResearchNotesMarkdown exports compare notes with matrix and per-paper labels', () => {
  const stage: Stage = {
    id: 'compare_stage',
    name: 'Transformer vs Performer',
    createdAt: 1,
    updatedAt: 1,
    language: 'en-US',
    paperContext: {
      kind: 'compare',
      paperSummary: 'Compare Transformer and Performer for long-context attention.',
      sharedQuestion: 'Compare Transformer and Performer for long-context attention.',
      papers: [
        {
          id: 'paper_1',
          title: 'Transformer',
          summary: 'Transformer uses dense self-attention.',
          contributions: ['Introduces the standard self-attention baseline.'],
          methodFlow: ['Apply dense self-attention blocks.'],
          keyFormulas: [],
          tablesAndFigures: [],
          experimentSetup: ['Strong translation results.'],
          limitations: ['Quadratic cost remains high.'],
          evidenceRefs: [],
        },
        {
          id: 'paper_2',
          title: 'Performer',
          summary: 'Performer approximates attention for long sequences.',
          contributions: ['Introduces random feature attention.'],
          methodFlow: ['Approximate attention with random features.'],
          keyFormulas: [],
          tablesAndFigures: [],
          experimentSetup: ['Efficient long-context benchmarks.'],
          limitations: ['Approximation quality depends on features.'],
          evidenceRefs: [],
        },
      ],
      comparisonMatrix: [
        {
          id: 'matrix_method',
          dimension: 'method',
          label: 'Method Path',
          summary: 'Compare dense attention and random feature attention.',
          entries: [
            { paperInputId: 'paper_1', paperTitle: 'Transformer', value: 'Dense self-attention.' },
            {
              paperInputId: 'paper_2',
              paperTitle: 'Performer',
              value: 'Random feature attention.',
            },
          ],
        },
      ],
      contributions: ['Transformer: Dense attention.', 'Performer: Approximate attention.'],
      methodFlow: ['Method Path: dense vs approximate attention.'],
      keyFormulas: [],
      tablesAndFigures: [],
      experimentSetup: ['Evidence: translation vs long-context benchmarks.'],
      limitations: ['Tradeoff: exactness vs efficiency.'],
      discussionPrompts: ['Which paper fits strict latency budgets better?'],
      readingChecklist: ['State the shared question before comparing methods.'],
      evidenceRefs: [
        {
          id: 'paper_1_fig',
          kind: 'figure',
          title: 'Transformer Figure 1',
          summary: 'Shows dense attention cost.',
          paperInputId: 'paper_1',
          paperTitle: 'Transformer',
          page: 5,
          sceneSection: 'experiment',
        },
      ],
      claimVerifications: [],
    },
  };

  const markdown = buildResearchNotesMarkdown(stage, buildScenes());

  assert.match(markdown, /## Compare Session Overview/);
  assert.match(markdown, /## Papers/);
  assert.match(markdown, /### Transformer/);
  assert.match(markdown, /## Comparison Matrix/);
  assert.match(markdown, /## Repo Walkthrough/);
  assert.match(markdown, /## Claim Gap Appendix/);
  assert.match(markdown, /## Boundary Conditions and Pending Checks/);
  assert.match(markdown, /Method Path/);
  assert.match(markdown, /Transformer: Dense self-attention\./);
  assert.match(markdown, /paper: Transformer/);
});

test('buildResearchNotesMarkdown prefers research artifacts for background and derivation appendices', () => {
  const stage = buildStage([]);
  stage.researchArtifacts = [
    {
      id: 'artifact_search',
      kind: 'academic_search',
      title: 'Background Search',
      summary: 'Artifact-backed sources.',
      status: 'ready',
      items: [
        {
          itemType: 'source',
          id: 'source_1',
          title: 'Artifact source',
          url: 'https://example.com/artifact-source',
          summary: 'Artifact summary.',
        },
      ],
      sources: [
        {
          title: 'Artifact source',
          url: 'https://example.com/artifact-source',
          summary: 'Artifact summary.',
        },
      ],
      warnings: [],
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'artifact_repo',
      kind: 'repo_read',
      title: 'Repo Read',
      summary: 'Artifact-backed repo walkthrough.',
      status: 'ready',
      items: [
        {
          itemType: 'repo_overview',
          id: 'repo_overview_1',
          title: 'Repo Overview',
          summary: 'A Next.js workspace centered on app, lib, and components.',
          path: '/tmp/openmaic',
          focus: ['entrypoints', 'configs'],
          tree: ['app/', 'lib/', 'components/', 'package.json'],
        },
        {
          itemType: 'repo_entry',
          id: 'repo_entry_1',
          title: 'package.json',
          summary: 'Defines scripts and dependencies.',
          path: 'package.json',
          reason: 'Primary package and script entrypoint.',
        },
        {
          itemType: 'repo_module',
          id: 'repo_module_1',
          title: 'lib',
          summary: 'Shared domain logic and services.',
          path: 'lib',
          reason: 'Core reusable library layer.',
          relatedEntryPaths: ['package.json'],
        },
      ],
      sources: [],
      warnings: [],
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'artifact_derivation',
      kind: 'derivation_check',
      title: 'Derivation Check',
      summary: 'Artifact-backed derivation checks.',
      status: 'needs_review',
      items: [
        {
          itemType: 'formula_check',
          id: 'formula_check_1',
          title: 'Latency score',
          formulaDescription: 'Latency score',
          formulaLatex: 'L = \\frac{T}{N}',
          page: 4,
          sceneSection: 'formula_or_reasoning',
          status: 'needs_review',
          rationale: 'The derivation still needs a stronger formula-level locator.',
          evidenceRefIds: ['fig_4'],
          symbols: [
            { name: 'L', meaning: 'normalized latency score' },
            { name: 'T', meaning: 'total latency' },
          ],
          steps: [
            {
              index: 1,
              what: 'State the normalization target',
              why: 'The formula defines the score.',
            },
            {
              index: 2,
              what: 'Divide latency by request count',
              why: 'The ratio explains the scaling.',
            },
          ],
          suspiciousJumps: [
            {
              label: 'Missing assumption',
              detail:
                'The source does not state why this normalization is sufficient under all loads.',
            },
          ],
          relatedSources: [
            {
              kind: 'paper',
              title: 'Figure 4',
              summary: 'Latency drops by 37% under contention.',
              page: 7,
              evidenceRefId: 'fig_4',
            },
          ],
        },
      ],
      sources: [],
      warnings: [],
      createdAt: 1,
      updatedAt: 1,
    },
  ] as never;

  const markdown = buildResearchNotesMarkdown(stage, buildScenes());

  assert.match(markdown, /## Background Sources/);
  assert.match(markdown, /\[Artifact source\]\(https:\/\/example\.com\/artifact-source\)/);
  assert.match(markdown, /## Repo Walkthrough/);
  assert.match(markdown, /Workspace path: \/tmp\/openmaic/);
  assert.match(markdown, /package\.json: Defines scripts and dependencies\./);
  assert.match(markdown, /## Derivation Appendix/);
  assert.match(markdown, /Latency score/);
  assert.match(markdown, /Needs Review/);
  assert.match(markdown, /Symbols: L=normalized latency score; T=total latency/);
  assert.match(
    markdown,
    /Step 1: State the normalization target \| The formula defines the score\./,
  );
  assert.match(
    markdown,
    /Suspicious Jumps: Missing assumption - The source does not state why this normalization is sufficient under all loads\./,
  );
  assert.match(markdown, /The derivation still needs a stronger formula-level locator\./);
});

test('buildResearchNotesMarkdown exports knowledge-base and background job provenance from workspace', () => {
  const stage = buildStage([]);
  stage.researchWorkspace = {
    paperContext: stage.paperContext,
    knowledgeBase: {
      provider: 'openai_file_search',
      status: 'ready',
      contextSignature: 'ctx_sig_1',
      vectorStoreId: 'vs_123',
      files: [
        {
          fileId: 'file_1',
          vectorStoreFileId: 'vsf_1',
          filename: 'latency-paper.pdf',
          paperInputId: 'paper_1',
          paperTitle: 'Latency Paper',
        },
      ],
      updatedAt: 10,
    },
    jobs: [
      {
        id: 'job_1',
        intent: 'paper_bootstrap',
        provider: 'openai_responses',
        executionMode: 'background',
        status: 'succeeded',
        message: 'Research workflow completed',
        resultSummary: 'Mapped File Search grounding into the classroom context.',
        selectionLabel: 'Latency Paper',
        planSignature: 'plan_sig_1',
        createdAt: 1,
        updatedAt: 10,
        completedAt: 10,
        canCancel: false,
      },
    ],
  } as never;

  const markdown = buildResearchNotesMarkdown(stage, buildScenes());

  assert.match(markdown, /## Research Job Provenance/);
  assert.match(
    markdown,
    /Knowledge Base: Status: Ready; Provider: openai_file_search; Vector Store: vs_123; File count: 1/,
  );
  assert.match(
    markdown,
    /Knowledge-base file: Latency Paper; paper_input_id=paper_1; file_id=file_1; vector_store_file_id=vsf_1/,
  );
  assert.match(
    markdown,
    /Job: Paper Bootstrap; Succeeded; openai_responses\/background; scope=Latency Paper; plan=plan_sig_1/,
  );
  assert.match(markdown, /Job summary: Mapped File Search grounding into the classroom context\./);
});
