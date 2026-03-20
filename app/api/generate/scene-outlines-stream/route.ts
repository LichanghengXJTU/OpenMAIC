/**
 * Scene Outlines Streaming API (SSE)
 *
 * Streams outline generation via Server-Sent Events.
 * Emits individual outline objects as they're parsed from the LLM response,
 * so the frontend can display them incrementally.
 *
 * SSE events:
 *   { type: 'outline', data: SceneOutline, index: number }
 *   { type: 'done', outlines: SceneOutline[] }
 *   { type: 'error', error: string }
 */

import { NextRequest } from 'next/server';
import { callLLM, streamLLM } from '@/lib/ai/llm';
import { buildPrompt, PROMPT_IDS } from '@/lib/generation/prompts';
import {
  formatImageDescription,
  formatImagePlaceholder,
  buildVisionUserContent,
  uniquifyMediaElementIds,
  formatTeacherPersonaForPrompt,
} from '@/lib/generation/generation-pipeline';
import type { AgentInfo } from '@/lib/generation/generation-pipeline';
import { MAX_PDF_CONTENT_CHARS, MAX_VISION_IMAGES } from '@/lib/constants/generation';
import { nanoid } from 'nanoid';
import type {
  EvidenceDiscipline,
  PaperContext,
  UserRequirements,
  PdfImage,
  SceneOutline,
  ImageMapping,
} from '@/lib/types/generation';
import { apiError } from '@/lib/server/api-response';
import { createLogger } from '@/lib/logger';
import { resolveModelFromHeaders } from '@/lib/server/resolve-model';
import { buildTeacherControlPrompt, resolveToolPolicy } from '@/lib/generation/tool-policy';
import {
  formatPaperContextForPrompt,
  normalizePaperModeOutlines,
} from '@/lib/generation/paper-mode';
import { formatEvidenceDisciplineContext } from '@/lib/generation/evidence-discipline';
import {
  buildOutlineSseDiagnostics,
  classifyOutlineFailure,
  extractNewOutlines,
  parseOutlineArrayFromText,
  type OutlineDoneEventPayload,
  type OutlineErrorEventPayload,
  type OutlineRetryEventPayload,
  type OutlineFailureKind,
} from '@/lib/generation/outline-diagnostics';
const log = createLogger('Outlines Stream');

export const maxDuration = 300;

function finalizeOutlines(
  parsedOutlines: SceneOutline[],
  requirements: UserRequirements,
  evidenceDiscipline: EvidenceDiscipline | undefined,
  paperContext?: PaperContext,
): SceneOutline[] {
  const uniquifiedOutlines = uniquifyMediaElementIds(parsedOutlines);
  return requirements.mode === 'paper'
    ? uniquifyMediaElementIds(
        normalizePaperModeOutlines(
          uniquifiedOutlines,
          paperContext,
          requirements.requirement,
          requirements.language,
          evidenceDiscipline,
        ),
      )
    : uniquifiedOutlines;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();

    // Get API configuration from request headers
    const { model: languageModel, modelInfo, modelString } = resolveModelFromHeaders(req);

    if (!body.requirements) {
      return apiError('MISSING_REQUIRED_FIELD', 400, 'Requirements are required');
    }

    const {
      requirements,
      pdfText,
      pdfImages,
      imageMapping,
      researchContext,
      paperContext,
      agents,
    } = body as {
      requirements: UserRequirements;
      pdfText?: string;
      pdfImages?: PdfImage[];
      imageMapping?: ImageMapping;
      researchContext?: string;
      paperContext?: PaperContext;
      agents?: AgentInfo[];
    };

    // Detect vision capability
    const hasVision = !!modelInfo?.capabilities?.vision;

    // Build prompt (same logic as generateSceneOutlinesFromRequirements)
    let availableImagesText =
      requirements.language === 'zh-CN' ? '无可用图片' : 'No images available';
    let visionImages: Array<{ id: string; src: string }> | undefined;

    if (pdfImages && pdfImages.length > 0) {
      if (hasVision && imageMapping) {
        // Vision mode: split into vision images (first N) and text-only (rest)
        const allWithSrc = pdfImages.filter((img) => imageMapping[img.id]);
        const visionSlice = allWithSrc.slice(0, MAX_VISION_IMAGES);
        const textOnlySlice = allWithSrc.slice(MAX_VISION_IMAGES);
        const noSrcImages = pdfImages.filter((img) => !imageMapping[img.id]);

        const visionDescriptions = visionSlice.map((img) =>
          formatImagePlaceholder(img, requirements.language),
        );
        const textDescriptions = [...textOnlySlice, ...noSrcImages].map((img) =>
          formatImageDescription(img, requirements.language),
        );
        availableImagesText = [...visionDescriptions, ...textDescriptions].join('\n');

        visionImages = visionSlice.map((img) => ({
          id: img.id,
          src: imageMapping[img.id],
          width: img.width,
          height: img.height,
        }));
      } else {
        // Text-only mode: full descriptions
        availableImagesText = pdfImages
          .map((img) => formatImageDescription(img, requirements.language))
          .join('\n');
      }
    }

    // Build media generation policy based on enabled flags
    const resolvedToolPolicy = resolveToolPolicy(requirements.mode, requirements.toolPolicy);
    const imageGenerationEnabled =
      requirements.toolPolicy != null
        ? resolvedToolPolicy.allowImageGeneration
        : req.headers.get('x-image-generation-enabled') === 'true';
    const videoGenerationEnabled =
      requirements.toolPolicy != null
        ? resolvedToolPolicy.allowVideoGeneration
        : req.headers.get('x-video-generation-enabled') === 'true';
    let mediaGenerationPolicy = '';
    if (!imageGenerationEnabled && !videoGenerationEnabled) {
      mediaGenerationPolicy =
        '**IMPORTANT: Do NOT include any mediaGenerations in the outlines. Both image and video generation are disabled.**';
    } else if (!imageGenerationEnabled) {
      mediaGenerationPolicy =
        '**IMPORTANT: Do NOT include any image mediaGenerations (type: "image") in the outlines. Image generation is disabled. Video generation is allowed.**';
    } else if (!videoGenerationEnabled) {
      mediaGenerationPolicy =
        '**IMPORTANT: Do NOT include any video mediaGenerations (type: "video") in the outlines. Video generation is disabled. Image generation is allowed.**';
    }

    // Build teacher context from agents (if available)
    const teacherContext = formatTeacherPersonaForPrompt(agents);

    const prompts = buildPrompt(PROMPT_IDS.REQUIREMENTS_TO_OUTLINES, {
      requirement: requirements.requirement,
      language: requirements.language,
      pdfContent: pdfText
        ? pdfText.substring(0, MAX_PDF_CONTENT_CHARS)
        : requirements.language === 'zh-CN'
          ? '无'
          : 'None',
      availableImages: availableImagesText,
      researchContext: researchContext || (requirements.language === 'zh-CN' ? '无' : 'None'),
      mediaGenerationPolicy,
      teacherContext,
      controlContext: buildTeacherControlPrompt(requirements),
      evidenceDisciplineContext:
        requirements.mode === 'paper'
          ? formatEvidenceDisciplineContext({
              language: requirements.language,
              paperContext,
              evidenceDiscipline: resolvedToolPolicy.evidenceDiscipline,
            })
          : '',
      paperContext:
        requirements.mode === 'paper'
          ? formatPaperContextForPrompt(
              paperContext,
              requirements.requirement,
              requirements.language,
            )
          : '',
    });

    if (!prompts) {
      return apiError('INTERNAL_ERROR', 500, 'Prompt template not found');
    }

    log.info(
      `Generating outlines: "${requirements.requirement.substring(0, 50)}" [model=${modelString}]`,
    );

    // Create SSE stream with heartbeat to prevent connection timeout
    const encoder = new TextEncoder();
    const HEARTBEAT_INTERVAL_MS = 15_000;
    const stream = new ReadableStream({
      async start(controller) {
        // Heartbeat: periodically send SSE comments to keep the connection alive.
        let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
        const startHeartbeat = () => {
          stopHeartbeat();
          heartbeatTimer = setInterval(() => {
            try {
              controller.enqueue(encoder.encode(`:heartbeat\n\n`));
            } catch {
              stopHeartbeat();
            }
          }, HEARTBEAT_INTERVAL_MS);
        };
        const stopHeartbeat = () => {
          if (heartbeatTimer) {
            clearInterval(heartbeatTimer);
            heartbeatTimer = null;
          }
        };

        const MAX_STREAM_RETRIES = 2;

        try {
          startHeartbeat();

          const streamParams = visionImages?.length
            ? {
                model: languageModel,
                system: prompts.system,
                messages: [
                  {
                    role: 'user' as const,
                    content: buildVisionUserContent(prompts.user, visionImages),
                  },
                ],
                maxOutputTokens: modelInfo?.outputWindow,
              }
            : {
                model: languageModel,
                system: prompts.system,
                prompt: prompts.user,
                maxOutputTokens: modelInfo?.outputWindow,
              };

          let parsedOutlines: SceneOutline[] = [];
          let lastError = 'Failed to generate outlines';
          let lastFailureKind: OutlineFailureKind = 'stream_error';
          let lastRawPreview = '';
          let fallbackUsed = false;
          const maxAttempts = MAX_STREAM_RETRIES + 1;
          let attemptCount = 0;
          const emitSse = (
            payload: OutlineRetryEventPayload | OutlineErrorEventPayload | OutlineDoneEventPayload,
          ) => {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
          };

          for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            attemptCount = attempt;
            let fullText = '';
            try {
              const result = streamLLM(streamParams, 'scene-outlines-stream');
              parsedOutlines = [];

              for await (const chunk of result.textStream) {
                fullText += chunk;

                // Try to extract new outlines from the accumulated text
                const newOutlines = extractNewOutlines(fullText, parsedOutlines.length);
                for (const outline of newOutlines) {
                  // Ensure ID and order
                  const enriched = {
                    ...outline,
                    id: outline.id || nanoid(),
                    order: parsedOutlines.length + 1,
                  };
                  parsedOutlines.push(enriched);

                  const event = JSON.stringify({
                    type: 'outline',
                    data: enriched,
                    index: parsedOutlines.length - 1,
                  });
                  controller.enqueue(encoder.encode(`data: ${event}\n\n`));
                }
              }

              // Validate: got outlines?
              if (parsedOutlines.length > 0) break;

              const failure = classifyOutlineFailure({
                rawText: fullText,
                requestAborted: req.signal.aborted,
              });
              lastError = failure.error;
              lastFailureKind = failure.failureKind;
              lastRawPreview = failure.rawPreview;

              if (attempt < maxAttempts) {
                log.warn(
                  `Outline generation retry (${attempt}/${maxAttempts}) after ${failure.failureKind}`,
                );
                emitSse({
                  type: 'retry',
                  attempt,
                  maxAttempts,
                  failureKind: failure.failureKind,
                  model: modelString,
                  rawPreview: failure.rawPreview,
                  fallbackUsed: false,
                  error: failure.error,
                });
                continue;
              }
            } catch (error) {
              const failure = classifyOutlineFailure({
                rawText: fullText,
                error,
                requestAborted:
                  req.signal.aborted ||
                  (error instanceof Error && error.name === 'AbortError'),
              });
              lastError = failure.error;
              lastFailureKind = failure.failureKind;
              lastRawPreview = failure.rawPreview;

              if (attempt < maxAttempts) {
                log.warn(
                  `Outline stream retry (${attempt}/${maxAttempts}) after ${failure.failureKind}`,
                  error,
                );
                emitSse({
                  type: 'retry',
                  attempt,
                  maxAttempts,
                  failureKind: failure.failureKind,
                  model: modelString,
                  rawPreview: failure.rawPreview,
                  fallbackUsed: false,
                  error: failure.error,
                });
                continue;
              }
            }
          }

          if (parsedOutlines.length === 0 && lastFailureKind !== 'client_abort') {
            try {
              const fallbackResult = await callLLM(
                {
                  model: languageModel,
                  system: prompts.system,
                  ...(visionImages?.length
                    ? {
                        messages: [
                          {
                            role: 'user' as const,
                            content: buildVisionUserContent(prompts.user, visionImages),
                          },
                        ],
                      }
                    : { prompt: prompts.user }),
                  maxOutputTokens: modelInfo?.outputWindow,
                },
                'scene-outlines-fallback',
              );

              const fallbackParsed = parseOutlineArrayFromText(fallbackResult.text);
              if (fallbackParsed && fallbackParsed.length > 0) {
                fallbackUsed = true;
                parsedOutlines = fallbackParsed.map((outline, index) => ({
                  ...outline,
                  id: outline.id || nanoid(),
                  order: index + 1,
                }));
              } else {
                const failure = classifyOutlineFailure({
                  rawText: fallbackResult.text,
                });
                lastError = failure.error;
                lastFailureKind = failure.failureKind;
                lastRawPreview = failure.rawPreview;
              }
            } catch (fallbackError) {
              const failure = classifyOutlineFailure({
                error: fallbackError,
                requestAborted:
                  req.signal.aborted ||
                  (fallbackError instanceof Error && fallbackError.name === 'AbortError'),
              });
              lastError = failure.error;
              lastFailureKind = failure.failureKind;
              lastRawPreview = failure.rawPreview;
            }
          }

          if (parsedOutlines.length > 0) {
            const finalOutlines = finalizeOutlines(
              parsedOutlines,
              requirements,
              resolvedToolPolicy.evidenceDiscipline,
              paperContext,
            );
            emitSse({
              type: 'done',
              outlines: finalOutlines,
              diagnostics: buildOutlineSseDiagnostics({
                finalEventType: 'done',
                attemptCount,
                retryCount: Math.max(attemptCount - 1, 0),
                outlineCount: finalOutlines.length,
                failureKind: fallbackUsed ? lastFailureKind : undefined,
                model: modelString,
                rawPreview: fallbackUsed ? lastRawPreview : '',
                fallbackUsed,
              }),
            });
          } else {
            log.error(
              `Outline generation failed after ${maxAttempts} attempts: ${lastError}`,
            );
            emitSse({
              type: 'error',
              attempt: maxAttempts,
              maxAttempts,
              failureKind: lastFailureKind,
              model: modelString,
              rawPreview: lastRawPreview,
              fallbackUsed,
              error: lastError || 'Failed to generate outlines',
            });
          }
        } catch (error) {
          const failure = classifyOutlineFailure({
            error,
            requestAborted:
              req.signal.aborted || (error instanceof Error && error.name === 'AbortError'),
          });
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({
                type: 'error',
                attempt: 1,
                maxAttempts: 1,
                failureKind: failure.failureKind,
                model: modelString,
                rawPreview: failure.rawPreview,
                fallbackUsed: false,
                error: failure.error,
              } satisfies OutlineErrorEventPayload)}\n\n`,
            ),
          );
        } finally {
          stopHeartbeat();
          controller.close();
        }
      },
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      },
    });
  } catch (error) {
    log.error('Streaming error:', error);
    return apiError('INTERNAL_ERROR', 500, error instanceof Error ? error.message : String(error));
  }
}
