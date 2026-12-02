import { describe, expect, it, vi } from 'vitest';
import { decideExactStopStatus, waitForStopStatusTurn } from '../src/main/mcp/stop-status.js';

const chat = 'conversation-a';
const turn = 'turn-one';
const current = () => ({ conversationId: chat, activeTurnId: turn, endedAt: null });
const controls = () => ({ conversationId: chat, activeTurnId: turn, blocked: '' as const });
const decide = (overrides: Partial<Parameters<typeof decideExactStopStatus>[0]> = {}) =>
  decideExactStopStatus({ conversationId: chat, before: current(), after: current(),
    controls: controls(), hostStopRequested: false, ...overrides });

describe('exact host Stop safety', () => {
  it.each([true, false])('bounds the first-call wait with late proof = %s', async arrives => {
    vi.useFakeTimers();
    try {
      let proof: string | null = null;
      const result = waitForStopStatusTurn(() => proof);
      await vi.advanceTimersByTimeAsync(2000);
      if (arrives) proof = turn;
      await vi.advanceTimersByTimeAsync(3000);
      expect(await result).toBe(arrives ? turn : null);
    } finally { vi.useRealTimers(); }
  });
  it('permits only one unchanged proven active turn', () => {
    expect(decide()).toEqual({ state: 'running', turnId: turn, safeToMutate: true });
  });
  it.each([
    ['missing session', { before: null }, 'session_missing'],
    ['foreign chat', { before: { ...current(), conversationId: 'another' } }, 'conversation_mismatch_before'],
    ['no recorded turn', { before: { ...current(), activeTurnId: null } }, 'turn_not_recorded'],
    ['lost later read', { after: null }, 'session_missing_after'],
    ['late conversation rotation', { after: { ...current(), conversationId: 'new' } }, 'conversation_changed'],
    ['late turn rotation', { after: { ...current(), activeTurnId: 'turn-two' } }, 'turn_changed'],
    ['page deliberately gone', { after: { ...current(), browserRecoveryDismissedAt: 100 } }, 'page_departure_pending_return'],
    ['session ended', { after: { ...current(), endedAt: 100 } }, 'session_ended'],
    ['lost controls identity', { controls: { ...controls(), conversationId: 'other' } }, 'controls_conversation_changed'],
    ['page is merely holding its turn', { controls: { ...controls(), activeTurnId: null, heldTurnId: turn } }, 'page_holds_turn_without_live_work'],
    ['extension unavailable', { controls: { ...controls(), activeTurnId: null, pageless: true } }, 'browser_page_unavailable'],
    ['live evidence expired', { controls: { ...controls(), activeTurnId: null } }, 'live_activity_not_confirmed'],
    ['wrong controls turn', { controls: { ...controls(), activeTurnId: 'turn-other' } }, 'controls_turn_changed']
  ] as const)('denies %s with an actionable reason', (_label, change, detail) => {
    const result = decide(change);
    expect(result).toMatchObject({ state: 'unknown', safeToMutate: false, detail });
  });

  it('recognizes a Stop written during the asynchronous controls read', () => {
    expect(decide({ after: { ...current(), hostStopRequestedTurn: { conversationId: chat, turnId: turn } } }))
      .toEqual({ state: 'stop_requested', turnId: turn, safeToMutate: false });
  });
  it('refuses a Stop receipt even if the browser reports an active turn', () => {
    expect(decide({ hostStopRequested: true })).toEqual({ state: 'stop_requested', turnId: turn, safeToMutate: false });
  });
  it('refuses the user Block even if the turn is still open', () => {
    expect(decide({ controls: { ...controls(), blocked: 'blocked' } }))
      .toEqual({ state: 'blocked', turnId: turn, safeToMutate: false });
  });
  it('refuses a stale stop-free controls snapshot after the page departs', () => {
    expect(decide({ after: { ...current(), browserRecoveryDismissedAt: 100 }, controls: controls() }))
      .toMatchObject({ state: 'unknown', detail: 'page_departure_pending_return', safeToMutate: false });
  });
});
