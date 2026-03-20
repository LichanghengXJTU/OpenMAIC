import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { buildAcademicSearchArtifact, buildClaimVerifyArtifact } from './artifact-builders.ts';
import { runResearchTask } from './run.ts';
import { runDerivationCheckTask } from './tasks/derivation-check.ts';
import { runRepoReadTask } from './tasks/repo-read.ts';
import { applyResearchWorkspacePatch, normalizeResearchWorkspace } from './workspace.ts';
import type { PaperContext, PaperClaimVerification } from '../types/generation.ts';

function buildBasePaperContext(overrides?: Partial<PaperContext>): PaperContext {
  return {
    kind: 'single',
    paperSummary: 'This paper derives a normalized latency score.',
    contributions: ['Defines a latency score.'],
    methodFlow: ['Normalize latency by request count.'],
    keyFormulas: [
      {
        description: 'Latency score',
        latex: 'L = T / N',
        page: 4,
      },
    ],
    tablesAndFigures: [],
    experimentSetup: ['Evaluate latency under load.'],
    limitations: ['No TPU evaluation.'],
    discussionPrompts: [],
    readingChecklist: [],
    evidenceRefs: [
      {
        id: 'formula_ref_1',
        kind: 'formula',
        title: 'Latency score',
        summary: 'The paper defines L = T / N as the normalized latency score.',
        page: 4,
        sceneSection: 'formula_or_reasoning',
      },
    ],
    claimVerifications: [],
    sourceSnapshot: {
      textExcerpt: 'The paper defines the latency score as L = T / N.',
      layout: [{ page: 4, type: 'formula', content: 'L = T / N' }],
      tables: [],
      formulas: [{ page: 4, latex: 'L = T / N' }],
    },
    ...overrides,
  } as PaperContext;
}

test('buildClaimVerifyArtifact normalizes claim verification results into a research artifact', () => {
  const claimVerifications: PaperClaimVerification[] = [
    {
      id: 'claim_1',
      claim: 'Latency drops by 37%.',
      sceneSection: 'experiment',
      status: 'verified',
      rationale: 'Figure 4 supports the claim.',
      evidenceRefIds: ['fig_4'],
      sources: [],
      mode: 'local',
      updatedAt: 1,
    },
    {
      id: 'claim_2',
      claim: 'The method generalizes to TPU.',
      sceneSection: 'limitations',
      status: 'needs_review',
      rationale: 'Only weak secondary support exists.',
      evidenceRefIds: [],
      sources: [],
      mode: 'local+web',
      updatedAt: 2,
    },
  ];

  const artifact = buildClaimVerifyArtifact({
    language: 'en-US',
    claimVerifications,
    usedWebSources: [{ title: 'Supplemental note', url: 'https://example.com/note' }],
  });

  assert.equal(artifact.kind, 'claim_verify');
  assert.equal(artifact.status, 'needs_review');
  assert.equal(artifact.items.length, 2);
  assert.equal(artifact.items[0]?.itemType, 'claim');
  assert.match(artifact.summary, /2 claims/);
});

test('buildAcademicSearchArtifact shapes sources into unified research items', () => {
  const artifact = buildAcademicSearchArtifact({
    language: 'en-US',
    sources: [
      {
        title: 'Paper note',
        url: 'https://example.com/paper-note',
        summary: 'Background context for the paper.',
      },
    ],
  });

  assert.equal(artifact.kind, 'academic_search');
  assert.equal(artifact.status, 'ready');
  assert.equal(artifact.items[0]?.itemType, 'source');
  assert.equal(artifact.sources[0]?.url, 'https://example.com/paper-note');
});

test('runDerivationCheckTask returns supported when direct formula evidence is present', async () => {
  const result = await runDerivationCheckTask({
    language: 'en-US',
    paperContext: buildBasePaperContext(),
    toolPolicy: { allowDerivationCheck: true },
  });

  assert.equal(result.artifact.kind, 'derivation_check');
  assert.equal(result.artifact.status, 'ready');
  assert.equal(result.artifact.items[0]?.itemType, 'formula_check');
  assert.equal((result.artifact.items[0] as { status: string }).status, 'supported');
  assert.ok(
    Array.isArray((result.artifact.items[0] as { symbols?: unknown[] }).symbols) &&
      ((result.artifact.items[0] as { symbols: unknown[] }).symbols.length > 0),
  );
  assert.ok(
    Array.isArray((result.artifact.items[0] as { steps?: unknown[] }).steps) &&
      ((result.artifact.items[0] as { steps: unknown[] }).steps.length > 0),
  );
});

test('runDerivationCheckTask returns needs_review when only unlabeled formula text exists', async () => {
  const result = await runDerivationCheckTask({
    language: 'en-US',
    paperContext: buildBasePaperContext({
      keyFormulas: [
        {
          description: 'Latency score',
          latex: 'L = T / N',
        },
      ],
      evidenceRefs: [],
      sourceSnapshot: undefined,
    }),
    toolPolicy: { allowDerivationCheck: true },
  });

  assert.equal(result.artifact.status, 'needs_review');
  assert.equal((result.artifact.items[0] as { status: string }).status, 'needs_review');
});

test('runDerivationCheckTask returns evidence_gap when the formula has no supporting detail', async () => {
  const result = await runDerivationCheckTask({
    language: 'en-US',
    paperContext: buildBasePaperContext({
      keyFormulas: [
        {
          description: 'Unexplained transform',
        },
      ],
      evidenceRefs: [],
      sourceSnapshot: undefined,
    }),
    toolPolicy: { allowDerivationCheck: true },
  });

  assert.equal(result.artifact.status, 'needs_review');
  assert.equal((result.artifact.items[0] as { status: string }).status, 'evidence_gap');
});

test('runRepoReadTask returns a clear gated artifact by default', async () => {
  const result = await runRepoReadTask({
    language: 'en-US',
    toolPolicy: { allowRepoRead: false },
    repoTarget: {
      kind: 'workspace',
      path: '/tmp/project',
    },
  });

  assert.equal(result.artifact.kind, 'repo_read');
  assert.equal(result.artifact.status, 'gated');
  assert.equal(result.artifact.items[0]?.itemType, 'repo_target');
});

test('runRepoReadTask returns a ready artifact for the local workspace root', async () => {
  const result = await runRepoReadTask({
    language: 'en-US',
    toolPolicy: { allowRepoRead: true },
    repoTarget: {
      kind: 'workspace',
      path: process.cwd(),
      focus: ['entrypoints', 'configs'],
    },
  });

  assert.equal(result.artifact.kind, 'repo_read');
  assert.equal(result.artifact.status, 'ready');
  assert.ok(result.repoTarget?.path);
  assert.ok(
    result.artifact.items.some((item) => item.itemType === 'repo_overview'),
  );
  assert.ok(
    result.artifact.items.some((item) => item.itemType === 'repo_entry'),
  );
});

test('runRepoReadTask rejects paths outside the allowed workspace root', async () => {
  const result = await runRepoReadTask({
    language: 'en-US',
    toolPolicy: { allowRepoRead: true },
    repoTarget: {
      kind: 'workspace',
      path: path.resolve(process.cwd(), '..'),
    },
  });

  assert.equal(result.artifact.status, 'unavailable');
  assert.equal(result.artifact.items[0]?.itemType, 'repo_target');
});

test('runResearchTask returns a workspacePatch that round-trips research selection', async () => {
  const workspace = normalizeResearchWorkspace({
    language: 'en-US',
    workspace: {
      paperInputs: [{ id: 'paper_1', title: 'Latency Paper' }],
      paperContext: buildBasePaperContext({
        evidenceRefs: [
          {
            id: 'formula_ref_1',
            kind: 'formula',
            title: 'Latency score',
            summary: 'The paper defines L = T / N as the normalized latency score.',
            page: 4,
            sceneSection: 'formula_or_reasoning',
            paperInputId: 'paper_1',
            paperTitle: 'Latency Paper',
          },
        ],
      }),
    },
  });

  const result = await runResearchTask({
    language: 'en-US',
    task: 'derivation_check',
    workspace,
    selection: {
      paperInputId: 'paper_1',
      evidenceRefIds: ['formula_ref_1'],
    },
    toolPolicy: { allowDerivationCheck: true },
  });

  assert.equal(result.taskMeta.selectionLabel, 'Latency Paper');
  assert.equal(result.workspacePatch.selectedPaperId, null);
  assert.deepEqual(result.workspacePatch.selectedEvidenceRefIds, ['formula_ref_1']);
  assert.ok(
    result.workspacePatch.researchArtifacts?.some(
      (artifact) => artifact.kind === 'derivation_check',
    ),
  );

  const mergedWorkspace = applyResearchWorkspacePatch({
    language: 'en-US',
    workspace,
    patch: result.workspacePatch,
  });

  assert.equal(mergedWorkspace.selectedPaperId, null);
  assert.deepEqual(mergedWorkspace.selectedEvidenceRefIds, ['formula_ref_1']);
  assert.ok(
    mergedWorkspace.researchArtifacts?.some(
      (artifact) => artifact.kind === 'derivation_check',
    ),
  );
});

test('runResearchTask round-trips repoTarget through the workspace patch', async () => {
  const workspace = normalizeResearchWorkspace({
    language: 'en-US',
    workspace: {
      repoTarget: {
        kind: 'workspace',
        path: process.cwd(),
        focus: ['entrypoints', 'configs'],
      },
    },
  });

  const result = await runResearchTask({
    language: 'en-US',
    task: 'repo_read',
    workspace,
    repoTarget: workspace.repoTarget,
    toolPolicy: { allowRepoRead: true },
  });

  assert.equal(result.artifact.kind, 'repo_read');
  assert.equal(result.workspacePatch.repoTarget?.kind, 'workspace');
  assert.ok(result.workspacePatch.repoTarget?.path);
  assert.ok(
    result.workspacePatch.researchArtifacts?.some(
      (artifact) => artifact.kind === 'repo_read',
    ),
  );
});
