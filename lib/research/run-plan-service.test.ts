import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { buildComparePaperContext } from '../generation/paper-mode.ts';
import {
  createPreparedResearchBackgroundJob,
  executePreparedResearchPlan,
  prepareResearchPlanExecution,
} from './run-plan-service.ts';
import { normalizeResearchWorkspace } from './workspace.ts';
import { readResearchJob } from '../server/research-job-store.ts';
import type { ResearchWorkspace, SinglePaperContext } from '../types/generation.ts';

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

function buildCompareWorkspace(): ResearchWorkspace {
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

  return normalizeResearchWorkspace({
    language: 'en-US',
    mode: 'paper',
    requirement: 'Compare Transformer and Performer.',
    workspace: {
      paperContext: compareContext,
      paperInputs: [
        {
          id: 'paper_1',
          title: 'Transformer',
          parsedPdfText: 'Transformer uses dense attention in every layer.',
        },
        {
          id: 'paper_2',
          title: 'Performer',
          parsedPdfText: 'Performer approximates attention with random features.',
        },
      ],
    } satisfies ResearchWorkspace,
  });
}

function buildEmptyCompareWorkspace(): ResearchWorkspace {
  return normalizeResearchWorkspace({
    language: 'en-US',
    mode: 'paper',
    requirement: 'Compare two papers.',
    workspace: {
      paperContext: {
        kind: 'compare',
        paperSummary: '',
        discussionPrompts: [],
        readingChecklist: [],
        evidenceRefs: [],
        claimVerifications: [],
        papers: [],
        sharedQuestion: '',
        comparisonMatrix: [],
      },
      paperInputs: [
        { id: 'paper_1', title: 'Paper A' },
        { id: 'paper_2', title: 'Paper B' },
      ],
    } satisfies ResearchWorkspace,
  });
}

function researchJobFile(jobId: string): string {
  return path.join(process.cwd(), 'data', 'research-jobs', `${jobId}.json`);
}

test('prepareResearchPlanExecution defaults compare bootstrap to openai background execution', () => {
  const execution = prepareResearchPlanExecution({
    body: {
      language: 'en-US',
      intent: 'paper_bootstrap',
      mode: 'paper',
      workspace: buildCompareWorkspace(),
      query: 'Compare Transformer and Performer.',
    },
    headers: new Headers(),
  });

  assert.equal(execution.provider, 'openai_responses');
  assert.equal(execution.executionMode, 'background');
  assert.equal(execution.plan.provider, 'openai_responses');
  assert.equal(execution.plan.executionMode, 'background');
  assert.deepEqual(
    execution.plan.steps.map((step) => step.task),
    ['claim_verify'],
  );
});

test('createPreparedResearchBackgroundJob persists queued polling metadata', async () => {
  const execution = prepareResearchPlanExecution({
    body: {
      language: 'en-US',
      intent: 'paper_bootstrap',
      mode: 'paper',
      workspace: buildCompareWorkspace(),
      query: 'Compare Transformer and Performer.',
    },
    headers: new Headers(),
  });

  const background = await createPreparedResearchBackgroundJob({
    execution,
    baseUrl: 'https://example.com',
  });

  try {
    assert.equal(background.kind, 'background');
    assert.equal(background.job.status, 'queued');
    assert.match(background.job.pollUrl || '', /^https:\/\/example\.com\/api\/research\/jobs\//);
    assert.equal(background.job.cancelUrl, background.job.pollUrl);

    const persisted = await readResearchJob(background.job.id);
    assert.ok(persisted);
    assert.equal(persisted?.job.status, 'queued');
    assert.equal(persisted?.job.planSignature, background.plan.signature);
    assert.equal(persisted?.job.pollUrl, background.job.pollUrl);
  } finally {
    await fs.rm(researchJobFile(background.job.id), { force: true });
  }
});

test('executePreparedResearchPlan falls back locally when OpenAI compare bootstrap cannot proceed', async () => {
  const execution = prepareResearchPlanExecution({
    body: {
      language: 'en-US',
      intent: 'paper_bootstrap',
      mode: 'paper',
      workspace: buildEmptyCompareWorkspace(),
      query: 'Compare two papers.',
    },
    headers: new Headers(),
  });

  const result = await executePreparedResearchPlan(execution);

  assert.equal(result.kind, 'foreground');
  assert.equal(result.plan.provider, 'local');
  assert.equal(result.plan.executionMode, 'foreground');
  assert.equal(result.taskRuns.length, 0);
  assert.equal(result.workspacePatch.bootstrapStatus, 'needs_review');
  assert.equal(
    result.workspacePatch.lastBootstrapError,
    'OpenAI compare bootstrap requires 2-3 parsed paper inputs',
  );
  assert.equal(result.workspacePatch.knowledgeBase?.status, 'failed');
});
