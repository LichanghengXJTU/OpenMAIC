import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  createResearchJob,
  markResearchJobCancelled,
  markResearchJobFailed,
  markResearchJobRunning,
  markResearchJobSucceeded,
  readResearchJob,
  updateResearchJobProgress,
} from './research-job-store.ts';

function jobFile(jobId: string): string {
  return path.join(process.cwd(), 'data', 'research-jobs', `${jobId}.json`);
}

test('research job store persists queued, running, and succeeded states', async () => {
  const jobId = `job_success_${Date.now()}`;

  try {
    const created = await createResearchJob({
      id: jobId,
      intent: 'paper_bootstrap',
      provider: 'openai_responses',
      executionMode: 'background',
      selectionLabel: 'Transformer vs Performer',
      planSignature: 'plan_sig_success',
      pollUrl: `http://localhost/api/research/jobs/${jobId}`,
      cancelUrl: `http://localhost/api/research/jobs/${jobId}`,
      message: 'Queued',
    });
    assert.equal(created.job.status, 'queued');

    const running = await markResearchJobRunning(jobId, {
      message: 'Running',
      phase: 'dispatch',
    });
    assert.equal(running.job.status, 'running');
    assert.equal(running.job.phase, 'dispatch');

    const progressed = await updateResearchJobProgress(jobId, {
      message: 'Waiting for OpenAI',
      phase: 'waiting',
      responseId: 'resp_123',
      canCancel: true,
    });
    assert.equal(progressed.job.status, 'running');
    assert.equal(progressed.job.responseId, 'resp_123');
    assert.equal(progressed.job.phase, 'waiting');

    const succeeded = await markResearchJobSucceeded(jobId, {
      result: {
        researchContext: 'compare bootstrap result',
      },
      resultSummary: 'Mapped compare grounding into the workspace.',
    });
    assert.equal(succeeded.job.status, 'succeeded');
    assert.equal(succeeded.job.canCancel, false);
    assert.equal(succeeded.job.resultSummary, 'Mapped compare grounding into the workspace.');
    assert.ok(succeeded.job.completedAt);

    const persisted = await readResearchJob(jobId);
    assert.equal(persisted?.job.status, 'succeeded');
    assert.equal(persisted?.job.responseId, 'resp_123');
    assert.equal(persisted?.result?.researchContext, 'compare bootstrap result');
  } finally {
    await fs.rm(jobFile(jobId), { force: true });
  }
});

test('research job store persists failed terminal state', async () => {
  const jobId = `job_failed_${Date.now()}`;

  try {
    await createResearchJob({
      id: jobId,
      intent: 'paper_bootstrap',
      provider: 'openai_responses',
      executionMode: 'background',
      pollUrl: `http://localhost/api/research/jobs/${jobId}`,
      cancelUrl: `http://localhost/api/research/jobs/${jobId}`,
      message: 'Queued',
    });

    const failed = await markResearchJobFailed(jobId, 'OpenAI compare bootstrap failed', {
      message: 'Failed',
      phase: 'waiting',
    });
    assert.equal(failed.job.status, 'failed');
    assert.equal(failed.job.canCancel, false);
    assert.equal(failed.job.error, 'OpenAI compare bootstrap failed');
    assert.equal(failed.job.phase, 'waiting');

    const persisted = await readResearchJob(jobId);
    assert.equal(persisted?.job.status, 'failed');
    assert.equal(persisted?.job.error, 'OpenAI compare bootstrap failed');
  } finally {
    await fs.rm(jobFile(jobId), { force: true });
  }
});

test('research job store persists cancelled terminal state', async () => {
  const jobId = `job_cancelled_${Date.now()}`;

  try {
    await createResearchJob({
      id: jobId,
      intent: 'paper_bootstrap',
      provider: 'openai_responses',
      executionMode: 'background',
      pollUrl: `http://localhost/api/research/jobs/${jobId}`,
      cancelUrl: `http://localhost/api/research/jobs/${jobId}`,
      message: 'Queued',
    });

    const cancelled = await markResearchJobCancelled(jobId, {
      message: 'Cancelled by user',
    });
    assert.equal(cancelled.job.status, 'cancelled');
    assert.equal(cancelled.job.canCancel, false);
    assert.equal(cancelled.job.message, 'Cancelled by user');
    assert.ok(cancelled.job.completedAt);

    const persisted = await readResearchJob(jobId);
    assert.equal(persisted?.job.status, 'cancelled');
    assert.equal(persisted?.job.message, 'Cancelled by user');
  } finally {
    await fs.rm(jobFile(jobId), { force: true });
  }
});
