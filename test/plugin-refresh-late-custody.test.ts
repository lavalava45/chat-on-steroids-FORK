import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { initDurableStore, resetDurableForTests, readDurable } from '../src/main/durable.js';
import { claimPluginRefresh, completePluginRefresh, failPluginRefresh, pendingPluginRefreshes, publishPluginSurface, rearmPluginRefresh, requestPluginRefreshes, resetPluginRefreshForTests, setPluginRefreshTunnelGraceForTests, unpublishPluginSurface } from '../src/main/plugin-refresh.js';
import { APP_VERSION } from '../src/main/version.js';
import { getLog } from '../src/main/logger.js';
import { makeTempDir, removeTempDir } from './helpers.js';
const name = 'Chat On Steroids Plugins', appId = 'asdk_app_deferred_fixture';
const a = [{ name: 'fixture', description: 'A', inputSchema: { type: 'object' } }];
const b = [{ ...a[0]!, description: 'B' }];
let directory: string;
beforeEach(async () => {
  resetPluginRefreshForTests(); setPluginRefreshTunnelGraceForTests(0);
  resetDurableForTests(); directory = await makeTempDir(); initDurableStore(directory);
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
});
afterEach(async () => {
  resetPluginRefreshForTests(); vi.useRealTimers(); resetDurableForTests();
  await removeTempDir(directory);
});
const publish = (tools: typeof a) => publishPluginSurface('plugins', name, APP_VERSION, '', tools);
it.each([false, true])('never revives explicit authority for an abandoned settling publication (restart=%s)', async restart => {
  publish(a);
  const first = (await pendingPluginRefreshes())[0]!;
  expect(await claimPluginRefresh({ ...first, appId, connectorName: name, tools: b })).toBe(true);
  await failPluginRefresh({ id: first.id, error: 'Not confirmed' });
  publish(b);
  await requestPluginRefreshes(APP_VERSION, ['plugins']);
  if (restart) {
    resetPluginRefreshForTests();
    publish(b);
  } else {
    publish(a);
    vi.advanceTimersByTime(20_000);
    expect(await pendingPluginRefreshes(false)).toEqual([]);
    expect((await readDurable('plugin-refresh') as any[])[0]).toMatchObject({ attempted: true, schemaId: first.schemaId });
    publish(b);
  }
  vi.advanceTimersByTime(20_000);
  expect(await pendingPluginRefreshes(false)).toEqual([]);
  const automatic = (await pendingPluginRefreshes())[0]!;
  expect(await claimPluginRefresh({ ...automatic, appId, connectorName: name, tools: a }, false)).toBe(false);
});

it('revokes an explicit request after its carried publication goes away and returns', async () => {
  publish(a);
  const initial = (await pendingPluginRefreshes())[0]!;
  publish(b);
  await requestPluginRefreshes(APP_VERSION, ['plugins']);
  vi.advanceTimersByTime(20_000);
  const carried = (await pendingPluginRefreshes(false))[0]!;
  expect(carried.schemaId).not.toBe(initial.schemaId);
  expect(carried.id).not.toBe(initial.id);

  publish([{ ...a[0]!, description: 'C' }]);
  publish(b);
  vi.advanceTimersByTime(20_000);
  expect(await pendingPluginRefreshes(false)).toEqual([]);
  const lateClaim = { ...carried, appId, connectorName: name, tools: a };
  expect(await claimPluginRefresh(lateClaim, false)).toBe(false);
  expect(await claimPluginRefresh(lateClaim)).toBe(false);
  expect(await failPluginRefresh({ id: carried.id, error: 'Late receipt' })).toBe(false);
  expect(await completePluginRefresh({ ...carried, appId, tools: b })).toBe(false);
  const refusals = getLog().filter(entry => entry.message.includes('publication-grant-revoked'));
  for (const action of ['claim', 'fail', 'complete']) {
    expect(refusals.some(entry => entry.message.includes('surface=plugins action=' + action))).toBe(true);
  }
  const automatic = (await pendingPluginRefreshes())[0]!;
  expect(automatic.id).not.toBe(carried.id);
  expect(await claimPluginRefresh({ ...lateClaim, id: automatic.id })).toBe(true);
});

it('keeps a carried explicit grant bound when Retry replaces its receipt', async () => {
  publish(a);
  await pendingPluginRefreshes();
  publish(b);
  await requestPluginRefreshes(APP_VERSION, ['plugins']);
  vi.advanceTimersByTime(20_000);
  const first = (await pendingPluginRefreshes(false))[0]!;
  expect(await failPluginRefresh({ id: first.id, error: 'Unreadable fixture' })).toBe(true);
  expect(await rearmPluginRefresh('plugins')).toBe(true);
  const retry = (await pendingPluginRefreshes(false))[0]!;
  expect(retry).toMatchObject({ schemaId: first.schemaId });
  expect(retry.id).not.toBe(first.id);
  expect(await claimPluginRefresh({ ...retry, appId, connectorName: name, tools: a }, false)).toBe(true);
});

it('refuses Restart when its publication-specific inspection grant was revoked by unpublish', async () => {
  publish(a);
  await pendingPluginRefreshes();
  publish(b);
  await requestPluginRefreshes(APP_VERSION, ['plugins']);
  vi.advanceTimersByTime(20_000);
  const first = (await pendingPluginRefreshes(false))[0]!;
  expect(await failPluginRefresh({ id: first.id, error: 'Unreadable fixture' })).toBe(true);
  unpublishPluginSurface('plugins');
  const saved = await readDurable('plugin-refresh');
  expect(await rearmPluginRefresh('plugins')).toBe(false);
  expect(await readDurable('plugin-refresh')).toEqual(saved);
  expect(getLog().some(entry => entry.message.includes('retry not queued surface=plugins reason=publication-grant-revoked'))).toBe(true);
  publish(b);
  vi.advanceTimersByTime(20_000);
  expect(await pendingPluginRefreshes(false)).toEqual([]);
});

it('reobserves a consumed explicit refresh after Restart without restoring its click', async () => {
  publish(a);
  await pendingPluginRefreshes();
  publish(b);
  await requestPluginRefreshes(APP_VERSION, ['plugins']);
  vi.advanceTimersByTime(20_000);
  const first = (await pendingPluginRefreshes(false))[0]!;
  expect(await claimPluginRefresh({ ...first, appId, connectorName: name, tools: a }, false)).toBe(true);
  expect(await failPluginRefresh({ id: first.id, error: 'Refresh confirmation timeout' })).toBe(true);

  resetPluginRefreshForTests();
  publish(b);
  expect(await pendingPluginRefreshes(false)).toEqual([]);
  expect(await rearmPluginRefresh('plugins')).toBe(true);
  const retry = (await pendingPluginRefreshes(false))[0]!;
  expect(retry).toMatchObject({ appId, observeOnly: true, schemaId: first.schemaId });
  expect(retry.id).not.toBe(first.id);
  expect(await claimPluginRefresh({ ...retry, appId, connectorName: name, tools: a }, false)).toBe(false);
  expect(await claimPluginRefresh({ ...retry, appId, connectorName: name, tools: b, alreadyCurrent: true }, false)).toBe(true);
});

it.each(['removed', 'replaced', 'detached', 'already-current', 'third-schema'])('rechecks the exact native Refresh card after a durable claim (%s)', async mode => {
  const source = readFileSync(new URL('../extension/content.js', import.meta.url), 'utf8');
  const section = source.slice(source.indexOf('  let pluginRefreshBusy = false;'), source.indexOf('  function catalogPageReady('));
  const id = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  let claimed = false, clicked = false;
  const oldControl = { click: vi.fn(() => { clicked = true; }), isConnected: true };
  const newControl = { click: vi.fn(() => { clicked = true; }), isConnected: true };
  const third = [{ ...a[0]!, description: 'C' }];
  const ask = vi.fn(async (message: { action: string }) => {
    if (message.action === 'claim') { claimed = true; if (mode === 'detached') oldControl.isConnected = false; }
    return { data: { ok: true } };
  });
  const context = vm.createContext({ URL, alive: true, generating: false, epoch: 1, ask,
    t: (_key: string, fallback: string) => fallback,
    location: { pathname: '/', href: `https://chatgpt.com/?cos-plugin-refresh=${id}#settings/Plugins/plugin_${appId}` },
    CLF_DOM: { generating: () => false, pluginManagementIdle: () => true, pluginRefreshView: () => ({
      appId, tools: clicked || (claimed && mode === 'already-current') ? b : claimed && mode === 'third-schema' ? third : a,
      refresh: !claimed ? oldControl : mode === 'removed' ? null : newControl
    }) }
  });
  vm.runInContext(`${section}\nwaitPageView = async (read, current) => current() ? read() : null; globalThis.run = refreshManagedPlugin;`, context);
  const success = await (context.run as Function)({ id, appId, connectorName: name, surface: 'plugins', tools: b });
  expect(oldControl.click).not.toHaveBeenCalled();
  expect(newControl.click).toHaveBeenCalledTimes(mode === 'replaced' || mode === 'detached' ? 1 : 0);
  expect(success).toBe(mode === 'replaced' || mode === 'detached' || mode === 'already-current');
  expect(ask.mock.calls.map(([message]) => message.action)).toEqual(['claim', success ? 'complete' : 'fail']);
});
