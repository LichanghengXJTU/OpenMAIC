import test from 'node:test';
import assert from 'node:assert/strict';
import { buildComparePaperContext } from '../generation/paper-mode.ts';
import { buildAcademicSearchArtifact, buildClaimVerifyArtifact } from './artifact-builders.ts';
import { buildResearchWorkflowPlan, runResearchWorkflowPlan } from './workflow.ts';
import { normalizeResearchWorkspace } from './workspace.ts';
import type {
  PaperClaimVerification,
  ResearchWorkspace,
  SinglePaperContext,
} from '../types/generation.ts';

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
    keyFormulas: [
      {
        description: `${title} score`,
        latex: 'L = T / N',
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
        id: `${title}_formula`,
        kind: 'formula',
        title: `${title} score`,
        summary: 'The paper defines L = T / N.',
        page: 4,
        sceneSection: 'formula_or_reasoning',
      },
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
      layout: [{ page: 4, type: 'formula', content: 'L = T / N' }],
      tables: [],
      formulas: [{ page: 4, latex: 'L = T / N' }],
    },
  };
}

test('buildResearchWorkflowPlan schedules paper bootstrap as academic_search then claim_verify', () => {
  const workspace = normalizeResearchWorkspace({
    language: 'en-US',
    mode: 'paper',
    requirement: 'Transformer paper background',
    toolPolicy: {
      allowWebSearch: true,
      allowAcademicSearch: true,
    },
    paperContext: buildSingleContext(
      'Transformer',
      'Transformer uses dense attention.',
      'Uses full attention.',
      'Strong translation results.',
      'Quadratic cost remains high.',
    ),
  });

  const plan = buildResearchWorkflowPlan({
    language: 'en-US',
    intent: 'paper_bootstrap',
    mode: 'paper',
    workspace,
    toolPolicy: {
      allowWebSearch: true,
      allowAcademicSearch: true,
    },
    query: 'Transformer paper background',
  });

  assert.deepEqual(
    plan.steps.map((step) => step.task),
    ['academic_search', 'claim_verify'],
  );
  assert.equal(plan.trigger, 'auto_bootstrap');
});

test('buildResearchWorkflowPlan keeps deepen_selection scoped to claim_verify and derivation_check', () => {
  const compareContext = buildComparePaperContext(
    [
      {
        input: { id: 'paper_1', title: 'Transformer' },
        context: buildSingleContext(
          'Transformer',
          'Transformer uses dense attention.',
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
    mode: 'paper',
    requirement: 'Compare Transformer and Performer.',
    toolPolicy: {
      allowWebSearch: true,
      allowAcademicSearch: true,
      allowDerivationCheck: true,
    },
    workspace: {
      paperContext: compareContext,
      paperInputs: [
        { id: 'paper_1', title: 'Transformer' },
        { id: 'paper_2', title: 'Performer' },
      ],
      researchSources: [{ title: 'Context', url: 'https://example.com/context' }],
    } satisfies ResearchWorkspace,
  });

  const plan = buildResearchWorkflowPlan({
    language: 'en-US',
    intent: 'deepen_selection',
    mode: 'paper',
    workspace,
    selection: { paperInputId: 'paper_2' },
    toolPolicy: {
      allowWebSearch: true,
      allowAcademicSearch: true,
      allowDerivationCheck: true,
    },
    query: 'Performer background',
  });

  assert.deepEqual(
    plan.steps.map((step) => step.task),
    ['claim_verify', 'derivation_check'],
  );
  assert.equal(plan.trigger, 'manual_deepen');
});

test('buildResearchWorkflowPlan records openai compare bootstrap as background claim_verify only', () => {
  const compareContext = buildComparePaperContext(
    [
      {
        input: { id: 'paper_1', title: 'Transformer' },
        context: buildSingleContext(
          'Transformer',
          'Transformer uses dense attention.',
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
    mode: 'paper',
    requirement: 'Compare Transformer and Performer.',
    toolPolicy: {
      allowWebSearch: true,
      allowAcademicSearch: true,
      allowDerivationCheck: true,
    },
    workspace: {
      paperContext: compareContext,
      paperInputs: [
        { id: 'paper_1', title: 'Transformer' },
        { id: 'paper_2', title: 'Performer' },
      ],
    } satisfies ResearchWorkspace,
  });

  const plan = buildResearchWorkflowPlan({
    language: 'en-US',
    intent: 'paper_bootstrap',
    mode: 'paper',
    provider: 'openai_responses',
    executionMode: 'background',
    workspace,
    toolPolicy: {
      allowWebSearch: true,
      allowAcademicSearch: true,
      allowDerivationCheck: true,
    },
    query: 'Compare Transformer and Performer.',
  });

  assert.equal(plan.provider, 'openai_responses');
  assert.equal(plan.executionMode, 'background');
  assert.deepEqual(
    plan.steps.map((step) => step.task),
    ['claim_verify'],
  );
});

test('runResearchWorkflowPlan keeps claim_verify running after an optional academic_search failure', async () => {
  const workspace = normalizeResearchWorkspace({
    language: 'en-US',
    mode: 'paper',
    requirement: 'Transformer background',
    toolPolicy: {
      allowWebSearch: true,
      allowAcademicSearch: true,
    },
    paperContext: buildSingleContext(
      'Transformer',
      'Transformer uses dense attention.',
      'Uses full attention.',
      'Strong translation results.',
      'Quadratic cost remains high.',
    ),
  });
  const claimVerifications: PaperClaimVerification[] = [
    {
      id: 'claim_1',
      claim: 'Transformer uses full attention.',
      sceneSection: 'problem',
      status: 'verified',
      rationale: 'Direct local support exists.',
      evidenceRefIds: ['Transformer_formula'],
      sources: [],
      mode: 'local',
      updatedAt: 2,
    },
  ];
  const claimArtifact = buildClaimVerifyArtifact({
    language: 'en-US',
    claimVerifications,
    usedWebSources: [],
  });

  const result = await runResearchWorkflowPlan({
    language: 'en-US',
    intent: 'paper_bootstrap',
    mode: 'paper',
    workspace,
    toolPolicy: {
      allowWebSearch: true,
      allowAcademicSearch: true,
    },
    query: 'Transformer background',
    executeTask: async (params) => {
      if (params.task === 'academic_search') {
        throw new Error('search failed');
      }

      if (params.task === 'claim_verify') {
        return {
          artifact: claimArtifact,
          workspacePatch: {
            researchArtifacts: [...(params.workspace?.researchArtifacts || []), claimArtifact],
            paperContext: params.workspace?.paperContext
              ? {
                  ...params.workspace.paperContext,
                  claimVerifications,
                }
              : undefined,
          },
          taskMeta: {
            task: 'claim_verify',
            updatedAt: 2,
            claimCount: claimVerifications.length,
          },
          claimVerifications,
          researchSources: [],
        };
      }
      throw new Error(`unexpected task ${params.task}`);
    },
  });

  assert.deepEqual(
    result.taskRuns.map((run) => run.status),
    ['failed', 'succeeded'],
  );
  assert.ok(
    result.workspace.researchArtifacts?.some((artifact) => artifact.kind === 'claim_verify'),
  );
  assert.equal(result.workspace.bootstrapStatus, 'needs_review');
});

test('runResearchWorkflowPlan reuses completed paper bootstrap when artifacts still exist', async () => {
  const baseWorkspace = normalizeResearchWorkspace({
    language: 'en-US',
    mode: 'paper',
    requirement: 'Transformer paper background',
    toolPolicy: {
      allowWebSearch: true,
      allowAcademicSearch: true,
    },
    paperContext: buildSingleContext(
      'Transformer',
      'Transformer uses dense attention.',
      'Uses full attention.',
      'Strong translation results.',
      'Quadratic cost remains high.',
    ),
    researchArtifacts: [
      buildAcademicSearchArtifact({
        language: 'en-US',
        sources: [{ title: 'Context', url: 'https://example.com/context' }],
      }),
      buildClaimVerifyArtifact({
        language: 'en-US',
        claimVerifications: [
          {
            id: 'claim_1',
            claim: 'Transformer uses full attention.',
            sceneSection: 'problem',
            status: 'verified',
            rationale: 'Direct local support exists.',
            evidenceRefIds: ['Transformer_formula'],
            sources: [],
            mode: 'local',
            updatedAt: 2,
          },
        ],
        usedWebSources: [],
      }),
    ],
  });
  const plan = buildResearchWorkflowPlan({
    language: 'en-US',
    intent: 'paper_bootstrap',
    mode: 'paper',
    workspace: baseWorkspace,
    toolPolicy: {
      allowWebSearch: true,
      allowAcademicSearch: true,
    },
    query: 'Transformer paper background',
  });
  const workspace = normalizeResearchWorkspace({
    language: 'en-US',
    workspace: {
      ...baseWorkspace,
      bootstrapStatus: 'ready',
      bootstrapSignature: baseWorkspace.contextSignature,
      workflow: {
        currentPlan: plan,
        recentRuns: [],
        lastCompletedSignature: plan.signature,
        lastCompletedAt: 5,
      },
    },
  });
  let calls = 0;

  const result = await runResearchWorkflowPlan({
    language: 'en-US',
    intent: 'paper_bootstrap',
    mode: 'paper',
    workspace,
    toolPolicy: {
      allowWebSearch: true,
      allowAcademicSearch: true,
    },
    query: 'Transformer paper background',
    executeTask: async () => {
      calls += 1;
      throw new Error('should not execute');
    },
  });

  assert.equal(calls, 0);
  assert.ok(result.taskRuns.length > 0);
  assert.ok(result.taskRuns.every((run) => run.status === 'skipped'));
});

test('runResearchWorkflowPlan distinguishes gated and failed repo_scan preflight states', async () => {
  const gatedResult = await runResearchWorkflowPlan({
    language: 'en-US',
    intent: 'repo_scan',
    mode: 'lesson',
    workspace: normalizeResearchWorkspace({
      language: 'en-US',
      repoTarget: {
        kind: 'workspace',
        path: '/tmp/openmaic',
      },
    }),
    toolPolicy: {
      allowRepoRead: true,
    },
    executeTask: async () => {
      throw new Error('repo_read should be preflight-gated');
    },
  });

  assert.equal(gatedResult.taskRuns[0]?.status, 'gated');

  const failedResult = await runResearchWorkflowPlan({
    language: 'en-US',
    intent: 'repo_scan',
    mode: 'explore',
    workspace: normalizeResearchWorkspace({
      language: 'en-US',
    }),
    toolPolicy: {
      allowRepoRead: true,
    },
    executeTask: async () => {
      throw new Error('repo_read should fail before execution');
    },
  });

  assert.equal(failedResult.taskRuns[0]?.status, 'failed');
});
