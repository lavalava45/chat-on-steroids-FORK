import type { SessionEvent } from '../shared/session.js';
import { nativeGoalCompletionEvidence, goalCompletionEvidence, goalCompletionConstraint, goalCompletionContradictsStop, type GoalCompletionState, type GoalCompletionEvidenceAdapter } from './goal-completion-evidence.js';
import { paintPilotCompletionAdapter, paintingGuardDecisionConstraint, type PaintingGuardContinuity } from './painting-guard-continuation.js';

/**
 * First-party allowlist of completion evidence interpreters.
 * A plugin cannot self-register and thereby
 * veto the user's Goal. Applications may supply explicitly audited adapters.
 */
export const trustedGoalCompletionAdapters: readonly GoalCompletionEvidenceAdapter[] = [paintPilotCompletionAdapter];

type GoalEvidence = { painting: PaintingGuardContinuity; overall: GoalCompletionState };
export function evaluateGoalEvidence(events: readonly Extract<SessionEvent, { kind: 'tool_call' }>[], conversationId: string, turnId: string): GoalEvidence {
  const painting = goalCompletionEvidence(events, conversationId, turnId, [paintPilotCompletionAdapter]);
  const native = nativeGoalCompletionEvidence(events, conversationId, turnId);
  const other = goalCompletionEvidence(events, conversationId, turnId, trustedGoalCompletionAdapters.filter(adapter => adapter !== paintPilotCompletionAdapter));
  return { painting: painting === 'work_remaining' ? 'unresolved' : painting,
    overall: [native, painting, other].includes('blocked') ? 'blocked' : native ?? painting ?? other };
}

export function completionConstraint(evidence: GoalEvidence | null): string | null {
  // A blocked native operation must not be downgraded to another painting pass.
  if (evidence?.overall === 'blocked' && evidence.painting !== 'blocked') return goalCompletionConstraint('blocked');
  return paintingGuardDecisionConstraint(evidence?.painting ?? null) ?? goalCompletionConstraint(evidence?.overall ?? null);
}
export function completionContradictsStop(evidence: GoalEvidence | null, action: string): boolean {
  return goalCompletionContradictsStop(evidence?.overall ?? null, action);
}
export function completionFailure(evidence: GoalEvidence | null): string {
  return evidence?.painting && !(evidence.overall === 'blocked' && evidence.painting !== 'blocked')
    ? 'painting_guard_unresolved_no_action' : 'goal_completion_evidence_unresolved';
}
