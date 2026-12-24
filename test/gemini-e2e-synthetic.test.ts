import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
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
const { createSession, initSessionStore, readEvents, resetSessionStoreForTests } = await import('../src/main/session/store.js');
const { resetCorrelationRegistryForTests } = await import('../src/main/session/correlation.js');
const { resetBlockedChatsForTests } = await import('../src/main/session/blocked-chats.js');
const { resetProviderToolReceiptsForTests } = await import('../src/main/mcp/provider-dispatch.js');
const {
  claimBrowserInput,
  completeBrowserDecision,
  configureInputDelivery,
  enqueueInput,
  requestBrowserDecision,
  resetInputForTests
} = await import('../src/main/session/input.js');
const { goalBackendFor, resetGoalStateForTests } = await import('../src/main/goal.js');
const { setBrowserPairingApprover, startBridge, stopBridge } = await import('../src/main/bridge.js');

const GEMINI_CID = 'gemini-e2e000011112222';
const EXT_ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';

let tmpDir = '';
let fixtureDir = '';
let port = 0;
let token = '';
const wokenUrls: string[] = [];

function req(method: string, route: string, opts: { body?: unknown; auth?: string | null } = {}) {
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  return new Promise<{ status: number; body: Record<string, unknown> }>((resolve, reject) => {
    const r = http.request(
      {
        host: '127.0.0.1',
        port,
        path: route,
        method,
        headers: {
          Origin: EXT_ORIGIN,
          ...(opts.auth === null ? {} : { Authorization: `Bearer ${opts.auth ?? token}` }),
          'x-extension-version': APP_VERSION,
          'x-extension-protocol': String(BRIDGE_PROTOCOL),
          'x-extension-browser': 'test-browser',
          'x-extension-provider': 'gemini',
          'x-extension-host': 'gemini',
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
    r.on('error', reject);
    if (payload !== undefined) r.write(payload);
    r.end();
  });
}

beforeAll(() => {
  process.env.CLF_BRIDGE_PORTS = '0';
});

afterAll(() => {
  delete process.env.CLF_BRIDGE_PORTS;
});

beforeEach(async () => {
  wokenUrls.length = 0;
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cos-gemini-e2e-'));
  fixtureDir = path.join(tmpDir, 'fixture-repo');
  await fs.mkdir(path.join(fixtureDir, 'src'), { recursive: true });
  await fs.mkdir(path.join(fixtureDir, 'test'), { recursive: true });
  await fs.writeFile(path.join(fixtureDir, 'package.json'), '{"name":"fixture-repo","private":true,"type":"commonjs"}\n', 'utf8');
  await fs.writeFile(
    path.join(fixtureDir, 'src', 'stats.cjs'),
    `'use strict';\nfunction median(values) {\n  if (!values.length) return null;\n  const sorted = [...values].sort((a, b) => a - b);\n  const mid = Math.floor(sorted.length / 2);\n  if (sorted.length % 2 === 1) return sorted[mid];\n  return sorted[mid - 1] + sorted[mid];\n}\nmodule.exports = { median };\n`,
    'utf8'
  );
  await fs.writeFile(
    path.join(fixtureDir, 'test', 'stats.test.cjs'),
    `'use strict';\nconst { it } = require('node:test');\nconst assert = require('node:assert/strict');\nconst { median } = require('../src/stats.cjs');\nit('even median', () => assert.equal(median([10, 2, 8, 4]), 6));\n`,
    'utf8'
  );

  initConfigPath(path.join(tmpDir, 'config.json'));
  const cfg = defaultConfig();
  cfg.roots = [{ name: 'fixture-repo', path: fixtureDir }];
  cfg.readOnly = false;
  cfg.capabilities = { ...DEFAULT_CAPABILITIES, read: true, search: true, edit: true, create: true, command: false };
  cfg.goal.backend = 'gemini';
  cfg.goal.loopBackend = 'gemini';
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
  initSessionStore(tmpDir);

  configureInputDelivery({
    applyAutomation: async () => {},
    changed: () => {},
    wakeDecision: async (entry) => {
      const marker = `cos-input=${encodeURIComponent(entry.id)}`;
      wokenUrls.push(
        entry.provider === 'gemini'
          ? `https://gemini.google.com/app?${marker}#${marker}`
          : `https://chatgpt.com/?temporary-chat=true&${marker}#${marker}`
      );
    }
  });

  setBrowserPairingApprover(async () => true);
  port = (await startBridge())!;
  const pair = await req('POST', '/pair', { auth: null, body: {} });
  token = String(pair.body.token);
});

afterEach(async () => {
  setBrowserPairingApprover(null);
  configureInputDelivery({ applyAutomation: async () => {}, changed: () => {} });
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

describe('Gemini synthetic end-to-end (2 autonomous turns + Gemini helper + reload recovery)', () => {
  it('reproduces bug, reads, patches, verifies with node --test, runs Gemini-only helper twice, and suppresses duplicate patch on replay', async () => {
    // 0. Prove the bug is real before Gemini runs.
    let initiallyFailed = false;
    try {
      execFileSync(process.execPath, ['--test', path.join(fixtureDir, 'test', 'stats.test.cjs')], { stdio: 'pipe' });
    } catch {
      initiallyFailed = true;
    }
    expect(initiallyFailed).toBe(true);

    // 1. Create Gemini executor session and enqueue Turn 1 task.
    const session = await createSession({
      reservedId: 'gemini-e2e-s1',
      conversationId: GEMINI_CID,
      provider: 'gemini',
      origin: { kind: 'desktop', fromSessionId: null, agentId: null, task: '' }
    });
    const input1 = randomUUID();
    await enqueueInput({
      id: input1,
      sessionId: session.id,
      projectId: null,
      mode: 'auto',
      text: 'find and fix one proven bug in this copy; run a relevant test',
      dueAt: Date.now(),
      model: null,
      reasoningEffort: null,
      provider: 'gemini'
    });

    // Bridge /activity advertises nextInputId & gemini Goal backend without ChatGPT.
    const act1 = await req('GET', `/activity?conversationId=${GEMINI_CID}`);
    expect(act1.status).toBe(200);
    expect(act1.body.nextInputId).toBe(input1);
    expect((act1.body.goal as { backend: string; model: string }).backend).toBe('gemini');
    expect((act1.body.goal as { backend: string; model: string }).model).toBe('Gemini Web');

    const owner = 'gem-tab-e2e-1';
    const claim1 = await req('POST', '/input/claim', {
      body: { id: input1, owner, conversationId: GEMINI_CID, provider: 'gemini' }
    });
    expect(claim1.status).toBe(200);
    expect((claim1.body.input as { id: string }).id).toBe(input1);

    // Turn 1 starts via /events.
    expect((await req('POST', '/events', {
      body: { conversationId: GEMINI_CID, events: [{ kind: 'turn_start', turnId: 'r_e2e_turn_1', time: Date.now() }] }
    })).status).toBe(200);

    // Tool call 1: read buggy file via native kernel dispatch.
    const readRes = await req('POST', '/provider-tool/step', {
      body: {
        action: 'dispatch',
        conversationId: GEMINI_CID,
        inputId: input1,
        turnId: 'r_e2e_turn_1',
        owner,
        callId: 'call_e2e_read',
        surface: 'core',
        tool: 'read',
        args: { paths: ['/fixture-repo/src/stats.cjs'] }
      }
    });
    expect(readRes.status).toBe(200);
    expect(JSON.stringify(readRes.body.result)).toContain('sorted[mid - 1] + sorted[mid]');

    // Tool call 2: apply_patch fixes the real bug.
    const patch = '*** Begin Patch\n*** Update File: /fixture-repo/src/stats.cjs\n@@\n-  return sorted[mid - 1] + sorted[mid];\n+  return (sorted[mid - 1] + sorted[mid]) / 2;\n*** End Patch\n';
    const patchRes = await req('POST', '/provider-tool/step', {
      body: {
        action: 'dispatch',
        conversationId: GEMINI_CID,
        inputId: input1,
        turnId: 'r_e2e_turn_1',
        owner,
        callId: 'call_e2e_patch',
        surface: 'core',
        tool: 'apply_patch',
        args: { patch }
      }
    });
    expect(patchRes.status).toBe(200);
    expect((patchRes.body.result as { isError?: boolean }).isError).not.toBe(true);

    // Simulate reload recovery: recover returns saved completed patch without re-executing.
    const recovered = await req('POST', '/provider-tool/step', {
      body: {
        action: 'recover',
        conversationId: GEMINI_CID,
        inputId: input1,
        turnId: 'r_e2e_turn_1',
        owner,
        callId: 'call_e2e_patch'
      }
    });
    expect(recovered.status).toBe(200);
    expect(recovered.body.status).toBe('completed');

    // Duplicate patch dispatch replays exact stored receipt (zero double write).
    const replay = await req('POST', '/provider-tool/step', {
      body: {
        action: 'dispatch',
        conversationId: GEMINI_CID,
        inputId: input1,
        turnId: 'r_e2e_turn_1',
        owner,
        callId: 'call_e2e_patch',
        surface: 'core',
        tool: 'apply_patch',
        args: { patch }
      }
    });
    expect(replay.status).toBe(200);
    expect(replay.body.replayed).toBe(true);
    expect(replay.body.requestId).toBe(patchRes.body.requestId);

    // Independent verification: assert patched content and run the real node --test suite.
    const patchedSrc = await fs.readFile(path.join(fixtureDir, 'src', 'stats.cjs'), 'utf8');
    expect(patchedSrc).toContain('(sorted[mid - 1] + sorted[mid]) / 2');
    try {
      execFileSync(process.execPath, ['--test', path.join(fixtureDir, 'test', 'stats.test.cjs')], { stdio: 'pipe', encoding: 'utf8' });
    } catch (e) {
      const err = e as { stdout?: string; stderr?: string; message?: string };
      throw new Error(`node --test failed after patch:\nSTDOUT:\n${err.stdout}\nSTDERR:\n${err.stderr}\nMSG:${err.message}`);
    }

    // Finish Turn 1.
    expect((await req('POST', '/events', {
      body: {
        conversationId: GEMINI_CID,
        events: [
          { kind: 'assistant_message', turnId: 'r_e2e_turn_1', messageId: 'm1', text: 'Patched median bug.', state: 'final', final: true, time: Date.now() },
          { kind: 'turn_end', turnId: 'r_e2e_turn_1', outcome: 'completed', time: Date.now() }
        ]
      }
    })).status).toBe(200);
    expect((await req('POST', '/input/ack', {
      body: { id: input1, owner, conversationId: GEMINI_CID }
    })).status).toBe(200);

    // 2. Native COS Goal helper #1 routes strictly to ordinary Gemini Web (never ChatGPT).
    expect(goalBackendFor('goal', GEMINI_CID)).toBe('gemini');
    const ac1 = new AbortController();
    const helper1Promise = requestBrowserDecision('Check if verified', ac1.signal, {
      provider: 'gemini',
      sourceSessionId: session.id,
      conversationId: null,
      lifetime: 'temporary-planner',
      model: null,
      reasoningEffort: null
    });
    await vi.waitFor(() => expect(wokenUrls).toHaveLength(1));
    expect(wokenUrls[0]).toMatch(/^https:\/\/gemini\.google\.com\/app\?cos-input=/);
    expect(wokenUrls[0]).not.toContain('chatgpt.com');
    expect(wokenUrls[0]).not.toContain('temporary-chat');

    const helper1Id = new URL(wokenUrls[0]!).searchParams.get('cos-input')!;
    const h1Claim = await claimBrowserInput(helper1Id, 'gem-helper-1', null);
    expect(h1Claim).not.toBeNull();
    expect(await completeBrowserDecision(helper1Id, 'gem-helper-1', '{"action":"continue","reply":"Re-read stats.cjs to confirm diff"}', 'gemini-helper00001')).toBe(true);
    expect(await helper1Promise).toContain('continue');

    // 3. Autonomous Turn 2 executes from helper continuation.
    const input2 = randomUUID();
    await new Promise(r => setTimeout(r, 15));
    await enqueueInput({
      id: input2,
      sessionId: session.id,
      projectId: null,
      mode: 'auto',
      text: 'Re-read stats.cjs to confirm diff',
      dueAt: Date.now(),
      model: null,
      reasoningEffort: null,
      provider: 'gemini'
    });
    const act2 = await req('GET', `/activity?conversationId=${GEMINI_CID}`);
    expect(act2.body.nextInputId).toBe(input2);

    const claim2 = await req('POST', '/input/claim', {
      body: { id: input2, owner, conversationId: GEMINI_CID, provider: 'gemini' }
    });
    expect((claim2.body.input as { id: string }).id).toBe(input2);
    await req('POST', '/events', {
      body: { conversationId: GEMINI_CID, events: [{ kind: 'turn_start', turnId: 'r_e2e_turn_2', time: Date.now() }] }
    });
    const reread = await req('POST', '/provider-tool/step', {
      body: {
        action: 'dispatch',
        conversationId: GEMINI_CID,
        inputId: input2,
        turnId: 'r_e2e_turn_2',
        owner,
        callId: 'call_e2e_reread',
        surface: 'core',
        tool: 'read',
        args: { paths: ['/fixture-repo/src/stats.cjs'] }
      }
    });
    expect(reread.status).toBe(200);
    expect(JSON.stringify(reread.body.result)).toContain('(sorted[mid - 1] + sorted[mid]) / 2');
    await req('POST', '/events', {
      body: {
        conversationId: GEMINI_CID,
        events: [
          { kind: 'assistant_message', turnId: 'r_e2e_turn_2', messageId: 'm2', text: 'Verified fix in stats.cjs.', state: 'final', final: true, time: Date.now() },
          { kind: 'turn_end', turnId: 'r_e2e_turn_2', outcome: 'completed', time: Date.now() }
        ]
      }
    });

    // 4. Native COS Goal helper #2 confirms STOP — still zero ChatGPT URLs.
    const ac2 = new AbortController();
    const helper2Promise = requestBrowserDecision('Final check', ac2.signal, {
      provider: 'gemini',
      sourceSessionId: session.id,
      conversationId: null,
      lifetime: 'temporary-planner',
      model: null,
      reasoningEffort: null
    });
    await vi.waitFor(() => expect(wokenUrls).toHaveLength(2));
    expect(wokenUrls[1]).toMatch(/^https:\/\/gemini\.google\.com\/app\?cos-input=/);
    expect(wokenUrls.every(u => !u.includes('chatgpt.com'))).toBe(true);

    const helper2Id = new URL(wokenUrls[1]!).searchParams.get('cos-input')!;
    await claimBrowserInput(helper2Id, 'gem-helper-2', null);
    expect(await completeBrowserDecision(helper2Id, 'gem-helper-2', '{"action":"stop","reply":"Verified."}', 'gemini-helper00002')).toBe(true);
    expect(await helper2Promise).toContain('stop');

    const events = await readEvents(session.id);
    expect(events.filter(e => e.kind === 'tool_call').map(e => e.call.tool)).toEqual(['read', 'apply_patch', 'read']);
  });
});
