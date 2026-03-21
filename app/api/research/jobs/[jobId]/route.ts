import OpenAI from 'openai';
import { NextRequest } from 'next/server';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import {
  isValidResearchJobId,
  markResearchJobCancelled,
  readResearchJob,
} from '@/lib/server/research-job-store';
import { resolveOpenAIResearchClientConfig } from '@/lib/research/openai-responses';

interface RouteParams {
  params: Promise<{
    jobId: string;
  }>;
}

export async function GET(_: NextRequest, { params }: RouteParams) {
  const { jobId } = await params;
  if (!isValidResearchJobId(jobId)) {
    return apiError('INVALID_REQUEST', 400, 'Invalid research job id');
  }

  const record = await readResearchJob(jobId);
  if (!record) {
    return apiError('INVALID_REQUEST', 404, 'Research job not found');
  }

  return apiSuccess({
    job: record.job,
    ...(record.result ? record.result : {}),
  });
}

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { jobId } = await params;
  if (!isValidResearchJobId(jobId)) {
    return apiError('INVALID_REQUEST', 400, 'Invalid research job id');
  }

  const body = (await req.json().catch(() => ({}))) as {
    action?: string;
  };
  if (body.action !== 'cancel') {
    return apiError('INVALID_REQUEST', 400, 'Only cancel is supported');
  }

  const record = await readResearchJob(jobId);
  if (!record) {
    return apiError('INVALID_REQUEST', 404, 'Research job not found');
  }

  if (
    record.job.provider === 'openai_responses' &&
    record.job.responseId &&
    (record.job.status === 'queued' || record.job.status === 'running')
  ) {
    const config = resolveOpenAIResearchClientConfig(req.headers);
    if (config) {
      const client = new OpenAI({
        apiKey: config.apiKey,
        ...(config.baseURL ? { baseURL: config.baseURL } : {}),
      });
      try {
        await client.responses.cancel(record.job.responseId);
      } catch {
        // Best-effort cancellation. The local job state is still updated below.
      }
    }
  }

  const cancelled = await markResearchJobCancelled(jobId);
  return apiSuccess({
    job: cancelled.job,
  });
}
