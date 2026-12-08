import { afterEach, expect, it, vi } from 'vitest';
import { createSession, initSessionStore, rebindSession, flushSessions } from '../src/main/session/store.js';
import { initDurableStore, flushDurable } from '../src/main/durable.js';
import * as durable from '../src/main/durable.js';
import { clearOwedContinue, noteOwedContinue, setOwedQuietForTests, resetOwedContinuesForTests } from '../src/main/owed-continue.js';
import { claimBrowserInput, fileRotationContinueAfterStop, listInputs, pendingBrowserInputs, resetInputForTests } from '../src/main/session/input.js';
import { makeTempDir, removeTempDir } from './helpers.js';

afterEach(() => { resetOwedContinuesForTests(); resetInputForTests(); });

async function fixture() {
  const dir = await makeTempDir('cos-continue-rebind-');
  initSessionStore(dir);
  initDurableStore(dir);
  resetInputForTests();
  const session = await createSession({ conversationId: 'chat-A' });
  return { session, async close() { resetOwedContinuesForTests(); await flushSessions(); await flushDurable(); await removeTempDir(dir); } };
}

it('files a valid after-Stop Continue in its original chat', async () => {
  const { session, close } = await fixture();
  try {
    const row = await fileRotationContinueAfterStop(session.id, 'turn-A', 'chat-A');
    expect(row).toMatchObject({ state: 'queued', conversationId: 'chat-A', queuedTurn: { conversationId: 'chat-A', turnId: 'turn-A' } });
    resetInputForTests();
    expect((await listInputs()).find(entry => entry.id === row!.id)).toMatchObject({
      state: 'queued', conversationId: 'chat-A', queuedTurn: { conversationId: 'chat-A', turnId: 'turn-A' }
    });
  } finally { await close(); }
});

it('retires an already filed after-Stop Continue on rebind, including after restart', async () => {
  const { session, close } = await fixture();
  try {
    const row = await fileRotationContinueAfterStop(session.id, 'turn-A', 'chat-A');
    expect(row).not.toBeNull();
    expect(await rebindSession(session.id, 'chat-A', 'chat-B')).toBe(true);
    resetInputForTests();
    expect((await pendingBrowserInputs()).some(entry => entry.id === row!.id)).toBe(false);
    expect(await claimBrowserInput(row!.id, 'page-B', 'chat-B', true)).toBeNull();
    expect((await listInputs()).find(entry => entry.id === row!.id)).toMatchObject({
      state: 'cancelled', conversationId: 'chat-A'
    });
    resetInputForTests();
    expect((await listInputs()).find(entry => entry.id === row!.id)?.state).toBe('cancelled');
  } finally { await close(); }
});

it('does not enqueue an owed Continue in B when Compact & Resume rebinds A to B after the retry check', async () => {
  const { session, close } = await fixture();
  let release!: () => void, entered!: () => void, done!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const inFile = new Promise<void>(resolve => { entered = resolve; });
  const filed = new Promise<void>(resolve => { done = resolve; });
  try {
    setOwedQuietForTests(5);
    noteOwedContinue('chat-A', session.id, 'turn-A', {
      now: Date.now, state: async () => 'open',
      file: async (id, turn, conversation, stillOwed) => {
        entered(); await hold;
        try { return await fileRotationContinueAfterStop(id, turn, conversation, stillOwed); }
        finally { done(); }
      }
    });
    await inFile;
    expect(await rebindSession(session.id, 'chat-A', 'chat-B')).toBe(true);
    release(); await filed;
    expect((await listInputs()).filter(row => row.sessionId === session.id)).toEqual([]);
  } finally { release(); await close(); }
});

it('manual Stop cancels an owed Continue while its retry awaits filing', async () => {
  const { session, close } = await fixture();
  let release!: () => void, entered!: () => void, done!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const inFile = new Promise<void>(resolve => { entered = resolve; });
  const filed = new Promise<void>(resolve => { done = resolve; });
  try {
    setOwedQuietForTests(5);
    noteOwedContinue('chat-A', session.id, 'turn-A', {
      now: Date.now, state: async () => 'open',
      file: async (id, turn, conversation, stillOwed) => {
        entered(); await hold;
        try { return await fileRotationContinueAfterStop(id, turn, conversation, stillOwed); }
        finally { done(); }
      }
    });
    await inFile;
    clearOwedContinue('chat-A');
    release(); await filed;
    expect((await listInputs()).filter(row => row.sessionId === session.id)).toEqual([]);
  } finally { release(); await close(); }
});

it('withdraws an owed Continue revoked during its durable filing, before it can be claimed', async () => {
  const { session, close } = await fixture();
  let release!: () => void, entered!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const inWrite = new Promise<void>(resolve => { entered = resolve; });
  let current = true;
  const write = durable.writeDurableNow;
  const spy = vi.spyOn(durable, 'writeDurableNow').mockImplementationOnce(async (...args) => {
    expect(args[0]).toBe('session-input');
    entered(); await hold;
    return write(...args);
  });
  const filing = fileRotationContinueAfterStop(session.id, 'turn-A', 'chat-A', () => current);
  try {
    await inWrite;
    current = false;
    release();
    expect(await filing).toBeNull();
    expect((await listInputs()).filter(row => row.sessionId === session.id && row.state === 'queued')).toEqual([]);
    resetInputForTests();
    expect((await listInputs()).filter(row => row.sessionId === session.id && row.state === 'queued')).toEqual([]);
  } finally { release(); await filing; spy.mockRestore(); await close(); }
});
