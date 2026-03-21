import test from 'node:test';
import assert from 'node:assert/strict';
import { buildComparePaperContext } from '../generation/paper-mode.ts';
import {
  applyResearchWorkspacePatch,
  buildResearchContextSignature,
  getClaimCandidatesForWorkspace,
  normalizeResearchWorkspace,
  normalizeStageResearchState,
  upsertResearchJob,
} from './workspace.ts';
import type { ResearchWorkspace, SinglePaperContext } from '../types/generation.ts';
import type { Stage } from '../types/stage.ts';

function buildSingleContext(
  title: string,
  summary: string,
  contribution: string,
  experiment: string,
  limitation: string,
): SinglePaperContext {
  return {
    kind: 'single',
    paperSummary: summary,
    contributions: [contribution],
    methodFlow: [`${title} method flow.`],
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
      textExcerpt: `${summary} ${contribution} ${experiment}`,
      layout: [{ page: 6, type: 'image', content: experiment }],
      tables: [],
      formulas: [],
    },
  };
}

test('normalizeResearchWorkspace derives claim candidates from legacy paper fields', () => {
  const workspace = normalizeResearchWorkspace({
    language: 'en-US',
    paperInputs: [{ id: 'paper_1', title: 'Transformer' }],
    paperContext: buildSingleContext(
      'Transformer',
      'Transformer uses dense attention.',
      'Uses full attention.',
      'Strong translation results.',
      'Quadratic cost remains high.',
    ),
    researchSources: [{ title: 'Background', url: 'https://example.com' }],
  });

  assert.equal(workspace.paperInputs?.[0]?.title, 'Transformer');
  assert.equal(workspace.researchSources?.[0]?.url, 'https://example.com');
  assert.ok((workspace.claimCandidates || []).length > 0);
});

test('applyResearchWorkspacePatch preserves selection while refreshing derived claim candidates', () => {
  const baseWorkspace = normalizeResearchWorkspace({
    language: 'en-US',
    paperContext: buildSingleContext(
      'Transformer',
      'Transformer uses dense attention.',
      'Uses full attention.',
      'Strong translation results.',
      'Quadratic cost remains high.',
    ),
    selectedPaperId: null,
    selectedEvidenceRefIds: ['Transformer_exp'],
  });

  const patched = applyResearchWorkspacePatch({
    language: 'en-US',
    workspace: baseWorkspace,
    patch: {
      paperContext: buildSingleContext(
        'Transformer',
        'Transformer uses dense attention in updated notes.',
        'Uses full attention.',
        'Updated translation results.',
        'Quadratic cost remains high.',
      ),
    },
  });

  assert.deepEqual(patched.selectedEvidenceRefIds, ['Transformer_exp']);
  assert.ok((patched.claimCandidates || []).some((claim) => claim.claim.includes('Updated')));
});

test('normalizeResearchWorkspace marks bootstrap state stale when the context signature changes', () => {
  const initialSignature = buildResearchContextSignature({
    mode: 'paper',
    requirement: 'Transformer paper background',
    paperInputs: [{ id: 'paper_1', title: 'Transformer', parsedPdfText: 'dense attention' }],
    toolPolicy: {
      allowWebSearch: true,
      allowAcademicSearch: true,
      allowDerivationCheck: true,
      evidenceDiscipline: 'guard',
    },
  });
  const staleWorkspace = normalizeResearchWorkspace({
    language: 'en-US',
    mode: 'paper',
    requirement: 'Transformer paper background updated',
    toolPolicy: {
      allowWebSearch: true,
      allowAcademicSearch: true,
      allowDerivationCheck: true,
      evidenceDiscipline: 'guard',
    },
    workspace: {
      paperContext: buildSingleContext(
        'Transformer',
        'Transformer uses dense attention.',
        'Uses full attention.',
        'Strong translation results.',
        'Quadratic cost remains high.',
      ),
      paperInputs: [{ id: 'paper_1', title: 'Transformer', parsedPdfText: 'dense attention' }],
      researchSources: [{ title: 'Background', url: 'https://example.com' }],
      contextSignature: initialSignature,
      bootstrapStatus: 'ready',
      bootstrapSignature: initialSignature,
      workflow: {
        lastCompletedSignature: 'bootstrap_sig',
        lastCompletedAt: 10,
      },
    } satisfies ResearchWorkspace,
  });

  assert.equal(staleWorkspace.bootstrapStatus, 'stale');
  assert.equal(staleWorkspace.researchSources, undefined);
  assert.equal(staleWorkspace.workflow?.lastCompletedSignature, undefined);
  assert.notEqual(staleWorkspace.contextSignature, initialSignature);
});

test('normalizeResearchWorkspace preserves repoTarget and can infer it from repo_read artifacts', () => {
  const directWorkspace = normalizeResearchWorkspace({
    language: 'en-US',
    workspace: {
      repoTarget: {
        kind: 'workspace',
        path: '/tmp/openmaic',
        focus: ['entrypoints', 'configs'],
      },
    },
  });

  assert.equal(directWorkspace.repoTarget?.path, '/tmp/openmaic');
  assert.deepEqual(directWorkspace.repoTarget?.focus, ['entrypoints', 'configs']);

  const inferredWorkspace = normalizeResearchWorkspace({
    language: 'en-US',
    workspace: {
      researchArtifacts: [
        {
          id: 'artifact_repo',
          kind: 'repo_read',
          title: 'Repo Read',
          summary: 'Repo summary',
          status: 'ready',
          items: [
            {
              itemType: 'repo_overview',
              id: 'repo_overview_1',
              title: 'Repo Overview',
              summary: 'Repo summary',
              path: '/tmp/openmaic',
              focus: ['entrypoints', 'configs'],
              tree: ['app/', 'lib/'],
            },
          ],
          sources: [],
          warnings: [],
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    } satisfies ResearchWorkspace,
  });

  assert.equal(inferredWorkspace.repoTarget?.path, '/tmp/openmaic');
  assert.deepEqual(inferredWorkspace.repoTarget?.focus, ['entrypoints', 'configs']);
});

test('upsertResearchJob keeps the newest job snapshot and normalizes job history', () => {
  const baseWorkspace = normalizeResearchWorkspace({
    language: 'en-US',
    workspace: {
      jobs: [
        {
          id: 'job_1',
          intent: 'paper_bootstrap',
          provider: 'openai_responses',
          executionMode: 'background',
          status: 'queued',
          message: 'Queued',
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    } satisfies ResearchWorkspace,
  });

  const nextWorkspace = upsertResearchJob({
    language: 'en-US',
    workspace: baseWorkspace,
    job: {
      id: 'job_1',
      intent: 'paper_bootstrap',
      provider: 'openai_responses',
      executionMode: 'background',
      status: 'succeeded',
      message: 'Completed',
      resultSummary: 'Mapped compare grounding into the classroom context.',
      createdAt: 1,
      updatedAt: 10,
      completedAt: 10,
      canCancel: false,
    },
  });

  assert.equal(nextWorkspace.jobs?.length, 1);
  assert.equal(nextWorkspace.jobs?.[0]?.status, 'succeeded');
  assert.equal(
    nextWorkspace.jobs?.[0]?.resultSummary,
    'Mapped compare grounding into the classroom context.',
  );
  assert.equal(nextWorkspace.jobs?.[0]?.canCancel, false);
});

test('getClaimCandidatesForWorkspace filters compare claims by selected paper scope', () => {
  const compareContext = buildComparePaperContext(
    [
      {
        input: { id: 'paper_1', title: 'Transformer' },
        context: buildSingleContext(
          'Transformer',
          'Transformer uses full attention.',
          'Uses full attention.',
          'Strong translation results.',
          'Quadratic cost remains high.',
        ),
      },
      {
        input: { id: 'paper_2', title: 'Performer' },
        context: buildSingleContext(
          'Performer',
          'Performer approximates long-context attention.',
          'Uses random feature attention.',
          'Efficient long-context benchmarks.',
          'Approximation quality depends on features.',
        ),
      },
    ],
    'Compare Transformer and Performer.',
    'en-US',
  );

  const workspace = normalizeResearchWorkspace({
    language: 'en-US',
    workspace: {
      paperContext: compareContext,
      paperInputs: [
        { id: 'paper_1', title: 'Transformer' },
        { id: 'paper_2', title: 'Performer' },
      ],
    } satisfies ResearchWorkspace,
  });

  const filteredClaims = getClaimCandidatesForWorkspace({
    language: 'en-US',
    workspace,
    selection: { paperInputId: 'paper_2' },
  });

  assert.ok(filteredClaims.length > 0);
  assert.ok(
    filteredClaims.every(
      (claim) => !claim.claim.includes('Transformer:') || claim.claim.includes('Performer'),
    ),
  );
});

test('normalizeStageResearchState backfills researchWorkspace from legacy stage fields', () => {
  const stage = normalizeStageResearchState({
    id: 'stage_1',
    name: 'Transformer',
    createdAt: 1,
    updatedAt: 1,
    language: 'en-US',
    paperContext: buildSingleContext(
      'Transformer',
      'Transformer uses dense attention.',
      'Uses full attention.',
      'Strong translation results.',
      'Quadratic cost remains high.',
    ),
    researchSources: [{ title: 'Background', url: 'https://example.com' }],
  } as Stage);

  assert.ok(stage.researchWorkspace);
  assert.equal(stage.researchWorkspace?.paperContext?.kind, 'single');
  assert.equal(stage.researchWorkspace?.researchSources?.[0]?.url, 'https://example.com');
});
