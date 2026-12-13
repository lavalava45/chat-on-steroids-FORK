import { describe, expect, it } from 'vitest';
import type { SessionEvent, ToolOutcome } from '../src/shared/session.js';
import { nativeGoalCompletionEvidence, goalCompletionConstraint, goalCompletionContradictsStop } from '../src/main/goal-completion-evidence.js';

type ToolEvent = Extract<SessionEvent, { kind: 'tool_call' }>;
const CHAT = 'actual-chat';
const TURN = 'actual-turn';

function receipt(command: string | null, outcome: ToolOutcome, options: {
  seq?: number; tool?: string; chat?: string | null; turn?: string; requestId?: string | null;
  source?: string; attribution?: string; attributionMethod?: string;
  argsTruncated?: boolean; resultTruncated?: boolean;
  cmds?: string[]; process?: ToolEvent['call']['process']; workdir?: string | null; patch?: string; resultText?: string;
} = {}): ToolEvent {
  const args = JSON.stringify(command === null ? { patch: options.patch ?? '*** Begin Patch\n*** Add File: /repo/a.txt\n+x\n*** End Patch' } : options.cmds ? { cmds: options.cmds } : { cmd: command, workdir: options.workdir === undefined ? '/repo' : options.workdir });
  return {
    kind: 'tool_call', seq: options.seq ?? 1, time: options.seq ?? 1,
    source: options.source ?? 'mcp', turnId: options.turn ?? TURN,
    call: {
      callId: String(options.seq ?? 1), tool: options.tool ?? 'exec_command',
      conversationId: options.chat === undefined ? CHAT : options.chat,
      requestId: options.requestId === undefined ? 'exact-request' : options.requestId,
      attribution: options.attribution ?? 'request_id',
      attributionMethod: options.attributionMethod ?? 'request_id',
      args: { text: args, truncated: options.argsTruncated ?? false, chars: args.length },
      result: { text: options.resultText ?? 'test output is not trusted evidence', truncated: options.resultTruncated ?? false, chars: (options.resultText ?? 'test output is not trusted evidence').length },
      outcome, durationMs: 12,
      summary: { title: 'Native command', tone: 'neutral' },
      ...(options.process ? { process: options.process } : {})
    }
  } as ToolEvent;
}

describe('Core-native Goal completion check', () => {
  it('makes an exact failed native test run contradict automatic STOP, not CONTINUE', () => {
    const state = nativeGoalCompletionEvidence([receipt('npm test -- --runInBand', 'process_exit_nonzero')], CHAT, TURN);
    expect(state).toBe('work_remaining');
    expect(goalCompletionConstraint(state)).toContain('one specific, safe next step');
    expect(goalCompletionContradictsStop(state, 'stop')).toBe(true);
    expect(goalCompletionContradictsStop(state, 'continue')).toBe(false);
  });

  it('does not interpret an ordinary failure, a search miss, or a successful test as unfinished work', () => {
    expect(nativeGoalCompletionEvidence([receipt('rg needle file', 'process_exit_nonzero')], CHAT, TURN)).toBeNull();
    expect(nativeGoalCompletionEvidence([receipt('npm test', 'ok')], CHAT, TURN)).toBeNull();
    expect(nativeGoalCompletionEvidence([receipt('npm run verify:privacy', 'ok')], CHAT, TURN)).toBeNull();
  });

  it('a later successful rerun of the exact test command clears its earlier failure; unrelated success does not', () => {
    const first = receipt('npx vitest run test/a.test.ts', 'process_exit_nonzero', { seq: 1 });
    const unrelated = receipt('npx vitest run test/b.test.ts', 'ok', { seq: 2 });
    const fixed = receipt('npx vitest run test/a.test.ts', 'ok', { seq: 3 });
    expect(nativeGoalCompletionEvidence([unrelated, first], CHAT, TURN)).toBe('work_remaining');
    expect(nativeGoalCompletionEvidence([fixed, first, unrelated], CHAT, TURN)).toBeNull();
    expect(nativeGoalCompletionEvidence([first, receipt('npx vitest run test/a.test.ts', 'ok', { seq: 4, workdir: '/other' })], CHAT, TURN)).toBe('work_remaining');
    expect(nativeGoalCompletionEvidence([receipt('npm test', 'process_exit_nonzero', { workdir: null }), receipt('npm test', 'ok', { seq: 2, workdir: null })], CHAT, TURN)).toBe('work_remaining');
  });

  it('does not mistake a launched process for a test result; uses only its exact completed exit', () => {
    const pending = receipt('npm run test', 'ok', { process: { sessionId: 'p-1' } });
    const failed = receipt('npm run test', 'ok', { process: { sessionId: 'p-1', completedAt: 123, exitCode: 3 } });
    const passed = receipt('npm run test', 'ok', { process: { sessionId: 'p-1', completedAt: 123, exitCode: 0 } });
    const unknown = receipt('npm run test', 'ok', { process: { sessionId: 'p-1', completedAt: 123, exitCode: null } });
    expect(nativeGoalCompletionEvidence([pending], CHAT, TURN)).toBeNull();
    expect(nativeGoalCompletionEvidence([failed], CHAT, TURN)).toBe('work_remaining');
    expect(nativeGoalCompletionEvidence([passed], CHAT, TURN)).toBeNull();
    expect(nativeGoalCompletionEvidence([unknown], CHAT, TURN)).toBeNull();
    expect(nativeGoalCompletionEvidence([receipt('npm run test', 'tool_rejected', {
      process: { sessionId: 'p-1', completedAt: 123, exitCode: 0 }
    })], CHAT, TURN)).toBeNull();
    // A later *pending* retry must not impersonate success for the earlier failed run.
    expect(nativeGoalCompletionEvidence([failed, receipt('npm run test', 'ok', { seq: 2, process: { sessionId: 'p-2' } })], CHAT, TURN)).toBe('work_remaining');
  });

  it('requires exact first-party request + conversation + source-turn provenance', () => {
    for (const options of [
      { chat: 'other' }, { chat: null }, { turn: 'old' }, { requestId: null },
      { requestId: '' }, { source: 'extension' }, { attribution: 'generation' },
      { attributionMethod: 'unattributed' }, { tool: 'mcp__Other__exec_command' }
    ]) {
      expect(nativeGoalCompletionEvidence([receipt('npm test', 'process_exit_nonzero', options)], CHAT, TURN)).toBeNull();
    }
    expect(nativeGoalCompletionEvidence([receipt('npm test', 'process_exit_nonzero')], CHAT, 'different-turn')).toBeNull();
  });

  it('rejects ambiguous arguments, multi-command batches, shell chains, and truncated metadata', () => {
    const cmd = 'npm test';
    for (const entry of [
      receipt(cmd, 'process_exit_nonzero', { argsTruncated: true }),
      receipt(cmd, 'process_exit_nonzero', { cmds: ['npm test', 'echo ok'] }),
      receipt('npm test && echo ok', 'process_exit_nonzero'),
      receipt('npm test; echo ok', 'process_exit_nonzero'),
      receipt('npm test | tee result.log', 'process_exit_nonzero'),
      receipt('node custom-test-script.js', 'process_exit_nonzero')
    ]) expect(nativeGoalCompletionEvidence([entry], CHAT, TURN)).toBeNull();
  });

  it('recognizes only native patch errors and lets a later successful patch clear that blocker', () => {
    const bad = receipt(null, 'tool_rejected', { tool: 'apply_patch', seq: 1 });
    const good = receipt(null, 'ok', { tool: 'apply_patch', seq: 2 });
    expect(nativeGoalCompletionEvidence([bad], CHAT, TURN)).toBe('blocked');
    expect(nativeGoalCompletionEvidence([good, bad], CHAT, TURN)).toBeNull();
    expect(nativeGoalCompletionEvidence([bad, receipt(null, 'ok', { tool: 'apply_patch', seq: 3, patch: '*** Begin Patch\n*** Add File: /repo/b.txt\n+y\n*** End Patch' })], CHAT, TURN)).toBe('blocked');
    expect(nativeGoalCompletionEvidence([receipt(null, 'tool_rejected', { tool: 'mcp__Plugins__apply_patch' })], CHAT, TURN)).toBeNull();
  });

  it('clears a rejected patch verification when corrected context applies the same intended change', () => {
    const patch = (context: string, replacement = 'new') => `*** Begin Patch\n*** Update File: /repo/a.txt\n@@\n ${context}\n-old\n+${replacement}\n*** End Patch`;
    const failed = receipt(null, 'tool_rejected', { tool: 'apply_patch', patch: patch('stale context'), resultText: 'apply_patch verification failed: expected lines not found', seq: 1 });
    const fixed = receipt(null, 'ok', { tool: 'apply_patch', patch: patch('actual context'), seq: 2 });
    expect(nativeGoalCompletionEvidence([failed, fixed], CHAT, TURN)).toBeNull();
    expect(nativeGoalCompletionEvidence([failed, receipt(null, 'ok', { tool: 'apply_patch', patch: patch('actual context', 'unrelated'), seq: 2 })], CHAT, TURN)).toBe('blocked');
    expect(nativeGoalCompletionEvidence([receipt(null, 'tool_execution_error', { tool: 'apply_patch', patch: patch('stale context'), seq: 1 }), fixed], CHAT, TURN)).toBe('blocked');
    expect(nativeGoalCompletionEvidence([receipt(null, 'tool_rejected', { tool: 'apply_patch', patch: patch('stale context'), resultTruncated: true, resultText: 'apply_patch verification failed: incomplete', seq: 1 }), fixed], CHAT, TURN)).toBe('blocked');
  });

  it('never promotes a failed test into proof of completion and never exposes its output to the helper', () => {
    const fake = receipt('cargo test', 'process_exit_nonzero', { resultTruncated: true });
    const state = nativeGoalCompletionEvidence([fake], CHAT, TURN);
    expect(state).toBe('work_remaining');
    expect(goalCompletionConstraint(state)).not.toContain('test output is not trusted evidence');
  });
});
