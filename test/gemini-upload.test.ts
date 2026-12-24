import fs from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const source = fs.readFileSync('extension-gemini/gemini-upload.js', 'utf8').replace('export async function', 'async function');
type Listener = (source: { tabId: number }, method: string, params: { backendNodeId: number; mode?: string }) => void;
function setup(eventTab: number | null, mode?: string, files: string | string[] = 'owned-result.txt') {
  let listener: Listener | undefined;
  const chrome = { debugger: { onEvent: {
    addListener: vi.fn((fn: Listener) => { listener = fn; }),
    removeListener: vi.fn(() => { listener = undefined; })
  } } };
  const send = vi.fn(async (method: string, params: Record<string, unknown>) => {
    if (method === 'Input.dispatchMouseEvent' && params.type === 'mouseReleased' && eventTab !== null)
      listener?.({ tabId: eventTab }, 'Page.fileChooserOpened', { backendNodeId: 88, mode });
  });
  const guard = vi.fn(async () => true);
  const cleanup = vi.fn(async () => {});
  let menuOpen = false;
  const probe = vi.fn(async (stage: string) => {
    if (stage === 'open-dom') { menuOpen = true; return { safe: true, clicked: true }; }
    if (stage === 'file' && menuOpen) return { safe: true, point: { x: 20, y: 30 } };
    return { safe: true };
  });
  const upload = vm.runInNewContext(`${source}; uploadGeminiResult`, { Number, Error, setTimeout });
  return { chrome, send, guard, cleanup, probe, run: () => upload(chrome, 7, files, send, guard, cleanup, probe, async () => {}) };
}
describe('native Gemini exact result upload', () => {
  it('uses only a freshly opened chooser from the expected tab and always releases interception', async () => {
    const s = setup(7);
    await s.run();
    expect(s.send).toHaveBeenCalledWith('DOM.setFileInputFiles', { backendNodeId: 88, files: ['owned-result.txt'] });
    expect(s.cleanup).toHaveBeenCalledTimes(1);
    expect(s.chrome.debugger.onEvent.removeListener).toHaveBeenCalledTimes(1);
  });
  it('uses one exact multi-file chooser for the whole batch and refuses a single-file chooser', async () => {
    const files = ['task.txt', 'image.webp'];
    const valid = setup(7, 'selectMultiple', files);
    await valid.run();
    expect(valid.send).toHaveBeenCalledWith('DOM.setFileInputFiles', { backendNodeId: 88, files });
    const single = setup(7, 'selectSingle', files);
    await expect(single.run()).rejects.toThrow('gemini_attachment_multiple_unavailable');
    expect(single.send.mock.calls.some(([method]) => method === 'DOM.setFileInputFiles')).toBe(false);
  });
  it.each([null, 8])('does not guess a stale file input when the chooser event is missing/wrong-tab (%s)', async tab => {
    const s = setup(tab);
    await expect(s.run()).rejects.toThrow('gemini_file_chooser_unconfirmed');
    expect(s.send.mock.calls.some(([method]) => method === 'DOM.setFileInputFiles')).toBe(false);
    expect(s.cleanup).toHaveBeenCalledTimes(1);
  });
  it('stops before input when the owning document changes', async () => {
    const s = setup(7);
    s.guard.mockResolvedValue(false);
    await expect(s.run()).rejects.toThrow('gemini_upload_ownership_changed');
    expect(s.probe.mock.calls.some(([stage]) => stage === 'open-dom')).toBe(false);
    expect(s.send.mock.calls.some(([method]) => method === 'Input.dispatchMouseEvent' || method === 'DOM.setFileInputFiles')).toBe(false);
    expect(s.cleanup).toHaveBeenCalledTimes(1);
  });
  it('opens the exact file menu by trusted keyboard input when a background tab has no usable coordinates', async () => {
    const s = setup(null);
    let menuOpen = false;
    s.probe.mockImplementation(async (stage: string) => {
      if (stage === 'open-dom') { menuOpen = true; return { safe: true, clicked: true }; }
      if (stage === 'file-focus' && menuOpen) return { safe: true, focused: true };
      return { safe: true };
    });
    let listener: Listener | undefined;
    s.chrome.debugger.onEvent.addListener.mockImplementation(fn => { listener = fn; });
    s.send.mockImplementation(async (method, params) => {
      if (method === 'Input.dispatchKeyEvent' && params.type === 'keyDown' && params.key === 'Enter')
        listener?.({ tabId: 7 }, 'Page.fileChooserOpened', { backendNodeId: 88 });
    });
    await s.run();
    expect(s.send).toHaveBeenCalledWith('DOM.setFileInputFiles', { backendNodeId: 88, files: ['owned-result.txt'] });
    expect(s.send.mock.calls.some(([method]) => method === 'Input.dispatchMouseEvent')).toBe(false);
  });
});

describe('Gemini upload rendering custody', () => {
  const renderer = fs.readFileSync('extension-gemini/active-tabs.js', 'utf8').replace('export function', 'function');
  function fixture() {
    const tab = { id: 7, url: 'https://gemini.google.com/app/abcd1234ef56' };
    const chrome = { tabs: { get: vi.fn(async () => ({ ...tab })) }, storage: { session: {
      get: vi.fn(async () => ({})), set: vi.fn(async () => {})
    } }, debugger: { attach: vi.fn(async () => {}), detach: vi.fn(async () => {}),
      sendCommand: vi.fn(async () => ({})), getTargets: vi.fn(async () => []) } };
    const create = vm.runInNewContext(`${renderer}; createActiveTabs`, { setTimeout, clearTimeout, Map, Set, Error });
    const leases = create(chrome);
    return { tab, chrome, leases };
  }
  it('projects a short-lived lease for a completed fast tool before ordinary policy has caught up', async () => {
    const { tab, chrome, leases } = fixture();
    const authorize = vi.fn(async () => true);
    await leases.geminiResultUpload(tab.id, tab.url, authorize, async (send: (method: string, params: unknown) => Promise<unknown>) => {
      expect(chrome.debugger.attach).toHaveBeenCalledTimes(1);
      expect(chrome.debugger.detach).not.toHaveBeenCalled();
      await send('Page.enable', {});
    });
    expect(chrome.debugger.sendCommand).toHaveBeenCalledWith({ tabId: 7 }, 'Page.enable', {});
    expect(chrome.debugger.detach).toHaveBeenCalledTimes(1);
  });
  it('does not steal a foreign debugger on an otherwise exact tab', async () => {
    const { tab, chrome, leases } = fixture();
    chrome.debugger.attach.mockRejectedValue(new Error('Another debugger is attached'));
    const operation = vi.fn();
    await expect(leases.geminiResultUpload(tab.id, tab.url, async () => true, operation)).rejects.toThrow('gemini_upload_transport_unavailable');
    expect(operation).not.toHaveBeenCalled();
    expect(chrome.debugger.detach).not.toHaveBeenCalled();
  });
});
