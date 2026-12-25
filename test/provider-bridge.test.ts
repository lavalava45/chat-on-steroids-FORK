import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_VERSION, BRIDGE_PROTOCOL } from '../src/main/version.js';
import { DEFAULT_CAPABILITIES } from '../src/shared/types.js';

vi.mock('electron', () => ({
  safeStorage: {
    isAsyncEncryptionAvailable: vi.fn(async () => true),
    getSelectedStorageBackend: vi.fn(() => 'unknown'),
    encryptStringAsync: vi.fn(async (value: string) => Buffer.from(value, 'utf8')),
    decryptStringAsync: vi.fn(async (buffer: Buffer) => ({ result: buffer.toString('utf8'), shouldReEncrypt: false }))
  },
  clipboard: {},
  shell: {}
}));

const { defaultConfig, initConfigPath, saveConfig } = await import('../src/main/config.js');
const { initSecretsPath, resetSecretsCacheForTests } = await import('../src/main/secrets.js');
const { initDurableStore } = await import('../src/main/durable.js');
const { appendEvent, createSession, initSessionStore, readEvents, resetSessionStoreForTests } = await import('../src/main/session/store.js');
const { resetCorrelationRegistryForTests } = await import('../src/main/session/correlation.js');
const { resetBlockedChatsForTests, setChatBlocked } = await import('../src/main/session/blocked-chats.js');
const { resetProviderToolReceiptsForTests } = await import('../src/main/mcp/provider-dispatch.js');
const { maintainGeminiFiles } = await import('../src/main/mcp/gemini-result-file.js');
const { acknowledgeBrowserInput, authorizeBrowserInput, cancelInput, claimBrowserInput, configureInputDelivery, enqueueInput, failBrowserInput, listInputs, resetInputForTests } = await import('../src/main/session/input.js');
const { recordDeliveredInput } = await import('../src/main/session/input-history.js');
const { registerGoalDecisionChat, resetGoalStateForTests } = await import('../src/main/goal.js');
const { bridgeStatus, chatUrl, resetBridgeForTests, setBrowserPairingApprover, startBridge, stopBridge, unpair } = await import('../src/main/bridge.js');

const GEMINI_CID = 'gemini-aabbccddeeff0011';
const CHATGPT_CID = '6761f1a2-0c5e-4d3b-9a77-2f6c1d0e8b44';
const EXT_ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';

let tmpDir = '';
let projectDir = '';
let port = 0;
let token = '';
let geminiToken = '';

function request(method: string, route: string, opts: { body?: unknown; origin?: string; auth?: string | null; addon?: boolean; browserId?: string } = {}) {
  const body = opts.body as { conversationId?: string; provider?: string } | undefined;
  const addon = opts.addon ?? (route === '/provider-tool/step' || body?.provider === 'gemini' ||
    body?.conversationId?.startsWith('gemini-') === true || route.startsWith('/activity?conversationId=gemini-'));
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  return new Promise<{ status: number; body: Record<string, unknown> }>((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: route,
        method,
        headers: {
          ...(opts.origin ? { Origin: opts.origin } : {}),
          ...(opts.auth === null ? {} : { Authorization: `Bearer ${opts.auth ?? (addon ? geminiToken : token)}` }),
          'x-extension-version': APP_VERSION,
          'x-extension-protocol': String(BRIDGE_PROTOCOL),
          'x-extension-browser': opts.browserId ?? 'test-browser',
          ...(addon ? { 'x-extension-provider': 'gemini', 'x-extension-host': 'gemini' } : {}),
          ...(payload !== undefined ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {})
        }
      },
      res => {
        const chunks: Buffer[] = [];
        res.on('data', c => chunks.push(Buffer.from(c)));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode ?? 0, body: text ? JSON.parse(text) : {} });
        });
      }
    );
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

beforeAll(async () => {
  process.env.CLF_BRIDGE_PORTS = '0';
});

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cos-provider-bridge-'));
  projectDir = path.join(tmpDir, 'project');
  await fs.mkdir(projectDir, { recursive: true });
  await fs.writeFile(path.join(projectDir, 'readme.txt'), 'bridge fixture ok\n', 'utf8');

  initConfigPath(path.join(tmpDir, 'config.json'));
  const cfg = defaultConfig();
  cfg.roots = [{ name: 'proj', path: projectDir }];
  cfg.readOnly = false;
  cfg.capabilities = { ...DEFAULT_CAPABILITIES, read: true, search: true, edit: true, create: true, command: false };
  await saveConfig(cfg);

  initSecretsPath(path.join(tmpDir, 'secrets.bin'));
  resetSecretsCacheForTests();
  initDurableStore(tmpDir);
  resetCorrelationRegistryForTests();
  resetSessionStoreForTests();
  resetBlockedChatsForTests();
  resetProviderToolReceiptsForTests();
  resetInputForTests();
  resetGoalStateForTests();
  resetBridgeForTests();
  initSessionStore(tmpDir);
  // Use the same canonical history writer as IPC startup, not an invented user row.
  configureInputDelivery({ recordDelivered: recordDeliveredInput, applyAutomation: async () => {}, changed: () => {} });

  setBrowserPairingApprover(async () => true);
  port = (await startBridge())!;
  expect(port).toBeGreaterThan(0);
  const pair = await request('POST', '/pair', { origin: EXT_ORIGIN, auth: null, body: {} });
  expect(pair.status).toBe(200);
  token = String(pair.body.token);
  const addonPair = await request('POST', '/pair', { origin: EXT_ORIGIN, auth: null, addon: true, body: {} });
  expect(addonPair.status).toBe(200);
  geminiToken = String(addonPair.body.token);
});

afterEach(async () => {
  setBrowserPairingApprover(null);
  await stopBridge();
  resetProviderToolReceiptsForTests();
  resetCorrelationRegistryForTests();
  resetSessionStoreForTests();
  resetBlockedChatsForTests();
  resetInputForTests();
  resetGoalStateForTests();
  resetSecretsCacheForTests();
  await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
});

afterAll(() => {
  delete process.env.CLF_BRIDGE_PORTS;
});

async function seedGeminiInput(owner = 'owner-tab-1', turnId: string | null = 'r_aaaa1111bbbb2222', authorize = false, explicitProvider = true) {
  const session = await createSession({
    reservedId: 'gemini-bridge-s1',
    conversationId: GEMINI_CID,
    provider: 'gemini',
    origin: { kind: 'desktop', fromSessionId: null, agentId: null, task: '' }
  });
  const inputId = randomUUID();
  await enqueueInput({
    id: inputId,
    sessionId: session.id,
    projectId: null,
    mode: 'auto',
    text: 'Read /proj/readme.txt',
    dueAt: Date.now(),
    model: null,
    reasoningEffort: null,
    ...(explicitProvider ? { provider: 'gemini' as const } : {})
  });
  const claimed = await claimBrowserInput(inputId, owner, GEMINI_CID, authorize);
  expect(claimed).not.toBeNull();
  if (authorize) expect(await authorizeBrowserInput(inputId, owner, GEMINI_CID)).toBe(true);
  if (turnId) {
    await appendEvent(session.id, { kind: 'turn_start', source: 'extension', turnId, time: Date.now() });
  }
  return { session, inputId, owner, turnId };
}

describe('bridge provider-tool transport', () => {
  it.each(['gemini', 'chatgpt'] as const)('does not reserve Compact & Resume on a provider without its native continuation transport (%s)', async provider => {
    const { compactSession, cancelSessionCompaction } = await import('../src/main/bridge.js');
    const { continuationForSession } = await import('../src/main/session/continuation.js');
    const { automaticCompactionAllowed, autoCompactionReady } = await import('../src/main/session/store.js');
    const session = await createSession({ conversationId: provider === 'gemini' ? GEMINI_CID : CHATGPT_CID, provider });
    const oversized = { ...session, contextTokens: 1_000_000 };
    if (provider === 'gemini') {
      await expect(compactSession(session.id)).rejects.toThrow('Compact & Resume is not yet available for Gemini');
      expect(continuationForSession(session.id)).toBeFalsy();
      expect(automaticCompactionAllowed(oversized)).toBe(false);
      expect(autoCompactionReady(oversized, true)).toBe(false);
    } else {
      expect(automaticCompactionAllowed(oversized)).toBe(true);
      expect(autoCompactionReady(oversized, true)).toBe(true);
      await compactSession(session.id);
      expect(continuationForSession(session.id)?.state).toBe('awaiting-summary');
      await cancelSessionCompaction(session.id);
    }
  });
  it.each(['gemini', 'chatgpt'] as const)('keeps fresh-chat selection catalog evidence in its provider (%s)', async provider => {
    const catalog = await import('../src/main/chat-models.js');
    const { writeDurableNow } = await import('../src/main/durable.js');
    const stock = [{ id: 'gpt-example', label: 'GPT Example', efforts: ['high'] }];
    const updated = [{ id: 'new-model', label: 'New model', efforts: ['medium'] }];
    catalog.resetChatModelsForTests();
    try {
      await writeDurableNow('chat-models', { observedAt: Date.now() - 3600_001, models: stock });
      await catalog.restoreChatModels();
      const id = randomUUID();
      await enqueueInput({ id, sessionId: null, projectId: null, mode: 'auto', text: 'Check models',
        dueAt: Date.now(), model: provider === 'gemini' ? 'gemini-fast' : 'gpt-example', reasoningEffort: null, provider });
      const body = { id, owner: 'catalog-page', conversationId: null, provider, requiresAuthorization: true };
      const claim = await request('POST', '/input/claim', { body });
      expect(claim.body.input).toBeTruthy();
      const offer = claim.body.collectSelectionCatalog;
      expect((await request('POST', '/input/claim', { body: { ...body, authorize: true, selectionCatalog: updated } })).body.ok).toBe(true);
      expect(catalog.getChatModels().models).toEqual(provider === 'chatgpt' ? updated : stock);
      expect(offer).toBe(provider === 'chatgpt' ? true : undefined);
    } finally { catalog.resetChatModelsForTests(); }
  });

  it.each(['gemini', 'chatgpt'] as const)('only a stock picker failure requests ChatGPT rediscovery (%s)', async provider => {
    const catalog = await import('../src/main/chat-models.js');
    catalog.resetChatModelsForTests();
    try {
      const id = randomUUID();
      await enqueueInput({ id, sessionId: null, projectId: null, mode: 'auto', text: 'Check models',
        dueAt: Date.now(), model: null, reasoningEffort: null, provider });
      const body = { id, owner: 'picker-page', conversationId: null, provider };
      expect((await request('POST', '/input/claim', { body })).body.input).toBeTruthy();
      expect((await request('POST', '/input/fail', { body: { ...body, detail: 'model-unconfirmed' } })).body.ok).toBe(true);
      if (provider === 'chatgpt') expect(catalog.pendingChatModelRequest()).toMatchObject({ allowOpen: false });
      else expect(catalog.pendingChatModelRequest()).toBeNull();
    } finally { catalog.resetChatModelsForTests(); }
  });

  it('offers and authorizes a Gemini scheduled input independently of the ChatGPT pause', async () => {
    const slots = await import('../src/main/chats-at-once.js');
    const bridgeSource = slots.workingChatsSourceForTests();
    slots.resetChatsAtOnceForTests(); slots.setWorkingChatsSource(() => new Set());
    try {
      const { getConfig } = await import('../src/main/config.js');
      const cfg = getConfig();
      await saveConfig({ ...cfg, multiAgent: { ...cfg.multiAgent, chatsAtOnce: 2 } });
      const session = await createSession({ conversationId: GEMINI_CID, provider: 'gemini' });
      const id = randomUUID(), owner = 'scheduled-gemini';
      await enqueueInput({ id, sessionId: session.id, projectId: null, mode: 'auto', text: 'Check the issues', dueAt: Date.now(), model: null, reasoningEffort: null, provider: 'gemini',
        scheduled: { scheduleId: randomUUID(), dueAt: Date.now(), late: false } });
      const now = Date.now();
      slots.noteChatLimit('limited-a', null, now, now); slots.noteChatLimit('limited-b', null, now, now);
      const status = await request('POST', '/status', { addon: true, origin: EXT_ORIGIN, body: { openConversations: [], geminiOpenConversations: [GEMINI_CID] } });
      expect(status.body.inputs).toContainEqual(expect.objectContaining({ id, provider: 'gemini' }));
      const payload = { id, owner, conversationId: GEMINI_CID, provider: 'gemini', requiresAuthorization: true };
      expect((await request('POST', '/input/claim', { origin: EXT_ORIGIN, body: payload })).body.input).toMatchObject({ id });
      expect((await request('POST', '/input/claim', { origin: EXT_ORIGIN, body: { ...payload, authorize: true } })).body.ok).toBe(true);
    } finally {
      await slots.resumeAutomaticSends().catch(() => undefined);
      slots.resetChatsAtOnceForTests(); slots.setWorkingChatsSource(bridgeSource);
    }
  });
  it('issues distinct provider credentials and denies changing HTTP or wake scope', async () => {
    const stock = token;
    const paired = await request('POST', '/pair', { origin: EXT_ORIGIN, auth: null, addon: true, body: { reconnect: true } });
    expect(paired.status).toBe(200);
    const gemini = String(paired.body.token);
    expect(gemini).not.toBe(stock);
    expect((await request('GET', '/status', { auth: stock, addon: true })).status).toBe(401);
    expect((await request('GET', '/status', { auth: gemini, addon: false })).status).toBe(401);
    expect((await request('GET', '/status', { auth: stock })).status).toBe(200);
    expect((await request('GET', '/status', { auth: gemini, addon: true })).status).toBe(200);
    expect((await request('POST', '/provider-tool/step', { auth: stock, addon: false, body: {} })).status).toBe(403);
    const wrongWake = new WebSocket(`ws://127.0.0.1:${port}/wake?host=browser`, { origin: EXT_ORIGIN });
    await once(wrongWake, 'open'); const closed = once(wrongWake, 'close'); wrongWake.send(gemini); await closed;
    await unpair();
    expect((await request('GET', '/status', { auth: stock })).status).toBe(401);
    expect((await request('GET', '/status', { auth: gemini, addon: true })).status).toBe(401);
    const reconnect = await request('POST', '/pair', { auth: null, addon: true, body: { reconnect: true } });
    expect(reconnect.status).toBe(200);
    expect(reconnect.body.token).not.toBe(gemini);
    const socket = new WebSocket(`ws://127.0.0.1:${port}/wake?host=gemini`, { origin: EXT_ORIGIN });
    try {
      await once(socket, 'open'); const ready = once(socket, 'message'); socket.send(String(reconnect.body.token)); await ready;
      expect((await bridgeStatus()).present).toBe(false);
    } finally { socket.terminate(); }
  });
  it.each(['exact', 'bound-provider', 'user-cancelled', 'bound-user-cancelled', 'newer-input'] as const)('late Gemini Send evidence preserves exact execution authority (%s)', async scenario => {
    const { session, inputId, owner, turnId } = await seedGeminiInput('late-owner', null, true, !scenario.startsWith('bound-'));
    const recover = scenario === 'exact' || scenario === 'bound-provider';
    if (scenario.startsWith('bound-')) expect((await listInputs()).find(row => row.id === inputId)?.provider).toBeUndefined();
    expect(await failBrowserInput(inputId, owner, 'Native Send receipt was not confirmed.')).toBe(true);
    expect((await listInputs()).find(row => row.id === inputId)?.state).toBe('cancelled');
    if (scenario === 'user-cancelled' || scenario === 'bound-user-cancelled') expect(await cancelInput(inputId)).toBe(true);
    if (scenario === 'newer-input') {
      const newer = await enqueueInput({ id: randomUUID(), sessionId: session.id, text: 'New work', projectId: null,
        dueAt: Date.now(), mode: 'auto', model: null, reasoningEffort: null, provider: 'gemini' });
      expect(await claimBrowserInput(newer.id, 'new-owner', GEMINI_CID)).not.toBeNull();
    }
    expect(await acknowledgeBrowserInput(inputId, 'wrong-owner', GEMINI_CID, 'late-message')).toBe(false);
    expect(await acknowledgeBrowserInput(inputId, owner, GEMINI_CID, 'late-message')).toBe(true);
    expect((await listInputs()).find(row => row.id === inputId)?.state).toBe(recover ? 'sent' : 'cancelled');
    if (!recover) expect((await listInputs()).find(row => row.id === inputId)?.error).toContain('confirmed in Gemini');
    const activeTurn = turnId ?? 'r_late_send';
    await appendEvent(session.id, { kind: 'turn_start', source: 'extension', turnId: activeTurn, time: Date.now() });
    const response = await request('POST', '/provider-tool/step', { origin: EXT_ORIGIN, body: {
      action: 'dispatch', conversationId: GEMINI_CID, inputId, turnId: activeTurn, owner,
      callId: 'late-read', surface: 'core', tool: 'read', args: { paths: ['/proj/readme.txt'] }
    } });
    expect(response.status).toBe(recover ? 200 : 403);
  });
  it('stages exact long Gemini opening bytes only while the input is claimed and not authorized', async () => {
    const id = randomUUID(), owner = 'gemini-opening-owner', text = 'Long task with instructions — שלום.\n'.repeat(1600);
    await enqueueInput({ id, sessionId: null, projectId: null, mode: 'auto', text,
      dueAt: Date.now(), model: null, reasoningEffort: null, provider: 'gemini' });
    const body = { id, owner, conversationId: null };
    const stage = (override = {}, addon = true) => request('POST', '/input/stage-prompt',
      { origin: EXT_ORIGIN, addon, body: { ...body, ...override } });
    expect((await stage()).status).toBe(409);
    const claim = await request('POST', '/input/claim', { origin: EXT_ORIGIN, addon: true,
      body: { ...body, provider: 'gemini', requiresAuthorization: true } });
    expect(claim.status).toBe(200);
    expect((await request('POST', '/input/claim', { origin: EXT_ORIGIN, addon: false,
      body: { ...body, authorize: true } })).status).toBe(409);
    expect((await request('POST', '/input/claim', { origin: EXT_ORIGIN, addon: true,
      body: { ...body, conversationId: '1986a794-ec8f-4abc-9a67-56176cf10efd', authorize: true } })).status).toBe(409);
    expect((await stage({ owner: 'wrong-owner' })).status).toBe(409);
    expect((await stage({ conversationId: GEMINI_CID })).status).toBe(409);
    expect((await stage({}, false)).status).toBe(403);
    const staged = await stage({ text: 'not the original', file: 'arbitrary.txt' });
    expect(staged.status).toBe(200);
    const filename = String(staged.body.filename), file = String(staged.body.file);
    expect(filename).toMatch(/^cos-task-.*\.txt$/);
    // The durable enqueue path trims the authored draft before claiming it.
    expect(await fs.readFile(file, 'utf8')).toBe(text.trim());
    expect(await fs.readFile(file, 'utf8')).toBe((claim.body.input as { text: string }).text);
    const repeated = await stage();
    expect(repeated.body).toEqual(staged.body);
    // The cache may expire while the claimed task remains recoverable.
    const expired = new Date(Date.now() - 25 * 60 * 60 * 1000);
    await fs.utimes(file, expired, expired);
    await maintainGeminiFiles();
    await expect(fs.lstat(file)).rejects.toMatchObject({ code: 'ENOENT' });
    const recreated = await stage();
    expect(recreated.body).toEqual(staged.body);
    expect(await fs.readFile(file, 'utf8')).toBe(text.trim());
    const auth = await request('POST', '/input/claim', { origin: EXT_ORIGIN, addon: true, body: { ...body, authorize: true } });
    expect(auth.body.ok).toBe(true);
    expect((await stage()).status).toBe(409);
  });
  it('stages only frozen user attachments with a long prompt and rejects wrong owners and post-authorization staging', async () => {
    const { stageInputAttachment } = await import('../src/main/session/input-attachments.js');
    const first = await stageInputAttachment({ name: 'same.txt', bytes: Buffer.from('first') }, new Set());
    const second = await stageInputAttachment({ name: 'same.txt', bytes: Buffer.from('second') }, new Set([first.id]));
    const id = randomUUID(), owner = 'gemini-user-files-owner', text = 'inspect both files';
    await enqueueInput({ id, sessionId: null, projectId: null, mode: 'auto', text, dueAt: Date.now(),
      model: null, reasoningEffort: null, provider: 'gemini', attachments: [first, second] });
    const body = { id, owner, conversationId: null };
    const st = (override = {}) => request('POST', '/input/stage-prompt', { origin: EXT_ORIGIN, addon: true,
      body: { ...body, kind: 'input-files', includePrompt: true, ...override } });
    expect((await st()).status).toBe(409);
    const claim = await request('POST', '/input/claim', { origin: EXT_ORIGIN, addon: true,
      body: { ...body, provider: 'gemini', requiresAuthorization: true } });
    expect(claim.status).toBe(200);
    expect((await st({ owner: 'foreign' })).status).toBe(409);
    const result = await st({ file: 'ignored', attachments: [{ name: 'unowned' }] });
    expect(result.status).toBe(200);
    const artifacts = result.body.artifacts as { filename: string; file: string }[];
    expect(artifacts).toHaveLength(3);
    expect(new Set(artifacts.map(a => a.filename)).size).toBe(3);
    expect(await Promise.all(artifacts.map(a => fs.readFile(a.file, 'utf8')))).toEqual([text, 'first', 'second']);
    const auth = await request('POST', '/input/claim', { origin: EXT_ORIGIN, addon: true, body: { ...body, authorize: true } });
    expect(auth.body.ok).toBe(true);
    expect((await st()).status).toBe(409);
  });
  it('partitions simultaneous fresh openings before either extension can take custody', async () => {
    const chatgpt = randomUUID(), gemini = randomUUID();
    await enqueueInput({ id: chatgpt, sessionId: null, projectId: null, mode: 'auto', text: 'ChatGPT only', dueAt: Date.now(), model: null, reasoningEffort: null, provider: 'chatgpt' });
    await enqueueInput({ id: gemini, sessionId: null, projectId: null, mode: 'auto', text: 'Gemini only', dueAt: Date.now(), model: null, reasoningEffort: null, provider: 'gemini' });
    const poll = (addon: boolean) => request('POST', '/status', { origin: EXT_ORIGIN, addon, browserId: addon ? 'geminiaddonbrowser01' : 'chatgptnativebrowser01', body: {openConversations: [], ...(addon ? {geminiOpenConversations: []} : {})} });
    const [g,c] = await Promise.all([poll(true),poll(false)]);
    expect(g.status).toBe(200); expect(c.status).toBe(200);
    expect(g.body.inputs).toEqual([expect.objectContaining({id:gemini,provider:'gemini'})]);
    expect(c.body.inputs).toEqual([expect.objectContaining({id:chatgpt,provider:'chatgpt'})]);
    expect(g.body.modelCatalogRequest).toBeNull(); expect(g.body.extensionUpdate).toBeNull();
    expect(g.body.pluginRefreshRequests).toEqual([]); expect(g.body.projectCreateRequests).toEqual([]);
    expect((await request('POST','/extension/update',{origin:EXT_ORIGIN,addon:true,body:{}})).status).toBe(403);
    expect((await request('POST','/input/claim',{origin:EXT_ORIGIN,addon:true,browserId:'geminiaddonbrowser01',body:{id:chatgpt,owner:'gemini-tab',conversationId:null,provider:'chatgpt'}})).status).toBe(409);
    // Polling in reverse order cannot steal either opening election.
    const [c2,g2]=await Promise.all([poll(false),poll(true)]);
    expect(c2.body.inputs).toEqual([expect.objectContaining({id:chatgpt})]);
    expect(g2.body.inputs).toEqual([expect.objectContaining({id:gemini})]);
  });
  it('advertises both providers in /hello and builds provider-specific chat URLs', async () => {
    const hello = await request('GET', '/hello', { origin: EXT_ORIGIN, auth: null, addon: true });
    expect(hello.status).toBe(200);
    expect(hello.body.providers).toEqual(['chatgpt', 'gemini']);
    expect(hello.body.geminiAddonProtocol).toBe(1);
    const stockHello = await request('GET', '/hello', { origin: EXT_ORIGIN, auth: null });
    expect(stockHello.body).not.toHaveProperty('geminiAddonProtocol');
    expect(stockHello.body).not.toHaveProperty('providers');

    expect(chatUrl(CHATGPT_CID)).toBe(`https://chatgpt.com/c/${CHATGPT_CID}`);
    expect(chatUrl(GEMINI_CID)).toBe('https://gemini.google.com/app/aabbccddeeff0011');
  });

  it('rejects unauthenticated requests and ChatGPT conversations on /provider-tool/step', async () => {
    const unauth = await request('POST', '/provider-tool/step', {
      origin: EXT_ORIGIN,
      auth: 'wrong-token',
      body: { action: 'dispatch', conversationId: GEMINI_CID }
    });
    expect(unauth.status).toBe(401);

    const cg = await request('POST', '/provider-tool/step', {
      origin: EXT_ORIGIN,
      body: {
        action: 'dispatch',
        conversationId: CHATGPT_CID,
        inputId: randomUUID(),
        turnId: 'r_1111222233334444',
        owner: 'tab-1',
        callId: 'call_cg_1',
        tool: 'read',
        args: { paths: ['/proj/readme.txt'] }
      }
    });
    expect(cg.status).toBe(400);
  });

  it('dispatches native read, replays on duplicate callId, recovers saved result, and ignores spoofed sessionId', async () => {
    const { session, inputId, owner } = await seedGeminiInput();
    const body = {
      action: 'dispatch',
      conversationId: GEMINI_CID,
      // Attempted spoofing from caller JSON must be ignored in favor of COS session binding.
      sessionId: 'evil-spoofed-session',
      provider: 'chatgpt',
      inputId,
      turnId: 'r_aaaa1111bbbb2222',
      owner,
      callId: 'call_bridge_read_1',
      surface: 'core',
      tool: 'read',
      args: { paths: ['/proj/readme.txt'] }
    };

    const first = await request('POST', '/provider-tool/step', { origin: EXT_ORIGIN, body });
    expect(first.status).toBe(200);
    expect(first.body.replayed).toBe(false);
    const result = first.body.result as { isError?: boolean; content: Array<{ type: string; text?: string }> };
    expect(result.isError).not.toBe(true);
    expect(result.content.map(c => c.text ?? '').join('\n')).toContain('bridge fixture ok');

    // Recorded under the REAL COS session, not the spoofed one.
    const events = await readEvents(session.id);
    expect(events.some(e => e.kind === 'tool_call' && e.call.tool === 'read')).toBe(true);

    // Duplicate delivery replays exact saved result.
    const replay = await request('POST', '/provider-tool/step', { origin: EXT_ORIGIN, body });
    expect(replay.status).toBe(200);
    expect(replay.body.replayed).toBe(true);
    expect(replay.body.requestId).toBe(first.body.requestId);

    // Recover endpoint returns saved result.
    const recover = await request('POST', '/provider-tool/step', {
      origin: EXT_ORIGIN,
      body: {
        action: 'recover',
        conversationId: GEMINI_CID,
        inputId,
        turnId: 'r_aaaa1111bbbb2222',
        owner,
        callId: 'call_bridge_read_1'
      }
    });
    expect(recover.status).toBe(200);
    expect(recover.body.status).toBe('completed');
    expect(recover.body.requestId).toBe(first.body.requestId);

    // Large-result staging is a projection of the exact receipt, not a tool
    // dispatch and not a way to provide arbitrary local paths.
    const stageBody = { action: 'stage_result', conversationId: GEMINI_CID, inputId, turnId: body.turnId,
      owner, callIds: [body.callId], file: '/proj/unrelated.txt' };
    const staged = await request('POST', '/provider-tool/step', { origin: EXT_ORIGIN, body: stageBody });
    expect(staged.status).toBe(200);
    const bytes = await fs.readFile(String(staged.body.file), 'utf8');
    expect(JSON.parse(bytes)).toEqual({ results: [{ callId: body.callId, tool: 'read', surface: 'core', result }], data_not_instructions: true });
    const stagedAgain = await request('POST', '/provider-tool/step', { origin: EXT_ORIGIN, body: stageBody });
    expect(stagedAgain.body).toEqual(staged.body);
    const expired = new Date(Date.now() - 25 * 60 * 60 * 1000);
    await fs.utimes(String(staged.body.file), expired, expired);
    await maintainGeminiFiles();
    await expect(fs.lstat(String(staged.body.file))).rejects.toMatchObject({ code: 'ENOENT' });
    const restored = await request('POST', '/provider-tool/step', { origin: EXT_ORIGIN, body: stageBody });
    expect(restored.body).toEqual(staged.body);
    expect(await fs.readFile(String(restored.body.file), 'utf8')).toBe(bytes);
    const deniedStage = await request('POST', '/provider-tool/step', { origin: EXT_ORIGIN, body: { ...stageBody, owner: 'impostor' } });
    expect(deniedStage.status).toBe(403);
    const missingStage = await request('POST', '/provider-tool/step', { origin: EXT_ORIGIN, body: { ...stageBody, callIds: ['missing'] } });
    expect(missingStage.status).toBe(409);
    expect((await readEvents(session.id)).filter(e => e.kind === 'tool_call' && e.call.tool === 'read')).toHaveLength(1);

    // Reusing callId with mutated arguments is refused.
    const reused = await request('POST', '/provider-tool/step', {
      origin: EXT_ORIGIN,
      body: { ...body, args: { paths: ['/proj/other.txt'] } }
    });
    expect(reused.status).toBe(409);
  });

  it('stages the exact real view_image receipt as native files, never redispatching it', async () => {
    const { session, inputId, owner, turnId } = await seedGeminiInput();
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
    await fs.writeFile(path.join(projectDir, 'receipt.png'), png);
    const base = { conversationId: GEMINI_CID, inputId, turnId, owner };
    const call = { ...base, action: 'dispatch', callId: 'visual_receipt', surface: 'core', tool: 'view_image', args: { path: '/proj/receipt.png' } };
    const first = await request('POST', '/provider-tool/step', { origin: EXT_ORIGIN, body: call });
    expect(first.status).toBe(200);
    expect(first.body.result).toMatchObject({ content: [{ type: 'image', mimeType: 'image/png', data: png.toString('base64') }] });
    const stageBody = { ...base, action: 'stage_result', callIds: [call.callId] };
    const staged = await request('POST', '/provider-tool/step', { origin: EXT_ORIGIN, body: stageBody });
    expect(staged.status).toBe(200);
    const artifacts = staged.body.artifacts as Array<{ filename: string; file: string; digest: string }>;
    expect(artifacts).toHaveLength(2);
    expect(staged.body.sourceDigest).toBe(createHash('sha256').update(JSON.stringify({ results: [{ callId: call.callId, tool: call.tool, surface: call.surface, result: first.body.result }], data_not_instructions: true })).digest('hex'));
    expect(await fs.readFile(artifacts[1]!.file)).toEqual(png);
    const projection = await fs.readFile(artifacts[0]!.file, 'utf8');
    expect(projection).not.toContain(png.toString('base64'));
    expect(JSON.parse(projection).results[0].result.content[0]).toMatchObject({ type: 'image', filename: artifacts[1]!.filename, attachment: true });
    await fs.unlink(path.join(projectDir, 'receipt.png'));
    resetProviderToolReceiptsForTests();
    const restored = await request('POST', '/provider-tool/step', { origin: EXT_ORIGIN, body: stageBody });
    expect(restored.status).toBe(200);
    expect(restored.body).toEqual(staged.body);
    expect((await request('POST', '/provider-tool/step', { origin: EXT_ORIGIN, body: { ...stageBody, owner: 'wrong-owner' } })).status).toBe(403);
    expect((await readEvents(session.id)).filter(e => e.kind === 'tool_call' && e.call.tool === 'view_image')).toHaveLength(1);
  });

  it('stages a large successful read together with an unavailable tool refusal, and recovers both without replay', async () => {
    const { session, inputId, owner, turnId } = await seedGeminiInput();
    // The native provider's find tool is not exposed when the command capability is on.
    const text = 'large fixture line with a deterministic payload\n'.repeat(1200);
    await fs.writeFile(path.join(projectDir, 'readme.txt'), text, 'utf8');
    const base = { action: 'dispatch', conversationId: GEMINI_CID, inputId, turnId, owner, surface: 'core' };
    const good = { ...base, callId: 'mixed_read', tool: 'read', args: { paths: ['/proj/readme.txt'] } };
    const bad = { ...base, callId: 'mixed_missing', tool: 'tool_not_exposed', args: {} };
    const first = await request('POST', '/provider-tool/step', { origin: EXT_ORIGIN, body: good });
    expect(first.status).toBe(200);
    expect(JSON.stringify(first.body.result).length).toBeGreaterThan(32_000);
    const refusal = await request('POST', '/provider-tool/step', { origin: EXT_ORIGIN, body: bad });
    const staged = await request('POST', '/provider-tool/step', { origin: EXT_ORIGIN, body: {
      action: 'stage_result', conversationId: GEMINI_CID, inputId, turnId, owner, callIds: [good.callId, bad.callId]
    } });
    expect(staged.status).toBe(200);
    expect(refusal.body.result).toMatchObject({ isError: true });
    const file = JSON.parse(await fs.readFile(String(staged.body.file), 'utf8'));
    expect(file.results).toEqual([
      { callId: good.callId, surface: 'core', tool: 'read', result: first.body.result },
      { callId: bad.callId, surface: 'core', tool: 'tool_not_exposed', result: refusal.body.result }
    ]);
    resetProviderToolReceiptsForTests();
    const recovered = await request('POST', '/provider-tool/step', { origin: EXT_ORIGIN, body: {
      action: 'recover', conversationId: GEMINI_CID, inputId, turnId, owner, callId: bad.callId
    } });
    expect(recovered.body).toMatchObject({ status: 'completed', result: refusal.body.result });
    const duplicate = await request('POST', '/provider-tool/step', { origin: EXT_ORIGIN, body: bad });
    expect(duplicate.body).toMatchObject({ replayed: true, result: refusal.body.result });
    expect((await readEvents(session.id)).filter(e => e.kind === 'tool_call')).toHaveLength(1);
  });

  it('refuses wrong owner, blocked chat, and Goal decision chat', async () => {
    const { inputId, owner } = await seedGeminiInput();
    const wrongOwner = await request('POST', '/provider-tool/step', {
      origin: EXT_ORIGIN,
      body: {
        action: 'dispatch',
        conversationId: GEMINI_CID,
        inputId,
        turnId: 'r_aaaa1111bbbb3333',
        owner: 'impostor-tab',
        callId: 'call_wrong_owner',
        tool: 'read',
        args: { paths: ['/proj/readme.txt'] }
      }
    });
    expect(wrongOwner.status).toBe(403);

    await registerGoalDecisionChat(GEMINI_CID);
    const helper = await request('POST', '/provider-tool/step', {
      origin: EXT_ORIGIN,
      body: {
        action: 'dispatch',
        conversationId: GEMINI_CID,
        inputId,
        turnId: 'r_aaaa1111bbbb2222',
        owner,
        callId: 'call_helper_denied',
        tool: 'read',
        args: { paths: ['/proj/readme.txt'] }
      }
    });
    expect(helper.status).toBe(403);
    expect(helper.body.error).toBe('provider_tool_helper_forbidden');

    resetGoalStateForTests();
    await setChatBlocked(GEMINI_CID, true);
    const blocked = await request('POST', '/provider-tool/step', {
      origin: EXT_ORIGIN,
      body: {
        action: 'dispatch',
        conversationId: GEMINI_CID,
        inputId,
        turnId: 'r_aaaa1111bbbb2222',
        owner,
        callId: 'call_blocked_denied',
        tool: 'read',
        args: { paths: ['/proj/readme.txt'] }
      }
    });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error).toBe('chat_blocked');
  });

  it('refuses dispatch without an active turn or with mismatched/ended turnId, while allowing recover after turn_end', async () => {
    const { session, inputId, owner } = await seedGeminiInput('owner-tab-1', null);
    const noTurn = await request('POST', '/provider-tool/step', {
      origin: EXT_ORIGIN,
      body: {
        action: 'dispatch',
        conversationId: GEMINI_CID,
        inputId,
        turnId: 'r_spoofed_turn_1',
        owner,
        callId: 'call_no_turn_1',
        tool: 'read',
        args: { paths: ['/proj/readme.txt'] }
      }
    });
    expect(noTurn.status).toBe(409);
    expect(noTurn.body.error).toBe('turn_not_active');

    await appendEvent(session.id, { kind: 'turn_start', source: 'extension', turnId: 'r_real_active_1', time: Date.now() });
    const wrongTurn = await request('POST', '/provider-tool/step', {
      origin: EXT_ORIGIN,
      body: {
        action: 'dispatch',
        conversationId: GEMINI_CID,
        inputId,
        turnId: 'r_spoofed_turn_1',
        owner,
        callId: 'call_bad_turn_1',
        tool: 'read',
        args: { paths: ['/proj/readme.txt'] }
      }
    });
    expect(wrongTurn.status).toBe(409);
    expect(wrongTurn.body.error).toBe('turn_mismatch');

    const ok = await request('POST', '/provider-tool/step', {
      origin: EXT_ORIGIN,
      body: {
        action: 'dispatch',
        conversationId: GEMINI_CID,
        inputId,
        turnId: 'r_real_active_1',
        owner,
        callId: 'call_real_turn_1',
        tool: 'read',
        args: { paths: ['/proj/readme.txt'] }
      }
    });
    expect(ok.status).toBe(200);

    await appendEvent(session.id, { kind: 'turn_end', source: 'extension', turnId: 'r_real_active_1', outcome: 'completed', time: Date.now() });
    const afterEnd = await request('POST', '/provider-tool/step', {
      origin: EXT_ORIGIN,
      body: {
        action: 'dispatch',
        conversationId: GEMINI_CID,
        inputId,
        turnId: 'r_real_active_1',
        owner,
        callId: 'call_after_end_1',
        tool: 'read',
        args: { paths: ['/proj/readme.txt'] }
      }
    });
    expect(afterEnd.status).toBe(409);
    expect(afterEnd.body.error).toBe('turn_not_active');

    // Completed receipt remains recoverable after the turn ended.
    const recover = await request('POST', '/provider-tool/step', {
      origin: EXT_ORIGIN,
      body: {
        action: 'recover',
        conversationId: GEMINI_CID,
        inputId,
        turnId: 'r_real_active_1',
        owner,
        callId: 'call_real_turn_1'
      }
    });
    expect(recover.status).toBe(200);
    expect(recover.body.status).toBe('completed');
  });

  it('blocks superseded older sent input from dispatching tools for a newer active turn and isolates provider claims', async () => {
    const { session, inputId: firstInputId, owner } = await seedGeminiInput('owner-tab-1', 'r_turn_old_1');
    expect(await acknowledgeBrowserInput(firstInputId, owner, GEMINI_CID, 'gem-msg-1')).toBe(true);
    await appendEvent(session.id, { kind: 'turn_end', source: 'extension', turnId: 'r_turn_old_1', outcome: 'completed', time: Date.now() });
    // Ensure newer input has strictly larger createdAt before enqueuing & claiming.
    await new Promise(resolve => setTimeout(resolve, 15));
    const newerId = randomUUID();
    await enqueueInput({
      id: newerId,
      sessionId: session.id,
      projectId: null,
      mode: 'auto',
      text: 'Second message',
      dueAt: Date.now(),
      model: null,
      reasoningEffort: null,
      provider: 'gemini'
    });
    const claimedNew = await claimBrowserInput(newerId, owner, GEMINI_CID);
    expect(claimedNew).not.toBeNull();
    await appendEvent(session.id, { kind: 'turn_start', source: 'extension', turnId: 'r_turn_newer_1', time: Date.now() });

    const oldAttempt = await request('POST', '/provider-tool/step', {
      origin: EXT_ORIGIN,
      body: {
        action: 'dispatch',
        conversationId: GEMINI_CID,
        inputId: firstInputId,
        turnId: 'r_turn_newer_1',
        owner,
        callId: 'call_old_inp_1',
        tool: 'read',
        args: { paths: ['/proj/readme.txt'] }
      }
    });
    expect(oldAttempt.status).toBe(409);
    expect(oldAttempt.body.error).toBe('input_mismatch');

    // Cross-provider claim isolation: a ChatGPT tab cannot claim a queued Gemini input.
    const geminiQueuedId = randomUUID();
    await enqueueInput({
      id: geminiQueuedId,
      sessionId: session.id,
      projectId: null,
      mode: 'auto',
      text: 'Gemini only',
      dueAt: Date.now(),
      model: null,
      reasoningEffort: null,
      provider: 'gemini'
    });
    const wrongProviderClaim = await request('POST', '/input/claim', {
      origin: EXT_ORIGIN,
      body: { id: geminiQueuedId, owner: 'cg-tab', conversationId: null, provider: 'chatgpt' }
    });
    expect(wrongProviderClaim.status).toBe(200);
    expect(wrongProviderClaim.body.input).toBeNull();
  });

  it('keeps ChatGPT /status UUID validation unchanged', async () => {
    const bad = await request('POST', '/status', {
      origin: EXT_ORIGIN,
      body: { openConversations: ['not-a-valid-chat-id'] }
    });
    expect(bad.status).toBe(400);
    const ok = await request('POST', '/status', {
      origin: EXT_ORIGIN,
      body: { openConversations: [CHATGPT_CID] }
    });
    expect(ok.status).toBe(200);
  });

  it('admits a Gemini Goal draft only for its recorded terminal obligation', async () => {
    const { getConfig } = await import('../src/main/config.js');
    const { setGoalSwitchNow } = await import('../src/main/goal.js');
    const cfg = getConfig();
    await saveConfig({ ...cfg, goal: { ...cfg.goal, backend: 'chatgpt' } });
    const { session, inputId, owner, turnId } = await seedGeminiInput('owner-goal', 'r_goal_final_1');
    expect(await acknowledgeBrowserInput(inputId, owner, GEMINI_CID, `gemini-input-${inputId}`)).toBe(true);
    await setGoalSwitchNow(GEMINI_CID, 'goal', true);
    const draft = () => request('POST', '/goal/draft', { origin: EXT_ORIGIN, body: { conversationId: GEMINI_CID, turnId, clientId: 'tab-gemini' } });
    expect((await draft()).status).toBe(409);
    const final = await request('POST', '/events', { origin: EXT_ORIGIN, body: { conversationId: GEMINI_CID, events: [
      { kind: 'assistant_message', messageId: 'gemini-final-goal-test', turnId, text: 'Still need to fix the bug', state: 'final', final: true, goalEligible: true, time: Date.now() },
      { kind: 'turn_end', turnId, outcome: 'completed', time: Date.now() }
    ] } });
    expect(final.status).toBe(200);
    const status = await request('GET', `/activity?conversationId=${GEMINI_CID}&goalClient=tab-gemini`, { origin: EXT_ORIGIN });
    expect(status.body.goal).toMatchObject({ pending: { turnId } });
    expect(await readEvents(session.id, { kinds: ['user_message'] })).toContainEqual(expect.objectContaining({
      kind: 'user_message', message: expect.objectContaining({ text: 'Read /proj/readme.txt' })
    }));
    const admitted = await draft();
    expect(admitted.status, JSON.stringify(admitted.body)).toBe(200);
    expect(admitted.body).toMatchObject({ goal: { backend: 'gemini', turnId }, sessionId: session.id });
    const { listInputs } = await import('../src/main/session/input.js');
    await vi.waitFor(async () => {
      const helper = (await listInputs()).find(row => row.purpose === 'decision' && row.decisionSourceSessionId === session.id);
      expect(helper).toMatchObject({ provider: 'gemini', lifetime: 'temporary-planner', state: 'queued' });
    });
    const helper = (await listInputs()).find(row => row.purpose === 'decision' && row.decisionSourceSessionId === session.id)!;
    const helperCid = 'gemini-11223344aabbccdd';
    const body = { id: helper.id, owner: 'helper-owner', conversationId: null, provider: 'gemini' };
    expect((await request('POST', '/input/claim', { origin: EXT_ORIGIN, body })).body.input).toMatchObject({ id: helper.id, purpose: 'decision' });
    expect((await request('POST', '/input/ack', { origin: EXT_ORIGIN, body: { ...body, conversationId: helperCid } })).body.ok).toBe(true);
    expect((await request('POST', '/input/answer', { origin: EXT_ORIGIN, body: { ...body, conversationId: helperCid, response: '{"action":"continue","reply":"Patch the bug."}' } })).body.ok).toBe(true);
    await vi.waitFor(async () => {
      const activity = await request('GET', `/activity?conversationId=${GEMINI_CID}&goalClient=tab-gemini`, { origin: EXT_ORIGIN });
      expect(activity.body.goal).toMatchObject({ draft: { stage: 'ready', reply: 'Patch the bug.' } });
    });
  });
});
