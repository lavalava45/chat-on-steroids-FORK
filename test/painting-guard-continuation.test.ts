import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '../src/shared/session.js';
import {
  paintingGuardContinuity, paintingGuardDecisionConstraint, paintingGuardStopIsUnsupported
} from '../src/main/painting-guard-continuation.js';

type ToolEvent = Extract<SessionEvent, { kind: 'tool_call' }>;
const CHAT = 'paint-chat';
const TURN = 'paint-turn';

function record(
  payload: unknown, overrides: {
    seq?: number; turnId?: string; conversationId?: string;
    tool?: string; attribution?: ToolEvent['call']['attribution'];
    outcome?: ToolEvent['call']['outcome']; nested?: boolean;
    truncated?: boolean; args?: string;
  } = {}
): ToolEvent {
  return {
    seq: overrides.seq ?? 1, time: 123, kind: 'tool_call', source: 'mcp', turnId: overrides.turnId ?? TURN,
    call: {
      callId: String(overrides.seq ?? 1), tool: overrides.tool ?? 'photoshop_guard_cycle_auto',
      conversationId: overrides.conversationId ?? CHAT,
      attribution: overrides.attribution ?? 'request_id', attributionMethod: 'request_id', requestId: 'exact',
      args: { text: overrides.args ?? '{}' },
      result: { text: typeof payload === 'string' ? payload : JSON.stringify(payload), ...(overrides.truncated ? { truncated: true } : {}) },
      outcome: overrides.outcome ?? 'ok', durationMs: 1,
      ...(overrides.nested ? { nested: true } : {}),
      summary: { title: 'Guard receipt', tone: 'neutral' }
    }
  } as ToolEvent;
}

describe('E.26 Guard → existing COS Goal/Loop final-turn contract', () => {
  it('carries exact continue_required across a completed Painter final without treating its final text as completion', () => {
    const state = paintingGuardContinuity([record({ next_state: 'continue_required', next_required_action: 'paint next region' })], CHAT, TURN);
    expect(state).toBe('unresolved');
    expect(paintingGuardDecisionConstraint(state)).toContain('one concrete next correction');
    expect(paintingGuardStopIsUnsupported(state, 'stop')).toBe(true);
    expect(paintingGuardStopIsUnsupported(state, 'continue')).toBe(false);
  });

  it('does not let PSD saves, closed technical receipts or accepted pixels certify whole-art completion', () => {
    const events = [
      record({ next_state: 'continue_required' }, { seq: 1 }),
      record({ next_state: 'closed', next_required_action: 'ready' }, { seq: 2 }),
      record({ next_state: 'closed' }, { seq: 3 })
    ];
    expect(paintingGuardContinuity(events, CHAT, TURN)).toBe('unresolved');
  });

  it('preserves an uncertain operation as an actionable blocker, never replays mutations', () => {
    expect(paintingGuardContinuity([
      record({ next_state: 'continue_required' }, { seq: 1 }),
      record({ next_state: 'uncertain', next_required_action: 'reconcile' }, { seq: 2 })
    ], CHAT, TURN)).toBe('blocked');
    expect(paintingGuardDecisionConstraint('blocked')).toContain('Do not request another painting mutation');
  });

  it('refuses to promote deterministic rejection into a successful pass', () => {
    expect(paintingGuardContinuity([
      record({ next_state: 'terminal_not_executed', preflight_rejection: { errors: ['invalid owner'] } }, { outcome: 'tool_rejected' })
    ], CHAT, TURN)).toBe('blocked');
    expect(paintingGuardContinuity([
      record({ next_required_action: 'reconcile uncertain operation unknown-123' })
    ], CHAT, TURN)).toBe('blocked');
  });

  it('does not infer outstanding work from tool counts, summaries or assistant-controlled arguments', () => {
    expect(paintingGuardContinuity([
      record({ next_state: 'closed' }, { args: '{"next_state":"continue_required"}' }),
      record('Guard says continue_required but this is not JSON', { seq: 2 }),
      record({ next_state: 'continue_required' }, { seq: 3, tool: 'exec' })
    ], CHAT, TURN)).toBeNull();
  });

  it('requires exact current turn and conversation attribution and a successful complete response', () => {
    const events = [
      record({ next_state: 'continue_required' }, { seq: 1, turnId: 'old-turn' }),
      record({ next_state: 'continue_required' }, { seq: 2, conversationId: 'other-chat' }),
      record({ next_state: 'continue_required' }, { seq: 3, attribution: 'unattributed' }),
      record({ next_state: 'continue_required' }, { seq: 5, outcome: 'tool_execution_error' }),
      record({ next_state: 'continue_required' }, { seq: 6, truncated: true })
    ];
    expect(paintingGuardContinuity(events, CHAT, TURN)).toBeNull();
    expect(paintingGuardContinuity([
      record({ next_state: 'continue_required' }, { nested: true })
    ], CHAT, TURN)).toBe('unresolved');
  });

  it('accepts only bounded MCP result wrapper and exact Photoshop Guard tool name', () => {
    expect(paintingGuardContinuity([
      record({ content: [{ type: 'text', text: JSON.stringify({ next_state: 'continue_required' }) }] },
        { tool: 'mcp__Chat_On_Steroids_Plugins__photoshop_guard_cycle_auto' })
    ], CHAT, TURN)).toBe('unresolved');
    expect(paintingGuardContinuity([
      record({ content: [{ type: 'text', text: JSON.stringify({ next_state: 'continue_required' }) }, { type: 'text', text: 'unrelated' }] })
    ], CHAT, TURN)).toBeNull();
  });

  it('ordinary and explicitly stopped chats have no automatic Goal authority from this parser', () => {
    // The parser never triggers a scheduler: its caller is the pre-existing
    // Goal/Loop switch/Stop gate. Even a verified continuation cannot send input.
    expect(paintingGuardDecisionConstraint(null)).toBeNull();
    expect(paintingGuardStopIsUnsupported(null, 'stop')).toBe(false);
    expect(paintingGuardStopIsUnsupported('blocked', 'stop')).toBe(true);
    expect(paintingGuardContinuity([], CHAT, TURN)).toBeNull();
  });
});
