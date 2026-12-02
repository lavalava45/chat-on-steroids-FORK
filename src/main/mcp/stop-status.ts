/**
 * Fail-closed decision for the exact caller and recorded turn.
 *
 * Keep every input explicit so the reason for a denial can be tested without a
 * live browser or a mutable global. Neither a stale recorder turn nor the fact
 * that an MCP handler is running can *alone* authorize an external mutation.
 */
type SavedTurn = {
  conversationId?: string | null;
  activeTurnId?: string | null;
  endedAt?: number | null;
  browserRecoveryDismissedAt?: number;
  hostStopRequestedTurn?: { conversationId: string; turnId: string } | null;
};

type Controls = {
  conversationId: string;
  activeTurnId: string | null;
  heldTurnId?: string | null;
  blocked: '' | 'blocked' | 'worker';
  pageless?: boolean;
};

export type StopStatusDecision =
  | { state: 'unknown'; reason: string; detail?: string; safeToMutate: false }
  | { state: 'running' | 'blocked' | 'stop_requested'; turnId: string; safeToMutate: boolean };

const unknown = (reason: string, detail?: string): StopStatusDecision => ({
  state: 'unknown', reason, ...(detail ? { detail } : {}), safeToMutate: false
});

/** Poll only while the recorder is catching up with the first tool call. */
export async function waitForStopStatusTurn(readProof: () => string | null): Promise<string | null> {
  const deadline = performance.now() + 5_000;
  for (;;) {
    const turn = readProof();
    if (turn) return turn;
    const remaining = deadline - performance.now();
    if (remaining <= 0) return null;
    await new Promise(resolve => setTimeout(resolve, Math.min(100, remaining)));
  }
}

export function decideExactStopStatus(input: {
  conversationId: string;
  before: SavedTurn | null;
  after: SavedTurn | null;
  controls: Controls | null;
  hostStopRequested: boolean;
}): StopStatusDecision {
  const { conversationId, before, after, controls, hostStopRequested } = input;
  if (!before) return unknown('exact_active_turn_unproven', 'session_missing');
  if (before.conversationId !== conversationId) return unknown('exact_active_turn_unproven', 'conversation_mismatch_before');
  if (!before.activeTurnId) return unknown('exact_active_turn_unproven', 'turn_not_recorded');
  if (!after) return unknown('turn_changed_or_not_live', 'session_missing_after');
  if (after.conversationId !== conversationId) return unknown('turn_changed_or_not_live', 'conversation_changed');
  if (after.activeTurnId !== before.activeTurnId) return unknown('turn_changed_or_not_live', 'turn_changed');
  // A close or a replacement can land while the controller reads queues and goals.
  // Do not approve against a stale controls snapshot in that case.
  if (after.browserRecoveryDismissedAt !== undefined) return unknown('turn_changed_or_not_live', 'page_departure_pending_return');
  if (after.endedAt !== null && after.endedAt !== undefined) return unknown('turn_changed_or_not_live', 'session_ended');
  if (!controls) return unknown('host_state_unavailable', 'controls_missing');
  if (controls.conversationId !== conversationId) return unknown('turn_changed_or_not_live', 'controls_conversation_changed');
  const turnId = before.activeTurnId;
  if (controls.blocked) return { state: 'blocked', turnId, safeToMutate: false };
  // Use the *second*, latest durable snapshot. A Stop registered during the
  // awaited controls read must not be overlooked by reading only `before`.
  const stopped = after.hostStopRequestedTurn?.conversationId === conversationId &&
    after.hostStopRequestedTurn.turnId === turnId;
  if (stopped || hostStopRequested) return { state: 'stop_requested', turnId, safeToMutate: false };
  if (controls.activeTurnId !== turnId) {
    const detail = controls.heldTurnId === turnId ? 'page_holds_turn_without_live_work' :
      controls.pageless ? 'browser_page_unavailable' :
      controls.activeTurnId ? 'controls_turn_changed' : 'live_activity_not_confirmed';
    return unknown('turn_changed_or_not_live', detail);
  }
  return { state: 'running', turnId, safeToMutate: true };
}
