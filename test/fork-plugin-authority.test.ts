import { afterEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { makeTempDir, removeTempDir, faultGate } from './helpers.js';
import * as durable from '../src/main/durable.js';
import * as store from '../src/main/session/store.js';
import * as bridge from '../src/main/bridge.js';
import * as recorder from '../src/main/session/recorder.js';
import { setChatBlocked, resetBlockedChatsForTests } from '../src/main/session/blocked-chats.js';
import { Client } from '@modelcontextprotocol/client';
import { PluginManager } from '../src/main/plugins/manager.js';
import { bindHostStopCall, closeHostStopService, hostStopEnvironment } from '../src/main/plugins/host-stop.js';

afterEach(async () => { vi.restoreAllMocks(); await closeHostStopService(); });

describe('fork plugin durable authority', () => {
  it('does not dispatch an old Photoshop request into a newer turn of the same chat', async () => {
    const dir = await makeTempDir('clf-plugin-request-turn-');
    durable.initDurableStore(dir);
    const manager = new PluginManager();
    await manager.initialize(dir);
    const entry = path.join(dir, 'server.cjs');
    const tool = 'photoshop_guard_cycle_auto';
    await fs.writeFile(entry, `const readline=require('node:readline');readline.createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(m.id===undefined)return;const result=m.method==='initialize'?{protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'Fixture',version:'1'}}:m.method==='tools/list'?{tools:[{name:'${tool}',inputSchema:{type:'object'}}]}:m.method==='tools/call'?{content:[{type:'text',text:'ok'}]}:{};process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');});`);
    try {
      await manager.install({ source: { kind: 'command', command: process.execPath, args: [entry] } });
      const sessionId = 'session-aaaaaaaaaaaaa', conversationId = 'conversation-aaaaaaaaa';
      const active = { id: sessionId, conversationId, activeTurnId: 'turn-new', endedAt: null };
      vi.spyOn(store, 'findSessionByConversation').mockResolvedValue(active as never);
      vi.spyOn(store, 'getSession').mockResolvedValue(active as never);
      vi.spyOn(bridge, 'hostStopRequestedFor').mockReturnValue(false);
      vi.spyOn(bridge, 'sessionControlsFor').mockResolvedValue({ conversationId, activeTurnId: 'turn-new', blocked: '' } as never);
      vi.spyOn(recorder, 'liveRequestTurn').mockImplementation((_session, _chat, request) => request === 'old-request' ? 'turn-old' : 'turn-new');
      const upstream = vi.spyOn(Client.prototype, 'callTool');
      const result = await manager.call(tool, {}, undefined, undefined, conversationId, 'old-request');
      expect(result.isError).toBe(true);
      expect(upstream).not.toHaveBeenCalled();
      expect((await manager.call(tool, {}, undefined, undefined, conversationId, 'current-request')).isError).not.toBe(true);
      expect(upstream).toHaveBeenCalledOnce();
    } finally { await manager.close(); durable.resetDurableForTests(); await removeTempDir(dir); }
  });

  it('refuses Photoshop dispatch after durable Stop or Block even with exact current request proof', async () => {
    const dir = await makeTempDir('clf-plugin-durable-stop-block-');
    durable.initDurableStore(dir);
    store.initSessionStore(dir);
    const manager = new PluginManager();
    await manager.initialize(dir);
    const entry = path.join(dir, 'server.cjs');
    const tool = 'photoshop_guard_cycle_auto';
    await fs.writeFile(entry, `const readline=require('node:readline');readline.createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(m.id===undefined)return;const result=m.method==='initialize'?{protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'Fixture',version:'1'}}:m.method==='tools/list'?{tools:[{name:'${tool}',inputSchema:{type:'object'}}]}:m.method==='tools/call'?{content:[{type:'text',text:'ok'}]}:{};process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');});`);
    try {
      await manager.install({ source: { kind: 'command', command: process.execPath, args: [entry] } });
      const conversationId = 'conversation-durable-stop-block';
      const session = await store.createSession({ title: 'isolated authority fixture', conversationId });
      const turnId = 'turn-current';
      await store.appendEvent(session.id, { time: Date.now(), source: 'extension', kind: 'turn_start', turnId });
      // Only the browser evidence boundary is simulated; the Stop record and
      // Block registry, manager admission and MCP provider are real.
      vi.spyOn(recorder, 'liveRequestTurn').mockReturnValue(turnId);
      vi.spyOn(bridge, 'sessionControlsFor').mockResolvedValue({ conversationId, activeTurnId: turnId, blocked: '' } as never);
      const upstream = vi.spyOn(Client.prototype, 'callTool');
      const call = () => manager.call(tool, {}, undefined, undefined, conversationId, 'current-request');
      expect((await call()).isError).not.toBe(true);
      expect(upstream).toHaveBeenCalledOnce();
      upstream.mockClear();
      setChatBlocked(conversationId, true);
      await durable.flushDurable();
      expect(JSON.stringify(await call())).toContain('HOST_USER_STOP');
      expect(upstream).not.toHaveBeenCalled();
      setChatBlocked(conversationId, false);
      expect(await store.markHostStopRequestedTurn(session.id, conversationId, turnId)).toBe(true);
      await store.flushSessions();
      expect(JSON.stringify(await call())).toContain('HOST_USER_STOP');
      expect(upstream).not.toHaveBeenCalled();
    } finally {
      await manager.close();
      resetBlockedChatsForTests();
      store.resetSessionStoreForTests();
      store.unsetSessionRootForTests();
      await durable.flushDurable();
      durable.resetDurableForTests();
      await removeTempDir(dir);
    }
  });

  it('keeps the last accepted publication limits if an earlier overlapping write fails', async () => {
    const dir = await makeTempDir('clf-publication-race-');
    durable.initDurableStore(dir);
    const manager = new PluginManager();
    await manager.initialize(dir);
    const before = manager.snapshot().publicationLimits;
    const first = { maxTools: 12, schemaBytes: 8000 };
    const second = { maxTools: 22, schemaBytes: 16000 };
    const gate = faultGate();
    const rename = fs.rename.bind(fs);
    let failed = false;
    const spy = vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      if (!failed && path.basename(String(to)) === 'plugin-publication-limits.json') {
        failed = true; await gate.hold(); throw new Error('injected publication write failure');
      }
      return rename(from, to);
    });
    const a = manager.configurePublicationLimits(first).then(() => 'accepted', () => 'refused');
    let b: ReturnType<PluginManager['configurePublicationLimits']> | undefined;
    try {
      await gate.entered;
      b = manager.configurePublicationLimits(second);
      const pending = manager.snapshot().publicationLimits;
      gate.release();
      expect(await a).toBe('refused');
      expect((await b).publicationLimits).toEqual(second);
      expect(manager.snapshot().publicationLimits).toEqual(second);
      expect(await durable.readDurable('plugin-publication-limits')).toEqual(second);
      expect(pending).toEqual(before);
    } finally {
      gate.release(); await Promise.allSettled([a, b]); spy.mockRestore();
      await manager.close(); durable.resetDurableForTests(); await removeTempDir(dir);
    }
  });

  it('does not persist a rejected publication limit through a later durable retry', async () => {
    const dir = await makeTempDir('clf-publication-retry-');
    durable.initDurableStore(dir);
    const manager = new PluginManager();
    await manager.initialize(dir);
    const before = manager.snapshot().publicationLimits;
    const rename = fs.rename.bind(fs);
    let failed = false;
    const spy = vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      if (!failed && path.basename(String(to)) === 'plugin-publication-limits.json') {
        failed = true; throw new Error('injected publication write failure');
      }
      return rename(from, to);
    });
    try {
      await expect(manager.configurePublicationLimits({ maxTools: 12, schemaBytes: 8000 })).rejects.toThrow();
      expect(manager.snapshot().publicationLimits).toEqual(before);
      spy.mockRestore(); await durable.flushDurable();
      expect(await durable.readDurable('plugin-publication-limits')).toEqual(before);
    } finally { spy.mockRestore(); await manager.close(); durable.resetDurableForTests(); await removeTempDir(dir); }
  });

  it.each(['turn', 'stop', 'departed'] as const)('refuses stale Photoshop authority when %s changes during control lookup', async change => {
    const owner = { sessionId: 'session-aaaaaaaaaaaaa', conversationId: 'conversation-aaaaaaaaa', turnId: 'turn-aaaaaa' };
    const live = { ...owner, activeTurnId: owner.turnId, endedAt: null };
    let current: Record<string, unknown> = live;
    vi.spyOn(store, 'getSession').mockImplementation(async () => ({ ...current } as never));
    vi.spyOn(bridge, 'hostStopRequestedFor').mockReturnValue(false);
    vi.spyOn(bridge, 'sessionControlsFor').mockImplementation(async () => {
      current = change === 'turn' ? { ...live, activeTurnId: 'turn-new' }
        : change === 'stop' ? { ...live, hostStopRequestedTurn: { conversationId: owner.conversationId, turnId: owner.turnId } }
          : { ...live, browserRecoveryDismissedAt: Date.now() };
      return { ...owner, activeTurnId: owner.turnId, blocked: '' } as never;
    });
    const env = await hostStopEnvironment();
    const lease = bindHostStopCall(owner);
    try {
      const res = await fetch(env.COS_HOST_STOP_ENDPOINT, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ protocol: 'cos.stop.v1', nonce: 'test-nonce-1234567890', callToken: lease.token }) });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ state: change === 'stop' ? 'stop_requested' : 'unknown' });
    } finally { lease.release(); }
  });
});
