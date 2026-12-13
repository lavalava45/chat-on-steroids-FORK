import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { initDurableStore, resetDurableForTests, readDurable } from '../src/main/durable.js';
import { claimPluginRefresh, failPluginRefresh, pendingPluginRefreshes, publishPluginSurface, requestPluginRefreshes, resetPluginRefreshForTests, setPluginRefreshTunnelGraceForTests } from '../src/main/plugin-refresh.js';
import { APP_VERSION } from '../src/main/version.js';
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
