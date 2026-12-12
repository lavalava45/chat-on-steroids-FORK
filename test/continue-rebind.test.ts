import { afterEach, expect, it, vi } from 'vitest';
import { createSession, initSessionStore, rebindSession, flushSessions } from '../src/main/session/store.js';
import { initDurableStore, flushDurable } from '../src/main/durable.js';
import * as durable from '../src/main/durable.js';
import { clearOwedContinue, noteOwedContinue, setOwedQuietForTests, resetOwedContinuesForTests } from '../src/main/owed-continue.js';
import { authorizeBrowserInput, claimBrowserInput, fileRotationContinueAfterStop, listInputs, pendingBrowserInputs, resetInputForTests } from '../src/main/session/input.js';
import { makeTempDir, removeTempDir } from './helpers.js';

afterEach(() => { resetOwedContinuesForTests(); resetInputForTests(); });

async function fixture() {
  const dir = await makeTempDir('cos-continue-rebind-');
  initSessionStore(dir);
  initDurableStore(dir);
  resetInputForTests();
  const session = await createSession({ conversationId: 'chat-A' });
  return { dir, session, async close() { resetOwedContinuesForTests(); await flushSessions(); await flushDurable(); await removeTempDir(dir); } };
}

it('files a valid after-Stop Continue in its original chat without reviving unsent authority on restart', async () => {
  const { session, close } = await fixture();
  try {
    const row = await fileRotationContinueAfterStop(session.id, 'turn-A', 'chat-A');
    expect(row).toMatchObject({ state: 'queued', conversationId: 'chat-A', queuedTurn: { conversationId: 'chat-A', turnId: 'turn-A' } });
    expect((await listInputs()).find(entry => entry.id === row!.id)?.state).toBe('queued');
    resetInputForTests();
    expect((await listInputs()).find(entry => entry.id === row!.id)).toMatchObject({
      state: 'cancelled', conversationId: 'chat-A', queuedTurn: { conversationId: 'chat-A', turnId: 'turn-A' }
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

it('retires a revoked after-Stop row before any subsequent offer or claim', async () => {
  const { session, close } = await fixture();
  let owed = true;
  try {
    const row = await fileRotationContinueAfterStop(session.id, 'turn-A', 'chat-A', () => owed);
    expect(row?.state).toBe('queued');
    owed = false;
    expect((await listInputs()).find(entry => entry.id === row!.id)?.state).toBe('cancelled');
    expect((await pendingBrowserInputs()).some(entry => entry.id === row!.id)).toBe(false);
    expect(await claimBrowserInput(row!.id, 'page-A', 'chat-A', true)).toBeNull();
  } finally { await close(); }
});

it.each([false, true])('retires a row from the crash boundary after first durable filing (compensation failure=%s)', async fail => {
  const { dir, session, close } = await fixture();
  let owed = true;
  let snapshot: unknown;
  const write = durable.writeDurableNow;
  const spy = vi.spyOn(durable, 'writeDurableNow').mockImplementationOnce(async (...args) => {
    await write(...args);
    snapshot = await durable.readDurable('session-input', { strict: true });
    owed = false;
  });
  if (fail) spy.mockRejectedValueOnce(new Error('injected compensation write failure'));
  try {
    const filing = fileRotationContinueAfterStop(session.id, 'turn-A', 'chat-A', () => owed);
    if (fail) await expect(filing).rejects.toThrow('injected compensation write failure');
    else await expect(filing).resolves.toBeNull();
    expect(snapshot).toEqual([expect.objectContaining({ state: 'queued', afterStop: true })]);
    spy.mockRestore();
    // Restore the real durable first-write snapshot; discard process-local retries.
    durable.resetDurableForTests();
    initDurableStore(dir);
    if (!fail) await write('session-input', snapshot);
    resetInputForTests();
    resetOwedContinuesForTests();
    const rows = await listInputs();
    expect(rows).toEqual([expect.objectContaining({ state: 'cancelled', conversationId: 'chat-A', afterStop: true })]);
    expect((await pendingBrowserInputs()).some(row => row.id === rows[0]!.id)).toBe(false);
    expect(await claimBrowserInput(rows[0]!.id, 'page-A', 'chat-A', true)).toBeNull();
    expect(await durable.readDurable('session-input')).toEqual([expect.objectContaining({ state: 'cancelled' })]);
  } finally { spy.mockRestore(); await close(); }
});

it('cold recovery preserves authorized and ambiguous legacy receipts and authored rows, failing closed if repair cannot save', async () => {
  const { dir, session, close } = await fixture();
  try {
    const row = await fileRotationContinueAfterStop(session.id, 'turn-A', 'chat-A');
    expect(row).not.toBeNull();
    const now = Date.now();
    const next = [
      row!,
      { ...row!, id: '11111111-1111-4111-8111-111111111111', state: 'browser', owner: 'authorized-page', offeredAt: now, requiresAuthorization: true, sendAuthorizedAt: now },
      { ...row!, id: '22222222-2222-4222-8222-222222222222', state: 'browser', owner: 'legacy-page', offeredAt: now, requiresAuthorization: false },
      { ...row!, id: '33333333-3333-4333-8333-333333333333', state: 'browser', owner: 'unspent-page', offeredAt: now, requiresAuthorization: true },
      { ...row!, id: '44444444-4444-4444-8444-444444444444', purpose: undefined, afterStop: undefined, authoredSource: 'text', text: 'Authored user work' }
    ];
    await durable.writeDurableNow('session-input', next);
    durable.resetDurableForTests(); initDurableStore(dir); resetInputForTests();
    const spy = vi.spyOn(durable, 'writeDurableNow').mockRejectedValueOnce(new Error('cannot save recovery'));
    try { await expect(listInputs()).rejects.toThrow('cannot save recovery'); }
    finally { spy.mockRestore(); }
    const recovered = await listInputs();
    expect(recovered.find(item => item.id === row!.id)?.state).toBe('cancelled');
    expect(recovered.find(item => item.id === '33333333-3333-4333-8333-333333333333')?.state).toBe('cancelled');
    expect(recovered.find(item => item.id === '11111111-1111-4111-8111-111111111111')).toMatchObject({ state: 'browser', owner: 'authorized-page', sendAuthorizedAt: now });
    expect(recovered.find(item => item.id === '22222222-2222-4222-8222-222222222222')).toMatchObject({ state: 'browser', owner: 'legacy-page' });
    expect(recovered.find(item => item.id === '44444444-4444-4444-8444-444444444444')).toMatchObject({ state: 'queued', text: 'Authored user work' });
  } finally { await close(); }
});

it('does not publish Send authority if the owed Continue is revoked during authorization', async () => {
  const { session, close } = await fixture();
  let owed = true;
  try {
    const row = await fileRotationContinueAfterStop(session.id, 'turn-A', 'chat-A', () => owed);
    expect(row).not.toBeNull();
    expect(await claimBrowserInput(row!.id, 'page-A', 'chat-A', true)).not.toBeNull();
    const write = durable.writeDurableNow;
    const spy = vi.spyOn(durable, 'writeDurableNow').mockImplementationOnce(async (...args) => {
      await write(...args);
      owed = false;
    });
    try { expect(await authorizeBrowserInput(row!.id, 'page-A', 'chat-A')).toBe(false); }
    finally { spy.mockRestore(); }
    expect((await listInputs()).find(item => item.id === row!.id)).toMatchObject({ state: 'browser', sendAuthorizedAt: expect.any(Number) });
  } finally { await close(); }
});
