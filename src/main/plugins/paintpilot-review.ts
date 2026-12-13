import { createHash } from 'node:crypto';
import { currentCall, publishedReviewImageHashes } from '../mcp/call-context.js';
import { liveRequestTurn } from '../session/recorder.js';

/** Optional review evidence, independent of the excluded Host Stop protocol.
 * Never use model-authored arguments to identify a review generation. */
export function paintPilotReviewMetadata(
  name: string, conversationId?: string | null, requestId?: string | null,
): Record<string, unknown> | undefined {
  if (!name.startsWith('photoshop_guard_') || !conversationId) return;
  const metadata: Record<string, unknown> = { 'paintpilot/review-context': conversationId };
  const call = currentCall();
  const caller = call?.caller;
  if (!requestId || caller?.conversationId !== conversationId || caller.requestId !== requestId || !caller.sessionId) return metadata;
  const turnId = liveRequestTurn(caller.sessionId, conversationId, requestId);
  if (!turnId) return metadata;
  const generation = createHash('sha256').update(JSON.stringify([caller.sessionId, conversationId, turnId])).digest('hex');
  metadata['paintpilot/review-generation'] = generation;
  const published = publishedReviewImageHashes(conversationId, generation);
  if (published.length) metadata['paintpilot/host-published-image-sha256'] = published;
  if (call) call.paintpilotReviewGeneration = generation;
  return metadata;
}
