/**
 * E.26: PaintPilot adapter for the generic Goal Completion Evidence Gate.
 * Keep the EXISTING Goal/Loop decision, without a second scheduler or
 * exposing tool payloads to the helper.
 *
 * Only an exact, successful, non-truncated MCP result in the source turn can
 * establish that Photoshop Guard still owed painting. Never infer it from the
 * assistant's prose, a PSD save, a tool-call count or a tool argument.
 */
import type { SessionEvent } from '../shared/session.js';
import { goalCompletionEvidence, type GoalCompletionEvidenceAdapter } from './goal-completion-evidence.js';

type ToolEvent = Extract<SessionEvent, { kind: 'tool_call' }>;
export type PaintingGuardContinuity = 'unresolved' | 'blocked' | null;
/**
 * First-party, exact tool allowlist. PaintPilot owns these fields; COS's
 * generic gate owns request provenance, bounded decoding, and STOP policy.
 */
export const paintPilotCompletionAdapter: GoalCompletionEvidenceAdapter = {
  tools: [
    'photoshop_guard_cycle_auto', 'photoshop_guard_resume', 'photoshop_guard_status',
    'mcp__Chat_On_Steroids_Plugins__photoshop_guard_cycle_auto',
    'mcp__Chat_On_Steroids_Plugins__photoshop_guard_resume',
    'mcp__Chat_On_Steroids_Plugins__photoshop_guard_status'
  ],
  interpret(receipt, outcome) {
    if (receipt.next_state === 'uncertain' ||
        (typeof receipt.next_required_action === 'string' &&
          /^reconcile uncertain operation\b/i.test(receipt.next_required_action)) ||
        (Array.isArray(receipt.identity_recovery_blockers) && receipt.identity_recovery_blockers.length > 0)) return 'blocked';
    if (receipt.next_state === 'terminal_not_executed' &&
        (receipt.preflight_rejection || receipt.execution_failure)) return 'blocked';
    if (outcome === 'ok' && receipt.next_state === 'continue_required') return 'work_remaining';
    return null;
  }
};

/** The newest exact Guard evidence controls uncertainty; ordinary saves never certify finish. */
export function paintingGuardContinuity(
  events: readonly ToolEvent[], conversationId: string, turnId: string
): PaintingGuardContinuity {
  const state = goalCompletionEvidence(events, conversationId, turnId, [paintPilotCompletionAdapter]);
  return state === 'work_remaining' ? 'unresolved' : state;
}

/** Host-authored, bounded, data-only context; never copied from the tool result. */
export function paintingGuardDecisionConstraint(state: PaintingGuardContinuity): string | null {
  if (state === 'unresolved') return 'Verified local PaintPilot Guard evidence from the exact source turn: artwork work remains required (continue_required). A completed tool, retained pixels, checkpoint or final assistant prose is not whole-artwork completion. Produce one concrete next correction within the existing objective. If there is no safe actionable correction, report the blocker rather than repeat a failed pass. Do not call tools in this decision helper.';
  if (state === 'blocked') return 'Verified local PaintPilot Guard evidence from the exact source turn: execution is blocked or uncertain. Do not request another painting mutation or replay. Continue only with safe reconciliation or a concrete actionable blocker, preserving user Stop and current ownership.';
  return null;
}

/** A helper's unsupported stop cannot override exact unresolved Guard evidence. */
export function paintingGuardStopIsUnsupported(state: PaintingGuardContinuity, action: string): boolean {
  return state !== null && action === 'stop';
}
