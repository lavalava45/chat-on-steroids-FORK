import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultConfig, initConfigPath, saveConfig } from '../src/main/config.js';
import { initDurableStore, readDurable, writeDurableNow } from '../src/main/durable.js';
import { DEFAULT_CAPABILITIES, type Capabilities } from '../src/shared/types.js';
import { appendEvent, createSession, initSessionStore, readEvents, rebindSession, resetSessionStoreForTests } from '../src/main/session/store.js';
import { resetCorrelationRegistryForTests } from '../src/main/session/correlation.js';
import {
  dispatchProviderTool,
  recoverProviderToolResult,
  resetProviderToolReceiptsForTests,
  type ProviderToolAuthority
} from '../src/main/mcp/provider-dispatch.js';
import type { ToolContext } from '../src/main/mcp/kernel.js';

const GEMINI_CID = 'gemini-c8e5214e85ee3824';
const INPUT_ID = '11111111-1111-4111-8111-111111111111';
const TURN_ID = 'r_abcdef1234567890';
const OWNER = 'tab-owner-1';

let tmpDir = '';
let projectDir = '';
let sessionId = '';
let caps: Capabilities = { ...DEFAULT_CAPABILITIES };
let exposedCaps: Capabilities | undefined;
let readOnly = false;

function authority(overrides: Partial<ProviderToolAuthority> = {}): ProviderToolAuthority {
  return {
    provider: 'gemini',
    sessionId,
    conversationId: GEMINI_CID,
    inputId: INPUT_ID,
    turnId: TURN_ID,
    owner: OWNER,
    isDecisionChat: false,
    isTemporaryPlanner: false,
    isBlocked: false,
    isCurrent: () => true,
    ...overrides
  };
}

function makeToolContext(): ToolContext {
  return {
    roots: [{ name: 'proj', path: projectDir }],
    caps: { ...caps },
    ...(exposedCaps ? { exposedCaps: { ...exposedCaps } } : {}),
    readOnly
  };
}

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cos-provider-dispatch-'));
  projectDir = path.join(tmpDir, 'project');
  await fs.mkdir(projectDir, { recursive: true });
  await fs.writeFile(path.join(projectDir, 'hello.txt'), 'line one\nline two\n', 'utf8');

  // Create a real small PNG so view_image exercises full image MCP result preservation.
  const png = await sharp({
    create: { width: 8, height: 8, channels: 4, background: { r: 20, g: 140, b: 220, alpha: 1 } }
  }).png().toBuffer();
  await fs.writeFile(path.join(projectDir, 'pixel.png'), png);

  initConfigPath(path.join(tmpDir, 'config.json'));
  const cfg = defaultConfig();
  cfg.roots = [{ name: 'proj', path: projectDir }];
  cfg.readOnly = false;
  cfg.capabilities = { ...DEFAULT_CAPABILITIES, read: true, search: true, edit: true, create: true, command: false };
  await saveConfig(cfg);
  caps = { ...cfg.capabilities };
  exposedCaps = undefined;
  readOnly = false;

  initDurableStore(tmpDir);
  resetCorrelationRegistryForTests();
  resetSessionStoreForTests();
  resetProviderToolReceiptsForTests();
  initSessionStore(tmpDir);

  const session = await createSession({
    reservedId: 'gemini-sess-0001',
    conversationId: GEMINI_CID,
    provider: 'gemini',
    origin: { kind: 'desktop', fromSessionId: null, agentId: null, task: '' }
  });
  sessionId = session.id;
});

afterEach(async () => {
  resetProviderToolReceiptsForTests();
  resetCorrelationRegistryForTests();
  resetSessionStoreForTests();
  await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
});

describe('provider-dispatch over native kernel.ts', () => {
  it('executes native read through kernel dispatch and records canonical tool_call', async () => {
    const out = await dispatchProviderTool(
      authority(),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_read_1' },
      { contextFactory: makeToolContext }
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.replayed).toBe(false);
    expect(out.result.isError).not.toBe(true);
    const text = out.result.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('\n');
    expect(text).toContain('line one');
    expect(text).toContain('line two');
    expect(out.requestId.startsWith('gw_')).toBe(true);

    const events = await readEvents(sessionId);
    expect(events.some(e => e.kind === 'tool_call' && e.call.tool === 'read')).toBe(true);
  });

  it('preserves MCP image content blocks from view_image without truncation', async () => {
    const out = await dispatchProviderTool(
      authority(),
      { surface: 'core', tool: 'view_image', args: { path: '/proj/pixel.png' }, callId: 'call_img_1' },
      { contextFactory: makeToolContext }
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.isError).not.toBe(true);
    const img = out.result.content.find(b => b.type === 'image');
    expect(img).toBeDefined();
    if (img && img.type === 'image') {
      expect(img.mimeType).toMatch(/^image\//);
      expect(img.data.length).toBeGreaterThan(16);
    }

    // Recovery must also preserve the image block intact.
    const rec = await recoverProviderToolResult(authority(), 'call_img_1');
    expect(rec.status).toBe('completed');
    if (rec.status === 'completed') {
      expect(rec.result.content.some(b => b.type === 'image')).toBe(true);
    }
  });

  it('does not impose an arbitrary 32k cap on tool output', async () => {
    const big = 'A'.repeat(48_000);
    await fs.writeFile(path.join(projectDir, 'large.txt'), big, 'utf8');
    const out = await dispatchProviderTool(
      authority(),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/large.txt'] }, callId: 'call_big_1' },
      { contextFactory: makeToolContext }
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const text = out.result.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('\n');
    expect(text.length).toBeGreaterThan(40_000);
  });

  it('replays saved durable result on duplicate callId even after in-memory reset without re-executing mutation', async () => {
    const patch = '*** Begin Patch\n*** Update File: /proj/hello.txt\n@@\n-line one\n+LINE ONE\n*** End Patch\n';
    const first = await dispatchProviderTool(
      authority(),
      { surface: 'core', tool: 'apply_patch', args: { patch }, callId: 'call_patch_1' },
      { contextFactory: makeToolContext }
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.result.isError).not.toBe(true);
    expect(await fs.readFile(path.join(projectDir, 'hello.txt'), 'utf8')).toBe('LINE ONE\nline two\n');

    // Overwrite file externally to prove replay returns stored receipt instead of re-applying patch.
    await fs.writeFile(path.join(projectDir, 'hello.txt'), 'EXTERNAL CHANGE\n', 'utf8');
    resetProviderToolReceiptsForTests();

    const second = await dispatchProviderTool(
      authority(),
      { surface: 'core', tool: 'apply_patch', args: { patch }, callId: 'call_patch_1' },
      { contextFactory: makeToolContext }
    );
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.replayed).toBe(true);
    expect(second.requestId).toBe(first.requestId);
    expect(await fs.readFile(path.join(projectDir, 'hello.txt'), 'utf8')).toBe('EXTERNAL CHANGE\n');
  });

  it('refuses reusing the same callId with different tool or arguments', async () => {
    const first = await dispatchProviderTool(
      authority(),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_reuse_1' },
      { contextFactory: makeToolContext }
    );
    expect(first.ok).toBe(true);

    const mismatch = await dispatchProviderTool(
      authority(),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/pixel.png'] }, callId: 'call_reuse_1' },
      { contextFactory: makeToolContext }
    );
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.code).toBe('call_id_reused_mismatch');
  });

  it('refuses to re-execute an uncertain reserved mutation left behind after crash', async () => {
    const patch = '*** Begin Patch\n*** Update File: /proj/hello.txt\n@@\n-line one\n+PATCHED\n*** End Patch\n';
    const fingerprint = createHash('sha256')
      .update(`core\0apply_patch\0${JSON.stringify({ patch })}`)
      .digest('hex');
    const existing = (await readDurable<Record<string, unknown>>('provider-tool-receipts')) ?? { version: 1, entries: {} };
    const key = `${sessionId}:${GEMINI_CID}:${TURN_ID}:call_uncertain_1`;
    await writeDurableNow('provider-tool-receipts', {
      version: 1,
      entries: {
        ...((existing as { entries?: Record<string, unknown> }).entries ?? {}),
        [key]: {
          status: 'reserved',
          fingerprint,
          requestId: 'gw_crashed',
          surface: 'core',
          tool: 'apply_patch',
          reservedAt: Date.now()
        }
      }
    });
    resetProviderToolReceiptsForTests();

    const retry = await dispatchProviderTool(
      authority(),
      { surface: 'core', tool: 'apply_patch', args: { patch }, callId: 'call_uncertain_1' },
      { contextFactory: makeToolContext }
    );
    expect(retry.ok).toBe(false);
    if (!retry.ok) expect(retry.code).toBe('operation_uncertain');
    // File MUST remain untouched.
    expect(await fs.readFile(path.join(projectDir, 'hello.txt'), 'utf8')).toBe('line one\nline two\n');

    const mismatch = await dispatchProviderTool(
      authority(),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_uncertain_1' },
      { contextFactory: makeToolContext }
    );
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.code).toBe('call_id_reused_mismatch');

    const rec = await recoverProviderToolResult(authority(), 'call_uncertain_1');
    expect(rec.status).toBe('uncertain');
  });

  it('enforces read-only mode through native kernel guards (fresh and monotonic)', async () => {
    readOnly = true;
    caps = { ...caps, edit: false, create: false };
    const patch = '*** Begin Patch\n*** Update File: /proj/hello.txt\n@@\n-line one\n+BLOCKED\n*** End Patch\n';
    // Fresh read-only surface omits write tools completely.
    const fresh = await dispatchProviderTool(
      authority(),
      { surface: 'core', tool: 'apply_patch', args: { patch }, callId: 'call_ro_fresh' },
      { contextFactory: makeToolContext }
    );
    // A terminal refusal is delivered as an MCP error result and is recoverable;
    // transport success must never be mistaken for permission to mutate.
    expect(fresh.ok).toBe(true);
    if (!fresh.ok) return;
    expect(fresh.result.isError).toBe(true);
    expect(fresh.result.content).toEqual([{ type: 'text', text: expect.stringContaining('No tool was executed.') }]);
    expect(await fs.readFile(path.join(projectDir, 'hello.txt'), 'utf8')).toBe('line one\nline two\n');
    expect(await recoverProviderToolResult(authority(), 'call_ro_fresh')).toMatchObject({ status: 'completed', result: fresh.result });

    // Monotonic surface keeps apply_patch exposed while live guard refuses it with TOOL_DISABLED.
    exposedCaps = { ...caps, edit: true, create: true };
    const monotonic = await dispatchProviderTool(
      authority(),
      { surface: 'core', tool: 'apply_patch', args: { patch }, callId: 'call_ro_mono' },
      { contextFactory: makeToolContext }
    );
    expect(monotonic.ok).toBe(true);
    if (!monotonic.ok) return;
    expect(monotonic.result.isError).toBe(true);
    const text = monotonic.result.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('\n');
    expect(text).toContain('TOOL_DISABLED');
    expect(await fs.readFile(path.join(projectDir, 'hello.txt'), 'utf8')).toBe('line one\nline two\n');
  });

  it('fails closed on corrupt or null durable receipt ledger without overwriting disk', async () => {
    const ledgerPath = path.join(tmpDir, 'state', 'provider-tool-receipts.json');
    await fs.mkdir(path.dirname(ledgerPath), { recursive: true });
    await fs.writeFile(ledgerPath, '{corrupt json', 'utf8');
    resetProviderToolReceiptsForTests();

    const patch = '*** Begin Patch\n*** Update File: /proj/hello.txt\n@@\n-line one\n+NEVER\n*** End Patch\n';
    const out = await dispatchProviderTool(
      authority(),
      { surface: 'core', tool: 'apply_patch', args: { patch }, callId: 'call_corrupt_1' },
      { contextFactory: makeToolContext }
    );
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.code).toBe('receipt_ledger_corrupt');
    expect(await fs.readFile(ledgerPath, 'utf8')).toBe('{corrupt json');
    expect(await fs.readFile(path.join(projectDir, 'hello.txt'), 'utf8')).toBe('line one\nline two\n');

    const rec = await recoverProviderToolResult(authority(), 'call_corrupt_1');
    expect(rec.status).toBe('corrupt');

    await fs.writeFile(ledgerPath, 'null', 'utf8');
    resetProviderToolReceiptsForTests();
    const nullOut = await dispatchProviderTool(
      authority(),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_null_1' },
      { contextFactory: makeToolContext }
    );
    expect(nullOut.ok).toBe(false);
    if (!nullOut.ok) expect(nullOut.code).toBe('receipt_ledger_corrupt');
    expect(await fs.readFile(ledgerPath, 'utf8')).toBe('null');
  });

  it('serializes concurrent initial loads so duplicate callId executes strictly once', async () => {
    const patch = '*** Begin Patch\n*** Update File: /proj/hello.txt\n@@\n-line one\n+ONCE\n*** End Patch\n';
    // Seed a valid empty ledger on disk, then reset memory cache before concurrent dispatch.
    await writeDurableNow('provider-tool-receipts', { version: 1, entries: {} });
    resetProviderToolReceiptsForTests();

    const [a, b] = await Promise.all([
      dispatchProviderTool(
        authority(),
        { surface: 'core', tool: 'apply_patch', args: { patch }, callId: 'call_cold_race_1' },
        { contextFactory: makeToolContext }
      ),
      dispatchProviderTool(
        authority(),
        { surface: 'core', tool: 'apply_patch', args: { patch }, callId: 'call_cold_race_1' },
        { contextFactory: makeToolContext }
      )
    ]);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.requestId).toBe(b.requestId);
    expect([a.replayed, b.replayed].sort()).toEqual([false, true]);
    expect(await fs.readFile(path.join(projectDir, 'hello.txt'), 'utf8')).toBe('ONCE\nline two\n');
  });

  it('fences pruned old turns with receipt_pruned and refuses eviction of reserved/active entries', async () => {
    const tOld = 1_000;
    const tNew = 2_000;
    const first = await dispatchProviderTool(
      authority({ turnId: 'r_old_turn_1', turnStartedAt: tOld }),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_old_1' },
      { contextFactory: makeToolContext, maxReceipts: 2 }
    );
    expect(first.ok).toBe(true);
    const second = await dispatchProviderTool(
      authority({ turnId: 'r_old_turn_1', turnStartedAt: tOld }),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_old_2' },
      { contextFactory: makeToolContext, maxReceipts: 2 }
    );
    expect(second.ok).toBe(true);

    // A newer turn triggers monotonic eviction of the completed older turn.
    const third = await dispatchProviderTool(
      authority({ turnId: 'r_new_turn_2', turnStartedAt: tNew }),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_new_1' },
      { contextFactory: makeToolContext, maxReceipts: 2 }
    );
    expect(third.ok).toBe(true);

    // Replaying a missing callId from the evicted older turn MUST fail closed (never re-execute).
    const replayedOld = await dispatchProviderTool(
      authority({ turnId: 'r_old_turn_1', turnStartedAt: tOld }),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_old_1' },
      { contextFactory: makeToolContext, maxReceipts: 2 }
    );
    expect(replayedOld.ok).toBe(false);
    if (!replayedOld.ok) expect(replayedOld.code).toBe('receipt_pruned');

    const recOld = await recoverProviderToolResult(
      authority({ turnId: 'r_old_turn_1', turnStartedAt: tOld }),
      'call_old_1'
    );
    expect(recOld.status).toBe('pruned');

    // Filling remaining capacity on the SAME active turn must fail closed with receipt_ledger_full.
    const fourth = await dispatchProviderTool(
      authority({ turnId: 'r_new_turn_2', turnStartedAt: tNew }),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_new_2' },
      { contextFactory: makeToolContext, maxReceipts: 2 }
    );
    expect(fourth.ok).toBe(true);
    const overflow = await dispatchProviderTool(
      authority({ turnId: 'r_new_turn_2', turnStartedAt: tNew }),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_new_3' },
      { contextFactory: makeToolContext, maxReceipts: 2 }
    );
    expect(overflow.ok).toBe(false);
    if (!overflow.ok) expect(overflow.code).toBe('receipt_ledger_full');
  });

  it('does not start a mutation if the exact active turn ends while reserving the receipt', async () => {
    await appendEvent(sessionId, {kind:'turn_start',source:'extension',turnId:TURN_ID,time:Date.now()});
    const patch='*** Begin Patch\n*** Update File: /proj/hello.txt\n@@\n-line one\n+MUST NOT CHANGE\n*** End Patch\n';
    let writes=0;
    const result=await dispatchProviderTool(authority({requireActiveTurn:true}),{
      surface:'core',tool:'apply_patch',args:{patch},callId:'call_terminal_during_reserve'
    },{contextFactory:makeToolContext,persistFn:async(name,value)=>{
      if(++writes===1)await appendEvent(sessionId,{kind:'turn_end',source:'extension',turnId:TURN_ID,outcome:'completed',time:Date.now()});
      await writeDurableNow(name,value);
    }});
    expect(await fs.readFile(path.join(projectDir,'hello.txt'),'utf8')).toBe('line one\nline two\n');
    expect(result.ok).toBe(false);
  });

  it('does not start a stale mutation if the session rebinds while saving the reservation', async () => {
    await appendEvent(sessionId,{kind:'turn_start',source:'extension',turnId:TURN_ID,time:Date.now()});
    const patch='*** Begin Patch\n*** Update File: /proj/hello.txt\n@@\n-line one\n+WRONG CHAT\n*** End Patch\n';
    let writes=0;
    const result=await dispatchProviderTool(authority({requireActiveTurn:true}),{
      surface:'core',tool:'apply_patch',args:{patch},callId:'call_rebind_during_reserve'
    },{contextFactory:makeToolContext,persistFn:async(name,value)=>{
      if(++writes===1)expect(await rebindSession(sessionId,GEMINI_CID,'gemini-deadbeef12345678')).toBe(true);
      await writeDurableNow(name,value);
    }});
    expect(await fs.readFile(path.join(projectDir,'hello.txt'),'utf8')).toBe('line one\nline two\n');
    expect(result).toMatchObject({ok:false,code:'identity_mismatch'});
  });

  it('checks session.activeTurnId when requireActiveTurn is true', async () => {
    const missing = await dispatchProviderTool(
      authority({ requireActiveTurn: true }),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_no_turn' },
      { contextFactory: makeToolContext }
    );
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.code).toBe('turn_not_active');

    await appendEvent(sessionId, { kind: 'turn_start', source: 'extension', turnId: 'r_other_active', time: Date.now() });
    const mismatch = await dispatchProviderTool(
      authority({ requireActiveTurn: true }),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_bad_turn' },
      { contextFactory: makeToolContext }
    );
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.code).toBe('turn_mismatch');
  });

  it('binds receipts to (session, conversation, turn, callId) independent of inputId and rejects older input or other owner', async () => {
    const patch = '*** Begin Patch\n*** Update File: /proj/hello.txt\n@@\n-line one\n+BOUND\n*** End Patch\n';
    const first = await dispatchProviderTool(
      authority({ inputId: '22222222-2222-4222-8222-222222222222', owner: 'tab-A' }),
      { surface: 'core', tool: 'apply_patch', args: { patch }, callId: 'call_bind_1' },
      { contextFactory: makeToolContext }
    );
    expect(first.ok).toBe(true);
    expect(await fs.readFile(path.join(projectDir, 'hello.txt'), 'utf8')).toBe('BOUND\nline two\n');

    // Replaying the same (turnId, callId) with an older sent inputId MUST fail closed (never form a new key).
    const oldInputReplay = await dispatchProviderTool(
      authority({ inputId: '11111111-1111-4111-8111-111111111111', owner: 'tab-A' }),
      { surface: 'core', tool: 'apply_patch', args: { patch }, callId: 'call_bind_1' },
      { contextFactory: makeToolContext }
    );
    expect(oldInputReplay.ok).toBe(false);
    if (!oldInputReplay.ok) expect(oldInputReplay.code).toBe('input_mismatch');

    // Even a brand-new callId on the same turn from a different inputId or owner is refused.
    const oldInputNewCall = await dispatchProviderTool(
      authority({ inputId: '11111111-1111-4111-8111-111111111111', owner: 'tab-A' }),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_bind_2' },
      { contextFactory: makeToolContext }
    );
    expect(oldInputNewCall.ok).toBe(false);
    if (!oldInputNewCall.ok) expect(oldInputNewCall.code).toBe('input_mismatch');

    const wrongOwner = await dispatchProviderTool(
      authority({ inputId: '22222222-2222-4222-8222-222222222222', owner: 'tab-B' }),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_bind_1' },
      { contextFactory: makeToolContext }
    );
    expect(wrongOwner.ok).toBe(false);
    if (!wrongOwner.ok) expect(wrongOwner.code).toBe('input_mismatch');
  });

  it('protects competing active sessions from pruning and never rolls back peer receipts on persist failure', async () => {
    const peerCid = 'gemini-1111222233334444';
    const peer = await createSession({
      reservedId: 'gemini-peer-0002',
      conversationId: peerCid,
      provider: 'gemini',
      origin: { kind: 'desktop', fromSessionId: null, agentId: null, task: '' }
    });
    await appendEvent(peer.id, { kind: 'turn_start', source: 'extension', turnId: 'r_peer_active', time: 500 });
    await appendEvent(sessionId, { kind: 'turn_start', source: 'extension', turnId: 'r_main_active', time: 1_500 });

    const peerCall = await dispatchProviderTool(
      authority({ sessionId: peer.id, conversationId: peerCid, turnId: 'r_peer_active', turnStartedAt: 500 }),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_peer_1' },
      { contextFactory: makeToolContext, maxReceipts: 2 }
    );
    expect(peerCall.ok).toBe(true);

    const mainCall = await dispatchProviderTool(
      authority({ turnId: 'r_main_active', turnStartedAt: 1_500 }),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_main_1' },
      { contextFactory: makeToolContext, maxReceipts: 2 }
    );
    expect(mainCall.ok).toBe(true);

    // Ledger now holds 2 active turns across 2 sessions. A 3rd call must refuse eviction (receipt_ledger_full)
    // rather than deleting the competing active session's receipt.
    const overflow = await dispatchProviderTool(
      authority({ turnId: 'r_main_active', turnStartedAt: 1_500 }),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_main_2' },
      { contextFactory: makeToolContext, maxReceipts: 2 }
    );
    expect(overflow.ok).toBe(false);
    if (!overflow.ok) expect(overflow.code).toBe('receipt_ledger_full');

    // A persist failure on one caller must leave existing peer & main receipts intact.
    const failingWrite = async () => { throw new Error('disk full'); };
    const failed = await dispatchProviderTool(
      authority({ turnId: 'r_main_active', turnStartedAt: 1_500 }),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_main_fail' },
      { contextFactory: makeToolContext, maxReceipts: 10, persistFn: failingWrite }
    );
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.code).toBe('receipt_persist_failed');

    const peerRecovered = await recoverProviderToolResult(
      authority({ sessionId: peer.id, conversationId: peerCid, turnId: 'r_peer_active', turnStartedAt: 500 }),
      'call_peer_1'
    );
    expect(peerRecovered.status).toBe('completed');
    const mainRecovered = await recoverProviderToolResult(
      authority({ turnId: 'r_main_active', turnStartedAt: 1_500 }),
      'call_main_1'
    );
    expect(mainRecovered.status).toBe('completed');
  });

  it('refuses tool dispatch for decision chats, temporary planners, blocked chats, ChatGPT, and stopped turns', async () => {
    const decision = await dispatchProviderTool(
      authority({ isDecisionChat: true }),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_dec_1' },
      { contextFactory: makeToolContext }
    );
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.code).toBe('provider_tool_helper_forbidden');

    const temp = await dispatchProviderTool(
      authority({ isTemporaryPlanner: true }),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_tmp_1' },
      { contextFactory: makeToolContext }
    );
    expect(temp.ok).toBe(false);
    if (!temp.ok) expect(temp.code).toBe('provider_tool_helper_forbidden');

    const blocked = await dispatchProviderTool(
      authority({ isBlocked: true }),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_blk_1' },
      { contextFactory: makeToolContext }
    );
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.code).toBe('chat_blocked');

    const wrongProvider = await dispatchProviderTool(
      authority({ provider: 'chatgpt', conversationId: '6761f1a2-0c5e-4d3b-9a77-2f6c1d0e8b44' }),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_cg_1' },
      { contextFactory: makeToolContext }
    );
    expect(wrongProvider.ok).toBe(false);
    if (!wrongProvider.ok) expect(wrongProvider.code).toBe('provider_unsupported');

    const stopped = await dispatchProviderTool(
      authority({ isCurrent: () => false }),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_stop_1' },
      { contextFactory: makeToolContext }
    );
    expect(stopped.ok).toBe(false);
    if (!stopped.ok) expect(stopped.code).toBe('turn_stopped');

    const controller = new AbortController();
    controller.abort();
    const aborted = await dispatchProviderTool(
      authority({ signal: controller.signal }),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_abort_1' },
      { contextFactory: makeToolContext }
    );
    expect(aborted.ok).toBe(false);
    if (!aborted.ok) expect(aborted.code).toBe('turn_stopped');

    // Identity spoofing: session belongs to a different conversation.
    const spoofed = await dispatchProviderTool(
      authority({ conversationId: 'gemini-ffffffffffffffff' }),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_spoof_1' },
      { contextFactory: makeToolContext }
    );
    expect(spoofed.ok).toBe(false);
    if (!spoofed.ok) expect(spoofed.code).toBe('identity_mismatch');
  });

  it('rejects unknown tools and sandbox escapes', async () => {
    const unknown = await dispatchProviderTool(
      authority(),
      { surface: 'core', tool: 'does_not_exist', args: {}, callId: 'call_unk_1' },
      { contextFactory: makeToolContext }
    );
    expect(unknown.ok).toBe(true);
    if (!unknown.ok) return;
    expect(unknown.result.isError).toBe(true);
    expect(unknown.result.content).toEqual([{ type: 'text', text: expect.stringContaining('UNKNOWN_TOOL') }]);
    expect((await readEvents(sessionId)).filter(e => e.kind === 'tool_call')).toHaveLength(0);
    const changed = await dispatchProviderTool(authority(), { surface: 'core', tool: 'read', args: { paths: ['/proj/hello.txt'] }, callId: 'call_unk_1' }, { contextFactory: makeToolContext });
    expect(changed).toMatchObject({ ok: false, code: 'call_id_reused_mismatch' });

    const escape = await dispatchProviderTool(
      authority(),
      { surface: 'core', tool: 'read', args: { paths: ['/proj/../../outside.txt'] }, callId: 'call_esc_1' },
      { contextFactory: makeToolContext }
    );
    expect(escape.ok).toBe(true);
    if (!escape.ok) return;
    expect(escape.result.isError).toBe(true);
  });

  it('executes sequentially across duplicate concurrent requests without double-running', async () => {
    const patch = '*** Begin Patch\n*** Update File: /proj/hello.txt\n@@\n-line two\n+LINE TWO\n*** End Patch\n';
    const [a, b] = await Promise.all([
      dispatchProviderTool(
        authority(),
        { surface: 'core', tool: 'apply_patch', args: { patch }, callId: 'call_race_1' },
        { contextFactory: makeToolContext }
      ),
      dispatchProviderTool(
        authority(),
        { surface: 'core', tool: 'apply_patch', args: { patch }, callId: 'call_race_1' },
        { contextFactory: makeToolContext }
      )
    ]);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.requestId).toBe(b.requestId);
    expect([a.replayed, b.replayed].sort()).toEqual([false, true]);
    expect(await fs.readFile(path.join(projectDir, 'hello.txt'), 'utf8')).toBe('line one\nLINE TWO\n');
  });
});
