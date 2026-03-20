import { NextRequest } from 'next/server';
import { generateText } from 'ai';
import { createLogger } from '@/lib/logger';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { normalizeProviderVerificationError } from '@/lib/server/provider-verification.mjs';
import { resolveModel } from '@/lib/server/resolve-model';

const log = createLogger('Verify Model');

export async function POST(req: NextRequest) {
  try {
    const { apiKey, baseUrl, model, providerType, requiresApiKey } = await req.json();

    if (!model) {
      return apiError('MISSING_REQUIRED_FIELD', 400, 'Model name is required');
    }

    // Parse model string and resolve server-side fallback
    let languageModel;
    try {
      const result = resolveModel({
        modelString: model,
        apiKey: apiKey || '',
        baseUrl: baseUrl || undefined,
        providerType,
        requiresApiKey,
      });
      languageModel = result.model;
    } catch (error) {
      return apiError(
        'INVALID_REQUEST',
        401,
        error instanceof Error ? error.message : String(error),
      );
    }

    // Send a minimal test message
    const { text } = await generateText({
      model: languageModel,
      prompt: 'Say "OK" if you can hear me.',
    });

    return apiSuccess({
      message: 'Connection successful',
      response: text,
    });
  } catch (error) {
    const normalizedError = normalizeProviderVerificationError(error);
    log.error('API test error:', normalizedError.sanitizedMessage);

    return apiError('INTERNAL_ERROR', 500, normalizedError.message);
  }
}
