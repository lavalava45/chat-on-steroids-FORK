import { beforeEach, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  localMode: 'inherit' as 'read-plus-plugins' | 'inherit',
  sessionRead: 'ok' as 'ok' | 'missing' | 'error',
  mirrorRead: vi.fn(() => { throw new Error('Retired mirror must not be read'); })
}));

vi.mock('../src/main/projects.js', async original => ({
  ...await original<typeof import('../src/main/projects.js')>(),
  hasRestrictedProjectPermissions: async () => fixture.localMode === 'read-plus-plugins',
  projectPermissionMode: async () => fixture.localMode
}));

vi.mock('../src/main/session/recorder.js', async original => {
  const real = await original<typeof import('../src/main/session/recorder.js')>();
  const { requestCorrelation } = await import('../src/main/session/correlation.js');
  return {
    ...real,
    freshCallOrigin: (_tool: string, _at: number, requestId: string | null) =>
      requestId ? requestCorrelation(requestId)?.conversationId ?? null : null,
    awaitFreshCallOrigin: async (_tool: string, _at: number, _timeout: number, options: { requestId: string }) =>
      requestCorrelation(options.requestId)?.conversationId ?? null,
    recordToolCall: async () => null
  };
});

vi.mock('../src/main/session/store.js', async original => ({
  ...await original<typeof import('../src/main/session/store.js')>(),
  getSession: async (id: string) => {
    if (fixture.sessionRead === 'error') throw new Error('session storage unavailable');
    return fixture.sessionRead === 'ok' && id === 'session-a'
      ? { id: 'session-a', conversationId: 'chat-a', projectId: 'project-a', chatgptProjectId: 'g-p-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', title: 'Restricted' }
      : null;
  },
  findSessionByConversation: async (conversationId: string) => conversationId === 'chat-a'
    ? { id: 'session-a', conversationId: 'chat-a', projectId: 'project-a', chatgptProjectId: 'g-p-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', title: 'Restricted' }
    : null,
  conversationAttachment: async () => 'current',
  requestTurnOwnershipCutoff: async () => null
}));

vi.mock('../src/main/session/input.js', () => ({
  offerToolInput: async () => ({ messages: [], reminder: '' }),
  acknowledgeToolInput: async () => {},
  TOOL_INPUT_HEADER: ''
}));

vi.mock('../src/main/durable.js', async original => {
  const real = await original<typeof import('../src/main/durable.js')>();
  return { ...real, writeDurableSnapshotSoon: () => {},
    readDurable: async (name: string, options?: { strict?: boolean }) =>
      name === 'chatgpt-projects' ? fixture.mirrorRead() : real.readDurable(name, options) };
});

import { dispatch, ok, resetToolClock } from '../src/main/mcp/kernel.js';
import { observeRequestCorrelation, resetCorrelationRegistryForTests } from '../src/main/session/correlation.js';

function prove(requestId = 'request-a'): void {
  observeRequestCorrelation({
    requestId,
    conversationId: 'chat-a',
    sessionId: 'session-a',
    messageId: 'message-a',
    tool: '',
    observedAt: Date.now()
  });
}

beforeEach(() => {
  fixture.localMode = 'read-plus-plugins';
  fixture.sessionRead = 'ok';
  fixture.mirrorRead.mockClear();
  resetToolClock();
  resetCorrelationRegistryForTests();
  prove();
});

it.each(['apply_patch', 'exec_command', 'write_stdin', 'exec'])(
  'blocks restricted-project Core mutation %s before its handler runs',
  async name => {
    const run = vi.fn(async () => ok('ran'));
    const result = await dispatch(name, {}, null, 'request-a', 'core', run);
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).toContain('PROJECT_PERMISSION_DENIED');
    expect(run).not.toHaveBeenCalled();
  }
);

it('still allows Core reads and the Plugins surface for the restricted project', async () => {
  const read = vi.fn(async () => ok('read'));
  const plugin = vi.fn(async () => ok('plugin'));
  expect((await dispatch('read', {}, null, 'request-a', 'core', read)).isError).not.toBe(true);
  expect(read).toHaveBeenCalledOnce();

  prove('request-b');
  expect((await dispatch('photoshop_guard_cycle_auto', {}, null, 'request-b', 'plugins', plugin)).isError).not.toBe(true);
  expect(plugin).toHaveBeenCalledOnce();
});

it('allows the read-only Stop authority check without granting mutation rights', async () => {
  const status = vi.fn(async () => ok('status'));
  expect((await dispatch('session_stop_status', {}, null, 'request-a', 'core', status)).isError).not.toBe(true);
  expect(status).toHaveBeenCalledOnce();
  const mutate = vi.fn(async () => ok('mutated'));
  expect((await dispatch('apply_patch', {}, null, 'request-a', 'core', mutate)).isError).toBe(true);
  expect(mutate).not.toHaveBeenCalled();
});

it('allows inherited local operations despite old mirror metadata and never reads its catalog', async () => {
  fixture.localMode = 'inherit';
  const run = vi.fn(async () => ok('ran'));
  const result = await dispatch('exec_command', {}, null, 'request-a', 'core', run);
  expect(result.isError).not.toBe(true);
  expect(run).toHaveBeenCalledOnce();
  expect(fixture.mirrorRead).not.toHaveBeenCalled();
});

it.each(['missing', 'error'] as const)('fails closed on %s session metadata despite a proven request id', async state => {
  fixture.sessionRead = state;
  const run = vi.fn(async () => ok('ran'));
  const result = await dispatch('exec_command', {}, null, 'request-a', 'core', run);
  expect(result.isError).toBe(true);
  expect(JSON.stringify(result)).toContain('PROJECT_IDENTITY_REQUIRED');
  expect(run).not.toHaveBeenCalled();
});

it.each(['missing', 'error'] as const)('preserves upstream admission on %s session metadata when no local project is restricted', async state => {
  fixture.localMode = 'inherit';
  fixture.sessionRead = state;
  const run = vi.fn(async () => ok('ran'));
  const result = await dispatch('exec_command', {}, null, 'request-a', 'core', run);
  expect(result.isError).not.toBe(true);
  expect(run).toHaveBeenCalledOnce();
});
