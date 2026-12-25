import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto, createHash } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';

const DOM_SRC = fs.readFileSync(path.resolve(__dirname, '../extension-gemini/gemini-dom.js'), 'utf8');
const DRIVER_SRC = fs.readFileSync(path.resolve(__dirname, '../extension-gemini/gemini-driver.js'), 'utf8');
const STATE_KEY = 'cos-gemini-driver-state-v1';
const CID_A = 'gemini-aaaa1111bbbb2222';
const INPUT_ID = '11111111-1111-4111-8111-111111111111';
const TAG = INPUT_ID.slice(0, 8);

interface StoredState {
  owner: string;
  active: Record<string, unknown> | null;
  handledTurns: string[];
}

interface CallRecord {
  type: string;
  payload: Record<string, unknown>;
}

function createMemoryStorage(initial?: Record<string, string>) {
  const map = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, String(v)); },
    removeItem: (k: string) => { map.delete(k); },
    clear: () => { map.clear(); },
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() { return map.size; }
  };
}

function mountDriver(opts: {
  url: string;
  html: string;
  initialState?: StoredState;
  onMessage: (type: string, payload: Record<string, unknown>, doc: Document) => unknown | Promise<unknown>;
  onSendClick?: (doc: Document, text: string) => void;
  nativeEditRefused?: boolean;
}) {
  const dom = new JSDOM(opts.html, { url: opts.url });
  const win = dom.window as unknown as Window & typeof globalThis;
  Object.defineProperty(win, 'crypto', { value: webcrypto });
  const doc = win.document;
  const storage = createMemoryStorage(
    opts.initialState ? { [STATE_KEY]: JSON.stringify(opts.initialState) } : undefined
  );
  const calls: CallRecord[] = [];
  const clickedSends: string[] = [];
  const clickedStops: number[] = [];

  const bindButtons = () => {
    for (const btn of doc.querySelectorAll('button[data-test-id="send-button"],button[aria-label="Send message"]')) {
      if ((btn as { __bound?: boolean }).__bound) continue;
      (btn as { __bound?: boolean }).__bound = true;
      btn.addEventListener('click', () => {
        const ed = doc.querySelector('[data-test-id="prompt-input"]') as HTMLElement | null;
        const text = ed?.textContent ?? '';
        clickedSends.push(text);
        opts.onSendClick?.(doc, text);
      });
    }
    for (const btn of doc.querySelectorAll('button[data-test-id="stop-button"],button[aria-label*="Stop" i]')) {
      if ((btn as { __stopBound?: boolean }).__stopBound) continue;
      (btn as { __stopBound?: boolean }).__stopBound = true;
      btn.addEventListener('click', () => { clickedStops.push(Date.now()); });
    }
  };
  bindButtons();

  let runtimeListener: ((message: Record<string, unknown>, sender: unknown, reply: (result: unknown) => void) => void) | undefined;
  const chrome = {
    runtime: {
      onMessage: { addListener: (fn: typeof runtimeListener) => { runtimeListener = fn; } },
      sendMessage: async (msg: { type: string } & Record<string, unknown>) => {
        const { type, ...payload } = msg;
        calls.push({ type, payload });
        if (type === 'gemini_insert_text') {
          if(opts.nativeEditRefused) return { ok: false, error: 'gemini_edit_transport_unavailable' };
          let proof: unknown;
          runtimeListener?.({ type: 'clf-gemini-edit-probe', nonce: payload.nonce, inputId: payload.inputId,
            conversationId: payload.conversationId, owner: payload.owner }, {}, value => { proof = value; });
          if (!(proof as { safe?: boolean } | undefined)?.safe) return { ok: false, error: 'gemini_edit_ownership_changed' };
          const editor = doc.querySelector<HTMLElement>('[data-test-id="prompt-input"]')!;
          editor.textContent = String(payload.text);
          editor.dispatchEvent(new win.InputEvent('input', { bubbles: true }));
          return { ok: true };
        }
        return await opts.onMessage(type, payload, doc);
      }
    }
  };

  let intervalCb: (() => void) | null = null;
  const fastTimeout = (fn: () => void, ms?: number) => {
    // Keep polling tight in tests so deliverAndConfirm loops finish quickly without real waits.
    return setTimeout(fn, Math.min(ms ?? 0, 1));
  };
  const fakeInterval = (fn: () => void) => {
    intervalCb = fn;
    return 1;
  };

  const sandbox = vm.createContext({
    globalThis: win,
    window: win,
    self: win,
    top: win,
    document: doc,
    location: win.location,
    sessionStorage: storage,
    chrome,
    URL,
    URLSearchParams,
    TextEncoder,
    Event: win.Event,
    InputEvent: win.InputEvent,
    DataTransfer: win.DataTransfer,
    File: win.File,
    setTimeout: fastTimeout,
    clearTimeout,
    setInterval: fakeInterval,
    clearInterval: () => {}
  });

  vm.runInContext(DOM_SRC, sandbox);
  vm.runInContext(DRIVER_SRC, sandbox);

  const flush = async (ticks = 12) => {
    for (let i = 0; i < ticks; i++) await new Promise(r => setTimeout(r, 4));
  };

  const runNextTick = async (ticks = 12) => {
    bindButtons();
    intervalCb?.();
    await flush(ticks);
  };

  const readState = (): StoredState | null => {
    const raw = storage.getItem(STATE_KEY);
    return raw ? JSON.parse(raw) as StoredState : null;
  };

  const wake = (message: Record<string, unknown>) => {
    let response: unknown;
    runtimeListener?.(message, {}, result => { response = result; });
    return response;
  };
  return { doc, win, calls, clickedSends, clickedStops, flush, runNextTick, readState, storage, wake };
}

function appendUser(doc: Document, text: string) {
  // The accepted native Send consumes just its own composer draft.
  const editor = doc.querySelector('[data-test-id="prompt-input"]');
  if (editor?.textContent === text) editor.textContent = '';
  const s = doc.createElement('section');
  s.setAttribute('data-test-id', 'user-query');
  const d = doc.createElement('div');
  d.setAttribute('data-testid', 'user-prompt-content');
  d.textContent = text;
  s.appendChild(d);
  doc.body.appendChild(s);
}

function appendModel(doc: Document, turnId: string, text: string, status = 'settled') {
  const s = doc.createElement('section');
  s.setAttribute('data-test-id', 'model-response');
  s.setAttribute('data-turn-status', status);
  const d = doc.createElement('div');
  d.setAttribute('data-model-response-turn-id', turnId);
  d.textContent = text;
  s.appendChild(d);
  doc.body.appendChild(s);
}

const BASE_COMPOSER = `
  <div data-test-id="prompt-input" contenteditable="true"></div>
  <button data-test-id="send-button">Send</button>
`;

describe('extension-gemini/gemini-driver.js (fail-first regressions)', () => {
  it('holds a recovered result when COS activity cannot confirm that Stop is absent', async () => {
    const turn = 'r_stop_status_unavailable';
    const drv = mountDriver({ url: 'https://gemini.google.com/app/aaaa1111bbbb2222',
      html: `<!doctype html><body>${BASE_COMPOSER}<section data-test-id="model-response" data-turn-status="settled"><div data-model-response-turn-id="${turn}">request</div></section></body>`,
      initialState: { owner: 'gem-owner-1', handledTurns: [], active: {
        inputId: INPUT_ID, conversationId: CID_A, purpose: 'user', tag: TAG, ackDone: true, sentEcho: true,
        activeTurnId: turn, pendingTurnId: turn, pendingResult: true, resultDeliveryPending: false,
        pendingCalls: [{ callId: 'call_late', tool: 'read', surface: 'core' }], uncertain: false, stopped: false
      } },
      onMessage: (type, payload) => type === 'gemini_activity'
        ? { ok: false, status: 0, error: 'offline' }
        : type === 'gemini_tool_step' && payload.action === 'recover'
          ? { ok: true, status: 200, data: { status: 'completed', tool: 'read', surface: 'core', result: { content: [{ type: 'text', text: 'saved' }] } } }
          : { ok: true, status: 200, data: { ok: true } },
      onSendClick: (doc, text) => appendUser(doc, text)
    });
    await drv.flush(40);
    expect(drv.clickedSends).toHaveLength(0);
    expect(drv.readState()?.active?.pendingResult).toBe(true);
  });
  it('does not send when the page navigates during the final tab custody check', async () => {
    const drv = mountDriver({ url: `https://gemini.google.com/app?cos-input=${INPUT_ID}`,
      html: `<!doctype html><body>${BASE_COMPOSER}</body>`,
      onSendClick: (doc, text) => appendUser(doc, text),
      onMessage: (type, _payload, doc) => {
        if (type === 'gemini_claim') return { ok: true, status: 200, data: { input: { id: INPUT_ID, purpose: 'user', text: 'hello' } } };
        if (type === 'gemini_send_guard') doc.defaultView!.history.replaceState(null, '', '/app/cccc3333dddd4444');
        return { ok: true, status: 200, data: { ok: true } };
      }
    });
    await drv.flush(40);
    expect(drv.calls.some(c => c.type === 'gemini_send_guard')).toBe(true);
    expect(drv.clickedSends).toHaveLength(0);
    expect(drv.calls.some(c => c.type === 'gemini_ack')).toBe(false);
  });
  it('does not click Send when the local intent cannot be persisted', async () => {
    const drv = mountDriver({ url: `https://gemini.google.com/app?cos-input=${INPUT_ID}`,
      html: `<!doctype html><body>${BASE_COMPOSER}</body>`,
      onSendClick: appendUser,
      onMessage: type => type === 'gemini_claim'
        ? { ok: true, status: 200, data: { input: { id: INPUT_ID, purpose: 'user', text: 'hello' } } }
        : { ok: true, status: 200, data: { ok: true } }
    });
    const save = drv.storage.setItem;
    drv.storage.setItem = (key, value) => {
      if (JSON.parse(value).active?.deliveryPending) throw new Error('quota exceeded');
      save(key,value);
    };
    await drv.flush(40);
    expect(drv.calls.some(c => c.type === 'gemini_send_guard')).toBe(true);
    expect(drv.clickedSends).toHaveLength(0);
    expect(drv.calls.some(c => c.type === 'gemini_ack')).toBe(false);
    expect(drv.calls.some(c => c.type === 'gemini_fail')).toBe(true);
  });
  it('does not click Send if the exact chat has duplicate tabs', async () => {
    const drv = mountDriver({ url: `https://gemini.google.com/app?cos-input=${INPUT_ID}`,
      html: `<!doctype html><body>${BASE_COMPOSER}</body>`,
      onSendClick: (doc, text) => appendUser(doc, text),
      onMessage: type => type === 'gemini_claim'
        ? { ok: true, status: 200, data: { input: { id: INPUT_ID, purpose: 'user', text: 'hello' } } }
        : type === 'gemini_send_guard' ? { ok: false, error: 'gemini_duplicate_tabs' }
        : { ok: true, status: 200, data: { ok: true } }
    });
    await drv.flush(40);
    expect(drv.calls.some(c => c.type === 'gemini_send_guard')).toBe(true);
    expect(drv.clickedSends).toHaveLength(0);
    expect(drv.calls.some(c => c.type === 'gemini_ack')).toBe(false);
  });
  it('does not trust a pre-existing attachment merely because its filename matches the task artifact', async () => {
    const task = 'A long task. '.repeat(3000);
    const filename = `cos-task-${INPUT_ID}-${createHash('sha256').update(task).digest('hex').slice(0, 12)}.txt`;
    const drv = mountDriver({ url: `https://gemini.google.com/app?cos-input=${INPUT_ID}`,
      html: `<!doctype html><body><div id="composer">${BASE_COMPOSER}<span>${filename}</span></div></body>`,
      onSendClick: (doc, text) => appendUser(doc, text),
      onMessage: type => type === 'gemini_claim'
        ? { ok: true, status: 200, data: { input: { id: INPUT_ID, purpose: 'user', text: task } } }
        : { ok: true, status: 200, data: { ok: true } }
    });
    await drv.flush(50);
    expect(drv.clickedSends).toHaveLength(0);
    expect(drv.calls.some(c => c.type === 'gemini_ack')).toBe(false);
    expect(drv.calls.find(c => c.type === 'gemini_fail')?.payload.error).toBe('gemini_existing_attachment_unverified');
  });
  it('does not send an unrelated attachment already present in the Gemini composer', async () => {
    const drv = mountDriver({ url: `https://gemini.google.com/app?cos-input=${INPUT_ID}`,
      html: `<!doctype html><body><div id="composer">${BASE_COMPOSER}<div><button aria-label="Remove private.pdf">x</button></div></div></body>`,
      onSendClick: (doc, text) => appendUser(doc, text),
      onMessage: type => type === 'gemini_claim'
        ? { ok: true, status: 200, data: { input: { id: INPUT_ID, purpose: 'user', text: 'hello' } } }
        : { ok: true, status: 200, data: { ok: true } }
    });
    await drv.flush(30);
    expect(drv.clickedSends).toHaveLength(0);
    expect(drv.calls.some(c => c.type === 'gemini_ack')).toBe(false);
    expect(drv.calls.find(c => c.type === 'gemini_fail')?.payload.error).toBe('gemini_unexpected_attachment');
  });
  it('rechecks for an unexpected file after send authorization', async () => {
    const drv = mountDriver({ url: `https://gemini.google.com/app?cos-input=${INPUT_ID}`,
      html: `<!doctype html><body><div id="composer">${BASE_COMPOSER}</div></body>`,
      onSendClick: (doc, text) => appendUser(doc, text),
      onMessage: (type, _payload, doc) => {
        if (type === 'gemini_claim') return { ok: true, status: 200, data: { input: { id: INPUT_ID, purpose: 'user', text: 'hello' } } };
        if (type === 'gemini_authorize') {
          const button = doc.createElement('button'); button.setAttribute('aria-label', 'Remove private.pdf');
          doc.querySelector('#composer')!.append(button);
        }
        return { ok: true, status: 200, data: { ok: true } };
      }
    });
    await drv.flush(30);
    expect(drv.calls.some(c => c.type === 'gemini_authorize')).toBe(true);
    expect(drv.clickedSends).toHaveLength(0);
    expect(drv.calls.some(c => c.type === 'gemini_ack')).toBe(false);
  });
  it('does not send or acknowledge a claimed input whose user file cannot be delivered', async () => {
    const drv = mountDriver({ url: `https://gemini.google.com/app?cos-input=${INPUT_ID}`,
      html: `<!doctype html><body>${BASE_COMPOSER}</body>`,
      onSendClick: (doc, text) => appendUser(doc, text),
      onMessage: type => type === 'gemini_claim'
        ? { ok: true, status: 200, data: { input: { id: INPUT_ID, purpose: 'user', text: 'inspect my file',
          attachments: [{ id: '22222222-2222-4222-8222-222222222222', name: 'important.txt', size: 3, mimeType: 'text/plain' }] } } }
        : { ok: true, status: 200, data: { ok: true } }
    });
    await drv.flush(30);
    expect(drv.clickedSends).toHaveLength(0);
    expect(drv.calls.some(c => c.type === 'gemini_ack')).toBe(false);
    expect(drv.calls.some(c => c.type === 'gemini_fail' && String(c.payload.error).includes('attachment'))).toBe(true);
  });
  it.each([false, true])('sends a user document and image with an exact native manifest (long=%s)', async long => {
    const files = ['cos-user-owned-doc.txt', 'cos-user-owned-pic.webp'];
    const drv = mountDriver({ url: `https://gemini.google.com/app?cos-input=${INPUT_ID}`,
      html: `<!doctype html><body><div id="composer">${BASE_COMPOSER}</div></body>`,
      onMessage: (type, payload, doc) => {
        if (type === 'gemini_claim') return { ok: true, status: 200, data: { input: { id: INPUT_ID, purpose: 'user',
          text: long ? 'read long task '.repeat(3000) : 'inspect attached files',
          attachments: [{ id: '22222222-2222-4222-8222-222222222222', name: 'file.txt', size: 3, mimeType: 'text/plain' }],
          images: [{ name: 'pic.webp', dataUrl: 'data:image/webp;base64,AA==' }] } } };
        if (type === 'gemini_upload_result') {
          expect(payload.kind).toBe('input-files');
          expect(payload.count).toBe(long ? 3 : 2);
          if (long) files.unshift(String(payload.filename));
          for (const name of files) {
            const tile = doc.createElement('div'); tile.setAttribute('data-test-id', 'attachment-tile');
            const label = doc.createElement('span'); label.textContent = name; tile.append(label);
            doc.querySelector('#composer')!.append(tile);
          }
          return { ok: true, filenames: files };
        }
        return { ok: true, status: 200, data: { ok: true } };
      },
      onSendClick: (doc, text) => {
        appendUser(doc, text);
        doc.querySelector('section[data-test-id="user-query"]')!.append(...doc.querySelectorAll('[data-test-id="attachment-tile"]'));
        doc.defaultView!.history.replaceState(null, '', '/app/aaaa1111bbbb2222');
      }
    });
    await drv.flush(70);
    expect(drv.clickedSends).toHaveLength(1);
    expect(drv.calls.filter(c => c.type === 'gemini_ack')).toHaveLength(1);
    expect(drv.calls.findIndex(c => c.type === 'gemini_upload_result')).toBeLessThan(drv.calls.findIndex(c => c.type === 'gemini_authorize'));
  });
  it('does not send a batch if an unexpected attachment replaces an expected file at authorization', async () => {
    const drv = mountDriver({ url: `https://gemini.google.com/app?cos-input=${INPUT_ID}`,
      html: `<!doctype html><body><div id="composer">${BASE_COMPOSER}</div></body>`,
      onMessage: (type, _payload, doc) => {
        if (type === 'gemini_claim') return { ok: true, status: 200, data: { input: { id: INPUT_ID, purpose: 'user', text: 'inspect',
          attachments: [{ id: '22222222-2222-4222-8222-222222222222', name: 'file.txt', size: 3, mimeType: 'text/plain' }] } } };
        if (type === 'gemini_upload_result') {
          const tile = doc.createElement('div'); tile.setAttribute('data-test-id', 'attachment-tile');
          tile.innerHTML = '<span>owned.txt</span>'; doc.querySelector('#composer')!.append(tile);
          return { ok: true, filenames: ['owned.txt'] };
        }
        if (type === 'gemini_authorize') doc.querySelector('[data-test-id="attachment-tile"] span')!.textContent = 'foreign.txt';
        return { ok: true, status: 200, data: { ok: true } };
      }
    });
    await drv.flush(35);
    expect(drv.clickedSends).toHaveLength(0);
    expect(drv.calls.some(c => c.type === 'gemini_ack')).toBe(false);
    expect(drv.calls.find(c => c.type === 'gemini_fail')?.payload.error).toContain('withdrawn');
  });
  it('settles Stop requested before the driver saw the active response', async () => {
    const turn = 'r_stop_before_response';
    const drv = mountDriver({ url: 'https://gemini.google.com/app/aaaa1111bbbb2222',
      html: `<!doctype html><body>${BASE_COMPOSER}<button data-test-id="stop-button">Stop</button><section data-test-id="user-query"><div data-testid="user-prompt-content">COS-TASK ${TAG} task</div></section></body>`,
      initialState: { owner: 'gem-owner-1', handledTurns: [], active: {
        inputId: INPUT_ID, conversationId: CID_A, purpose: 'user', tag: TAG, echoPrefix: `COS-TASK ${TAG}`,
        ackDone: true, sentEcho: true, activeTurnId: null, uncertain: false, stopped: false
      } }, onMessage: type => type === 'gemini_activity'
        ? { ok: true, status: 200, data: { stopTurn: { turnId: turn } } }
        : { ok: true, status: 200, data: { ok: true } }
    });
    await drv.flush(20);
    expect(drv.clickedStops.length).toBeGreaterThan(0);
    drv.doc.querySelector('[data-test-id="stop-button"]')!.remove();
    appendModel(drv.doc, turn, 'Stopped');
    await drv.runNextTick(20);
    expect(drv.calls.some(c => c.type === 'gemini_events' && JSON.stringify(c.payload).includes('"outcome":"stopped"'))).toBe(true);
    expect(drv.readState()?.active).toBeNull();
  });
  it('does not bind an unacknowledged opening to a different chat without its echo', async () => {
    const drv = mountDriver({ url: 'https://gemini.google.com/app/cccc3333dddd4444',
      html: `<!doctype html><body>${BASE_COMPOSER}<section data-test-id="user-query"><div data-testid="user-prompt-content">a different chat</div></section></body>`,
      initialState: { owner: 'gem-owner-1', handledTurns: [], active: {
        inputId: INPUT_ID, conversationId: null, purpose: 'user', tag: TAG,
        echoPrefix: `COS-TASK ${TAG}`, sentEcho: true, ackDone: false, uncertain: false, stopped: false
      } }, onMessage: () => ({ ok: true, status: 200, data: { ok: true } })
    });
    await drv.flush(25);
    expect(drv.calls.filter(c => c.type === 'gemini_ack')).toHaveLength(0);
    expect(drv.readState()?.active?.conversationId).toBeNull();
  });
  it('does not acknowledge a decision when only an old matching user message exists', async () => {
    const prompt = 'Decide next step for this task with the same shared prefix and exact content';
    const drv = mountDriver({ url: `https://gemini.google.com/app?cos-input=${INPUT_ID}`,
      html: `<!doctype html><body>${BASE_COMPOSER}<section data-test-id="user-query"><div data-testid="user-prompt-content">${prompt}</div></section></body>`,
      onSendClick: () => {},
      onMessage: type => type === 'gemini_claim'
        ? { ok: true, status: 200, data: { input: { id: INPUT_ID, purpose: 'decision', text: prompt } } }
        : { ok: true, status: 200, data: { ok: true } }
    });
    await drv.flush(100);
    expect(drv.clickedSends).toHaveLength(1);
    expect(drv.calls.filter(c => c.type === 'gemini_ack')).toHaveLength(0);
    expect(drv.readState()?.active?.uncertain).toBe(true);
  });
  it('recovers a sent decision from native paragraph echo and returns its fresh answer without another Send', async () => {
    const prompt = 'Write an instruction to the executor.\n\n- Keep  exact spacing.\nContinue only unfinished work.';
    const answer = '{"action":"continue","reply":"Continue the audit."}';
    const drv = mountDriver({ url: 'https://gemini.google.com/app/aaaa1111bbbb2222',
      html: `<!doctype html><body>${BASE_COMPOSER}<section data-test-id="user-query"><div data-testid="user-prompt-content"><p>Write an instruction to the executor.</p><p>&nbsp;</p><p>- Keep  exact spacing.</p><p>Continue only unfinished work.</p></div></section><section data-test-id="model-response" data-turn-status="settled"><div data-model-response-turn-id="r_fresh_helper">${answer}</div></section></body>`,
      initialState: { owner:'gem-owner-1', handledTurns:[], active:{
        inputId:INPUT_ID, conversationId:null, purpose:'decision', decisionText:prompt, tag:TAG,
        baselineUserQueryCount:0, baselineSectionCount:0, baselineTurnId:null, sentEcho:false,
        deliveryPending:true, ackDone:false, uncertain:true, stopped:false, lastError:'initial_delivery_unconfirmed'
      } },
      onMessage: () => ({ ok:true, status:200, data:{ok:true} })
    });
    await drv.flush(25);
    await drv.runNextTick(25);
    expect(drv.calls.filter(c => c.type === 'gemini_ack')).toHaveLength(1);
    expect(drv.calls.filter(c => c.type === 'gemini_answer').map(c => c.payload.response)).toEqual([answer]);
    expect(drv.clickedSends).toHaveLength(0);
    expect(drv.calls.filter(c => c.type === 'gemini_tool_step')).toHaveLength(0);
  });
  it('honors Stop even when a tool receipt is uncertain', async () => {
    const turn = 'r_uncertain_stop';
    const drv = mountDriver({ url: 'https://gemini.google.com/app/aaaa1111bbbb2222',
      html: `<!doctype html><body>${BASE_COMPOSER}<button data-test-id="stop-button">Stop</button></body>`,
      initialState: { owner: 'gem-owner-1', handledTurns: [], active: {
        inputId: INPUT_ID, conversationId: CID_A, purpose: 'user', tag: TAG,
        ackDone: true, sentEcho: true, activeTurnId: turn, pendingTurnId: turn,
        pendingResult: true, uncertain: true, stopped: false
      } },
      onMessage: type => type === 'gemini_activity'
        ? { ok: true, status: 200, data: { stopTurn: { turnId: turn } } }
        : { ok: true, status: 200, data: { ok: true } }
    });
    await drv.flush(20);
    expect(drv.clickedStops.length).toBeGreaterThan(0);
    expect(drv.readState()?.active).toMatchObject({ stopped: true, uncertain: true });
    expect(drv.calls.filter(c => c.type === 'gemini_tool_step')).toHaveLength(0);
  });

  it('recovers a completed receipt after a timeout without repeating dispatch', async () => {
    const turn = 'r_late_receipt';
    const drv = mountDriver({ url: 'https://gemini.google.com/app/aaaa1111bbbb2222',
      html: `<!doctype html><body>${BASE_COMPOSER}<section data-test-id="model-response" data-turn-status="settled"><div data-model-response-turn-id="${turn}">request</div></section></body>`,
      initialState: { owner: 'gem-owner-1', handledTurns: [], active: {
        inputId: INPUT_ID, conversationId: CID_A, purpose: 'user', tag: TAG, ackDone: true, sentEcho: true,
        activeTurnId: turn, pendingTurnId: turn, pendingResult: true, resultDeliveryPending: false,
        pendingCalls: [{ callId: 'call_late', tool: 'read', surface: 'core' }], uncertain: true, stopped: false
      } },
      onMessage: (type, payload) => type === 'gemini_tool_step' && payload.action === 'recover'
        ? { ok: true, status: 200, data: { status: 'completed', tool: 'read', surface: 'core', result: { content: [{ type: 'text', text: 'late result' }] } } }
        : { ok: true, status: 200, data: { ok: true } },
      onSendClick: (doc, text) => appendUser(doc, text)
    });
    await drv.flush(30);
    expect(drv.calls.filter(c => c.type === 'gemini_tool_step').map(c => c.payload.action)).toEqual(['recover']);
    expect(drv.clickedSends).toHaveLength(1);
    expect(drv.clickedSends[0]).toContain('late result');
    expect(drv.readState()?.active?.uncertain).toBe(false);
  });

  it('does not acknowledge a Goal send from an older matching user-query', async () => {
    const turn = 'r_goal_stale_echo', token = 'goal-token';
    const prefix = `COS-GOAL ${TAG} ${token}`;
    const drv = mountDriver({
      url: 'https://gemini.google.com/app/aaaa1111bbbb2222',
      html: `<!doctype html><body>${BASE_COMPOSER}<section data-test-id="user-query"><div data-testid="user-prompt-content">${prefix} old</div></section><section data-test-id="model-response" data-turn-status="settled"><div data-model-response-turn-id="${turn}">done</div></section></body>`,
      initialState: {owner:'gem-owner-1', handledTurns:[], active:{inputId:INPUT_ID,conversationId:CID_A,purpose:'user',tag:TAG,ackDone:true,sentEcho:true,goalAwaiting:{turnId:turn,prefix,token,reply:'continue',echoBaseline:1},uncertain:false,stopped:false}},
      onMessage: type => type === 'gemini_goal_ack' ? {ok:true,status:200,data:{acknowledged:true}} : {ok:true,status:200,data:{}}
    });
    await drv.flush(20);
    expect(drv.calls.filter(c=>c.type==='gemini_goal_ack')).toHaveLength(0);
    expect(drv.clickedSends).toHaveLength(0);
    appendUser(drv.doc, prefix+' fresh');
    await drv.runNextTick(20);
    expect(drv.calls.filter(c=>c.type==='gemini_goal_ack')).toHaveLength(1);
  });

  it('does not mark a Goal continuation as clicked when preparation failed', async () => {
    const turn = 'r_goal_prepare';
    const drv = mountDriver({ url: 'https://gemini.google.com/app/aaaa1111bbbb2222', nativeEditRefused: true,
      html: `<!doctype html><body>${BASE_COMPOSER}<section data-test-id="model-response" data-turn-status="settled"><div data-model-response-turn-id="${turn}">done</div></section></body>`,
      initialState: { owner: 'gem-owner-1', handledTurns: [], active: {
        inputId: INPUT_ID, conversationId: CID_A, purpose: 'user', tag: TAG, ackDone: true, sentEcho: true,
        goalAwaiting: { turnId: turn }, uncertain: false, stopped: false
      } },
      onMessage: type => type === 'gemini_activity' ? { ok: true, status: 200, data: { goal: {
        enabled: true, hasKey: true, pending: { turnId: turn },
        draft: { turnId: turn, token: 'goal-token', stage: 'ready', reply: 'continue' }
      } } } : { ok: true, status: 200, data: { ok: true } }
    });
    await drv.flush(30);
    expect(drv.clickedSends).toHaveLength(0);
    expect((drv.readState()?.active?.goalAwaiting as { prefix?: string }).prefix).toBeUndefined();
  });
  it('reports the exact native Gemini picker for an owned chat without invoking the ChatGPT catalog', async () => {
    const drv = mountDriver({ url: 'https://gemini.google.com/app/aaaa1111bbbb2222',
      html: `<!doctype html><body>${BASE_COMPOSER}<button data-test-id="bard-mode-menu-button">Gemini Pro</button></body>`,
      initialState: {owner:'gem-owner-1', handledTurns:[], active:{inputId:INPUT_ID,conversationId:CID_A,purpose:'user',ackDone:true,stopped:true}},
      onMessage: () => ({ ok: true, status: 200, data: { ok: true } }) });
    await drv.flush(20);
    await drv.runNextTick(10);
    const seen = drv.calls.filter(call => call.type === 'gemini_events' && JSON.stringify(call.payload).includes('model_selection'));
    expect(seen).toHaveLength(1);
    expect(seen[0]!.payload.events).toMatchObject([{ kind: 'model_selection', model: 'Gemini Pro' }]);
    expect(drv.clickedSends).toHaveLength(0);
  });
  it('holds completed large receipts before Send when the file picker is absent, rather than marking a click uncertain', async () => {
    const drv = mountDriver({
      url: 'https://gemini.google.com/app/aaaa1111bbbb2222', html: `<!doctype html><body>${BASE_COMPOSER}<section data-test-id="model-response" data-turn-status="settled"><div data-model-response-turn-id="r_large">Tool request</div></section></body>`,
      initialState: { owner: 'gem-owner-1', handledTurns: [], active: {
        inputId: INPUT_ID, conversationId: CID_A, purpose: 'user', tag: TAG, sentEcho: true, ackDone: true,
        activeTurnId: 'r_large', pendingTurnId: 'r_large', pendingResult: true, resultDeliveryPending: false,
        pendingCalls: [{ callId: 'call_large', tool: 'read', surface: 'core' }]
      } },
      onMessage: (type, payload) => type === 'gemini_tool_step' && payload.action === 'recover'
        ? { ok: true, status: 200, data: { status: 'completed', tool: 'read', surface: 'core', result: { content: [{ type: 'text', text: 'x'.repeat(40_000) }] } } }
        : type === 'gemini_upload_result' ? { ok: false, error: 'gemini_file_chooser_unconfirmed' }
        : { ok: true, status: 200, data: {} }
    });
    await drv.flush(20);
    expect(drv.readState()?.active).toMatchObject({ pendingResult: true, resultDeliveryPending: false, uncertain: false, preparationFailed: true, lastError: 'gemini_file_chooser_unconfirmed' });
    expect(drv.clickedSends).toHaveLength(0);
    const count = drv.calls.filter(c => c.type === 'gemini_tool_step').length;
    await drv.runNextTick(15);
    expect(drv.calls.filter(c => c.type === 'gemini_tool_step')).toHaveLength(count);
    expect(drv.calls.some(c => c.type === 'gemini_events' && JSON.stringify(c.payload).includes('gemini_file_chooser_unconfirmed'))).toBe(true);
    expect(drv.calls.filter(c => c.type === 'gemini_upload_result')).toHaveLength(1);
    expect(drv.wake({ type: 'clf-gemini-driver-ping' })).toMatchObject({ deliveryUnsafe: false, busy: false });
  });
  it('does not send a recovered receipt if upload resumes before the click', async () => {
    const drv = mountDriver({
      url: 'https://gemini.google.com/app/aaaa1111bbbb2222',
      html: `<!doctype html><body><div id="composer">${BASE_COMPOSER}</div><section data-test-id="model-response" data-turn-status="settled"><div data-model-response-turn-id="r_large">Tool request</div></section></body>`,
      initialState: { owner: 'gem-owner-1', handledTurns: [], active: {
        inputId: INPUT_ID, conversationId: CID_A, purpose: 'user', tag: TAG, sentEcho: true, ackDone: true,
        activeTurnId: 'r_large', pendingTurnId: 'r_large', pendingResult: true, resultDeliveryPending: false,
        pendingCalls: [{ callId: 'call_large', tool: 'read', surface: 'core' }]
      } },
      onMessage: (type, payload, doc) => {
        if (type === 'gemini_tool_step' && payload.action === 'recover') return { ok: true, status: 200, data: { status: 'completed', tool: 'read', surface: 'core', result: { content: [{ type: 'text', text: 'x'.repeat(40_000) }] } } };
        if (type === 'gemini_upload_result') {
          const chip = doc.createElement('span'); chip.textContent = String(payload.filename); doc.querySelector('#composer')!.append(chip);
        }
        if (type === 'gemini_send_guard') {
          const progress = doc.createElement('div'); progress.setAttribute('role', 'progressbar'); doc.querySelector('#composer')!.append(progress);
        }
        return { ok: true, status: 200, data: {} };
      }
    });
    await drv.flush(35);
    expect(drv.clickedSends).toHaveLength(0);
    expect(drv.readState()?.active).toMatchObject({ pendingResult: true, resultDeliveryPending: false });
  });
  it('sends a large recovered receipt once after the exact native attachment chip appears', async () => {
    const drv = mountDriver({
      url: 'https://gemini.google.com/app/aaaa1111bbbb2222',
      html: `<!doctype html><body><div id="composer">${BASE_COMPOSER}</div><section data-test-id="model-response" data-turn-status="settled"><div data-model-response-turn-id="r_large">Tool request</div></section></body>`,
      initialState: { owner: 'gem-owner-1', handledTurns: [], active: {
        inputId: INPUT_ID, conversationId: CID_A, purpose: 'user', tag: TAG, sentEcho: true, ackDone: true,
        activeTurnId: 'r_large', pendingTurnId: 'r_large', pendingResult: true, resultDeliveryPending: false,
        pendingCalls: [{ callId: 'call_large', tool: 'read', surface: 'core' }]
      } },
      onMessage: (type, payload, doc) => {
        if (type === 'gemini_tool_step' && payload.action === 'recover')
          return { ok: true, status: 200, data: { status: 'completed', tool: 'read', surface: 'core', result: { content: [{ type: 'text', text: 'x'.repeat(40_000) }] } } };
        if (type === 'gemini_upload_result') {
          const chip = doc.createElement('span');
          chip.textContent = String(payload.filename);
          doc.querySelector('#composer')!.append(chip);
          return { ok: true };
        }
        return { ok: true, status: 200, data: {} };
      },
      onSendClick: (doc, text) => {
        appendUser(doc, text);
        const chip = doc.createElement('span');
        chip.textContent = 'cos-result-11111111-r_large.txt';
        doc.querySelectorAll('section[data-test-id="user-query"]').item(0).append(chip);
      }
    });
    await drv.flush(30);
    expect(drv.clickedSends).toHaveLength(1);
    expect(drv.clickedSends[0]).toContain('cos-result-11111111-r_large.txt');
    expect(drv.calls.filter(c => c.type === 'gemini_tool_step').map(c => c.payload.action)).toEqual(['recover']);
    expect(drv.readState()?.active?.pendingResult).toBe(false);
  });
  it.each(['all', 'missing', 'foreign', 'echo-missing'])('delivers recovered MCP image bytes as a native manifest (%s)', async mode => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const names = ['cos-result-11111111-r_img.txt', 'cos-result-11111111-r_img-image-1.png'];
    const drv = mountDriver({
      url: 'https://gemini.google.com/app/aaaa1111bbbb2222', html: `<!doctype html><body><div id="composer">${BASE_COMPOSER}</div><section data-test-id="model-response" data-turn-status="settled"><div data-model-response-turn-id="r_img">Tool request</div></section></body>`,
      initialState: { owner: 'gem-owner-1', handledTurns: [], active: {
        inputId: INPUT_ID, conversationId: CID_A, purpose: 'user', tag: TAG, sentEcho: true, ackDone: true,
        activeTurnId: 'r_img', pendingTurnId: 'r_img', pendingResult: true, resultDeliveryPending: false,
        pendingCalls: [{ callId: 'call_img', tool: 'view_image', surface: 'core' }]
      } },
      onMessage: (type, payload, doc) => {
        if (type === 'gemini_tool_step' && payload.action === 'recover') return { ok: true, status: 200, data: { status: 'completed', tool: 'view_image', surface: 'core', result: { content: [{ type: 'image', mimeType: 'image/png', data: png }] } } };
        if (type === 'gemini_upload_result') {
          expect(payload.kind).toBe('result-files'); expect(payload.filenames).toEqual(names);
          for (const name of (mode === 'missing' ? names.slice(0, 1) : mode === 'foreign' ? [...names, 'foreign.png'] : names)) {
            const tile = doc.createElement('div'); tile.setAttribute('data-test-id', 'attachment-tile');
            const img = doc.createElement('img'); img.alt = name; tile.append(img);
            doc.querySelector('#composer')!.append(tile);
          }
          return { ok: true, filenames: names };
        }
        return { ok: true, status: 200, data: {} };
      },
      onSendClick: (doc, text) => {
        appendUser(doc, text);
        const tiles = [...doc.querySelectorAll('[data-test-id="attachment-tile"]')];
        doc.querySelector('section[data-test-id="user-query"]')!.append(...(mode === 'echo-missing' ? tiles.slice(0, 1) : tiles));
      }
    });
    await drv.flush(80);
    expect(drv.clickedSends).toHaveLength(mode === 'all' || mode === 'echo-missing' ? 1 : 0);
    if (drv.clickedSends.length) expect(drv.clickedSends[0]).not.toContain(png);
    expect(drv.readState()?.active?.pendingResult).toBe(mode !== 'all');
    expect(drv.calls.filter(c => c.type === 'gemini_tool_step').map(c => c.payload.action)).toEqual(['recover']);
  });
  it('does NOT clear pendingResult when deliverAndConfirm returns false during reload recovery', async () => {
    const drv = mountDriver({
      url: `https://gemini.google.com/app/aaaa1111bbbb2222`,
      html: `<!doctype html><body>${BASE_COMPOSER}<section data-test-id="model-response" data-turn-status="settled"><div data-model-response-turn-id="r_tool_turn_1">Tool call</div></section></body>`,
      initialState: {
        owner: 'gem-owner-1',
        active: {
          inputId: INPUT_ID,
          conversationId: CID_A,
          purpose: 'user',
          tag: TAG,
          echoPrefix: `COS-TASK ${TAG}`,
          baselineSectionCount: 0,
          baselineUserQueryCount: 0,
          baselineTurnId: null,
          sentEcho: true,
          deliveryPending: false,
          ackDone: true,
          turnStarted: true,
          activeTurnId: 'r_tool_turn_1',
          pendingTurnId: 'r_tool_turn_1',
          pendingCalls: [{ callId: 'call_read_1', tool: 'read', surface: 'core' }],
          pendingResult: true,
          resultEchoPrefix: null,
          resultDeliveryPending: false,
          uncertain: false,
          stopped: false
        },
        handledTurns: []
      },
      // Simulate send click succeeding in DOM without any user-query echo ever appearing.
      onSendClick: () => {},
      onMessage: (type, payload) => {
        if (type === 'register_document') return { ok: true };
        if (type === 'gemini_activity') return { ok: true, status: 200, data: {} };
        if (type === 'gemini_tool_step' && payload.action === 'recover') {
          return { ok: true, status: 200, data: { status: 'completed', tool: 'read', surface: 'core', result: { content: [{ type: 'text', text: 'ok' }] } } };
        }
        return { ok: true, status: 200, data: { ok: true } };
      }
    });

    await vi.waitFor(() => {
      const state = drv.readState();
      expect(state?.active?.uncertain).toBe(true);
    }, { timeout: 3000, interval: 10 });
    // It should have attempted recovery (NOT dispatch) and clicked send once.
    expect(drv.calls.some(c => c.type === 'gemini_tool_step' && c.payload.action === 'dispatch')).toBe(false);
    expect(drv.calls.some(c => c.type === 'gemini_tool_step' && c.payload.action === 'recover')).toBe(true);
    expect(drv.clickedSends).toHaveLength(1);

    // Unconfirmed echo MUST keep pendingResult === true and halt as uncertain (never falsely cleared!).
    const state = drv.readState();
    expect(state?.active?.pendingResult).toBe(true);
    expect(state?.active?.resultDeliveryPending).toBe(true);
    expect(state?.active?.uncertain).toBe(true);
    expect(drv.wake({ type: 'clf-gemini-driver-ping' })).toMatchObject({ deliveryUnsafe: true, busy: true });

    // A subsequent tick MUST NOT click send again while echo is still missing.
    await drv.runNextTick(15);
    expect(drv.clickedSends).toHaveLength(1);
  });

  it('waits for the exact source turn to hydrate before recovering a result that never attempted Send', async () => {
    const initial: StoredState={owner:'gem-owner-1',handledTurns:[],active:{
      inputId:INPUT_ID,conversationId:CID_A,purpose:'user',tag:TAG,sentEcho:true,ackDone:true,
      pendingResult:true,pendingTurnId:'r_hydrate_source',pendingCalls:[{callId:'call_hydrate',tool:'read',surface:'core'}],
      resultDeliveryPending:false,turnStarted:true,activeTurnId:'r_hydrate_source'
    }};
    const drv=mountDriver({url:'https://gemini.google.com/app/aaaa1111bbbb2222',html:'<!doctype html><body>'+BASE_COMPOSER+'</body>',initialState:initial,onSendClick:appendUser,onMessage(type,payload){
      if(type==='gemini_tool_step'&&payload.action==='recover')return {ok:true,status:200,data:{status:'completed',tool:'read',surface:'core',result:{content:[{type:'text',text:'ok'}]}}};
      return {ok:true,status:200,data:{ok:true}};
    }});
    await drv.flush(20);
    expect(drv.clickedSends).toHaveLength(0);
    expect(drv.calls.filter(c=>c.type==='gemini_tool_step')).toHaveLength(0);
    appendModel(drv.doc,'r_hydrate_source','Tool call');
    await drv.runNextTick(20);
    expect(drv.clickedSends).toHaveLength(1);
    expect(drv.calls.filter(c=>c.type==='gemini_tool_step').map(c=>c.payload.action)).toEqual(['recover']);
  });

  it('does NOT re-click send after reload when resultDeliveryPending is already true and echo is absent, and clears once echo hydrates', async () => {
    const resultPrefix = `COS-TOOL-RESULT ${TAG} r_tool_turn_1`;
    const drv = mountDriver({
      url: `https://gemini.google.com/app/aaaa1111bbbb2222`,
      html: `<!doctype html><body>${BASE_COMPOSER}</body>`,
      initialState: {
        owner: 'gem-owner-1',
        active: {
          inputId: INPUT_ID,
          conversationId: CID_A,
          purpose: 'user',
          tag: TAG,
          echoPrefix: `COS-TASK ${TAG}`,
          baselineSectionCount: 0,
          baselineUserQueryCount: 0,
          baselineTurnId: null,
          sentEcho: true,
          deliveryPending: false,
          ackDone: true,
          turnStarted: true,
          activeTurnId: 'r_tool_turn_1',
          pendingTurnId: 'r_tool_turn_1',
          pendingCalls: [{ callId: 'call_patch_1', tool: 'apply_patch', surface: 'core' }],
          pendingResult: true,
          resultEchoPrefix: resultPrefix,
          resultDeliveryPending: true,
          uncertain: false,
          stopped: false
        },
        handledTurns: []
      },
      onMessage: (type) => {
        if (type === 'register_document') return { ok: true };
        if (type === 'gemini_activity') return { ok: true, status: 200, data: {} };
        return { ok: true, status: 200, data: { ok: true } };
      }
    });

    await drv.flush(15);
    expect(drv.clickedSends).toHaveLength(0);
    expect(drv.calls.some(c => c.type === 'gemini_tool_step')).toBe(false);
    expect(drv.readState()?.active?.pendingResult).toBe(true);
    expect(drv.readState()?.active?.uncertain).toBe(true);

    // Now simulate Gemini hydrating the confirmed tool-result message later.
    appendUser(drv.doc, `${resultPrefix}\n{"results":[]}`);
    await drv.runNextTick(15);
    expect(drv.clickedSends).toHaveLength(0);
    expect(drv.readState()?.active?.pendingResult).toBe(false);
    expect(drv.readState()?.active?.resultDeliveryPending).toBe(false);
    expect(drv.readState()?.active?.uncertain).toBe(false);
    expect(drv.readState()?.handledTurns).toContain('r_tool_turn_1');
  });

  it('answers the recorder recovery ping without dispatching or sending anything', async () => {
    const drv = mountDriver({
      url: 'https://gemini.google.com/app/aaaa1111bbbb2222',
      html: `<!doctype html><body>${BASE_COMPOSER}</body>`,
      onMessage: type => type === 'register_document' ? { ok: true } : { ok: true, data: { nextInputId: null } }
    });
    await drv.flush();
    const before = drv.calls.length;
    expect(drv.wake({ type: 'clf-gemini-driver-ping' })).toEqual({ ok: true, geminiDriverVersion: 1, documentUrl: 'https://gemini.google.com/app/aaaa1111bbbb2222', busy: false, deliveryUnsafe: false });
    expect(drv.calls).toHaveLength(before);
    expect(drv.clickedSends).toHaveLength(0);
  });

  it('wakes an exact Gemini tab on the native desktop-input offer without waiting for its interval', async () => {
    let offered = false;
    const drv = mountDriver({
      url: 'https://gemini.google.com/app/aaaa1111bbbb2222',
      html: `<!doctype html><body>${BASE_COMPOSER}</body>`,
      onSendClick: (doc, text) => appendUser(doc, text),
      onMessage: (type) => {
        if (type === 'register_document') return { ok: true };
        if (type === 'gemini_activity') return { ok: true, status: 200, data: { nextInputId: offered ? INPUT_ID : null } };
        if (type === 'gemini_claim') return { ok: true, status: 200, data: { input: { id: INPUT_ID, conversationId: CID_A, purpose: 'user', text: 'queued message' } } };
        return { ok: true, status: 200, data: { ok: true } };
      }
    });
    await drv.flush(15);
    offered = true;
    drv.wake({ type: 'clf-desktop-input', id: INPUT_ID, conversationId: 'gemini-other1234' });
    await drv.flush(10);
    expect(drv.clickedSends).toHaveLength(0);
    drv.wake({ type: 'clf-desktop-input', id: INPUT_ID, conversationId: CID_A });
    await drv.flush(15);
    expect(drv.clickedSends).toHaveLength(1);
    expect(drv.calls.filter(c => c.type === 'gemini_claim')).toHaveLength(1);
  });

  it('waits for the Gemini composer to mount before claiming a queued cold opening', async () => {
    const drv = mountDriver({
      url: `https://gemini.google.com/app?cos-input=${INPUT_ID}`,
      html: '<!doctype html><body></body>',
      onSendClick: (doc, text) => { appendUser(doc, text); doc.defaultView!.history.replaceState(null, '', '/app/aaaa1111bbbb2222'); },
      onMessage: (type) => {
        if (type === 'register_document') return { ok: true };
        if (type === 'gemini_claim') return { ok: true, status: 200, data: { input: { id: INPUT_ID, purpose: 'user', text: 'new task' } } };
        return { ok: true, status: 200, data: { ok: true } };
      }
    });
    await drv.flush(15);
    expect(drv.calls.filter(c => c.type === 'gemini_claim')).toHaveLength(0);
    expect(drv.calls.filter(c => c.type === 'gemini_fail')).toHaveLength(0);
    drv.doc.body.insertAdjacentHTML('beforeend', BASE_COMPOSER);
    await drv.runNextTick(15);
    expect(drv.calls.filter(c => c.type === 'gemini_claim')).toHaveLength(1);
    expect(drv.clickedSends).toHaveLength(1);
    expect(drv.calls.filter(c => c.type === 'gemini_ack')).toHaveLength(1);
    expect(drv.calls.find(c => c.type === 'gemini_claim')?.payload.requiresAuthorization).toBe(true);
    expect(drv.calls.findIndex(c => c.type === 'gemini_authorize')).toBeLessThan(drv.calls.findIndex(c => c.type === 'gemini_ack'));
    const prompt = drv.clickedSends[0]!;
    expect(prompt).toContain('Do not use Git unified diff range headers');
    const patchExample = prompt.split('\n').find(line => line.startsWith('Example apply_patch args: '));
    expect(JSON.parse(patchExample!.slice('Example apply_patch args: '.length))).toEqual({
      patch: '*** Begin Patch\n*** Update File: /project/file.ts\n@@\n-oldLine\n+newLine\n*** End Patch'
    });
    expect(prompt).toContain('relative paths inside cmd');
    expect(prompt).toContain('write_stdin');
    expect(prompt).toContain('inspect the actual exit_code');
    expect(prompt).toContain('fresh read');
  });

  it('attaches a long claimed opening before authorizing Send, without inserting the long text', async () => {
    const full = 'Full instructions and task. '.repeat(2500);
    let filename = '';
    const drv = mountDriver({
      url: `https://gemini.google.com/app?cos-input=${INPUT_ID}`,
      html: `<!doctype html><body><div id="composer">${BASE_COMPOSER}</div></body>`,
      onMessage: (type, payload, doc) => {
        if (type === 'gemini_claim') return { ok: true, status: 200, data: { input: { id: INPUT_ID, purpose: 'user', text: full } } };
        if (type === 'gemini_upload_result') {
          expect(payload.kind).toBe('input');
          expect(payload.conversationId).toBeNull();
          filename = String(payload.filename);
          const chip = doc.createElement('span'); chip.textContent = filename; doc.querySelector('#composer')!.append(chip);
          return { ok: true };
        }
        return { ok: true, status: 200, data: { ok: true } };
      },
      onSendClick: (doc, text) => {
        appendUser(doc, text);
        const chip = doc.createElement('span'); chip.textContent = filename;
        doc.querySelector('section[data-test-id="user-query"]')!.append(chip);
        doc.defaultView!.history.replaceState(null, '', '/app/aaaa1111bbbb2222');
      }
    });
    await drv.flush(40);
    expect(drv.calls.filter(c => c.type === 'gemini_upload_result')).toHaveLength(1);
    expect(drv.clickedSends).toHaveLength(1);
    expect(drv.clickedSends[0]).toContain(filename);
    expect(drv.clickedSends[0]!.length).toBeLessThan(3000);
    expect(drv.calls.findIndex(c => c.type === 'gemini_upload_result')).toBeLessThan(drv.calls.findIndex(c => c.type === 'gemini_authorize'));
    expect(drv.calls.filter(c => c.type === 'gemini_ack')).toHaveLength(1);
  });

  it('never authorizes a long input when its exact attachment cannot be verified', async () => {
    const drv = mountDriver({
      url: `https://gemini.google.com/app?cos-input=${INPUT_ID}`,
      html: `<!doctype html><body><div id="composer">${BASE_COMPOSER}</div></body>`,
      onMessage: type => type === 'gemini_claim'
        ? { ok: true, status: 200, data: { input: { id: INPUT_ID, purpose: 'user', text: 'x'.repeat(66_000) } } }
        : type === 'gemini_upload_result' ? { ok: false, error: 'gemini_file_chooser_unconfirmed' }
          : { ok: true, status: 200, data: { ok: true } }
    });
    await drv.flush(40);
    expect(drv.clickedSends).toHaveLength(0);
    expect(drv.calls.some(c => c.type === 'gemini_authorize')).toBe(false);
    expect(drv.calls.find(c => c.type === 'gemini_fail')?.payload.error).toBe('gemini_file_chooser_unconfirmed');
  });

  it('does not acknowledge a recovered long opening from a text-only echo', async () => {
    const drv = mountDriver({
      url: 'https://gemini.google.com/app/aaaa1111bbbb2222',
      html: `<!doctype html><body>${BASE_COMPOSER}<section data-test-id="user-query"><div data-testid="user-prompt-content">COS-TASK ${TAG} read attached file</div></section></body>`,
      initialState: { owner: 'gem-owner-1', handledTurns: [], active: {
        inputId: INPUT_ID, conversationId: CID_A, purpose: 'user', tag: TAG, echoPrefix: `COS-TASK ${TAG}`,
        initialFilename: 'cos-task-exact.txt', sentEcho: false, deliveryPending: true, ackDone: false
      }},
      onMessage: () => ({ ok: true, status: 200, data: { ok: true } })
    });
    await drv.flush(30);
    expect(drv.clickedSends).toHaveLength(0);
    expect(drv.calls.some(c => c.type === 'gemini_ack')).toBe(false);
    expect(drv.readState()?.active?.uncertain).toBe(true);
    const chip = drv.doc.createElement('span');
    chip.textContent = 'cos-task-exact.txt';
    drv.doc.querySelector('section[data-test-id="user-query"]')!.append(chip);
    await drv.runNextTick(20);
    expect(drv.clickedSends).toHaveLength(0);
    expect(drv.calls.filter(c => c.type === 'gemini_ack')).toHaveLength(1);
    expect(drv.readState()?.active).toMatchObject({sentEcho:true,ackDone:true,uncertain:false});
  });

  it('never clicks Send when Gemini opening authorization is refused', async () => {
    const drv = mountDriver({
      url: `https://gemini.google.com/app?cos-input=${INPUT_ID}`,
      html: `<!doctype html><body>${BASE_COMPOSER}</body>`,
      onMessage: type => type === 'gemini_claim'
        ? { ok: true, status: 200, data: { input: { id: INPUT_ID, purpose: 'user', text: 'not yet' } } }
        : type === 'gemini_authorize' ? { ok: true, status: 200, data: { ok: false } } : { ok: true, status: 200, data: { ok: true } }
    });
    await drv.flush(20);
    expect(drv.clickedSends).toHaveLength(0);
    expect(drv.calls.find(c => c.type === 'gemini_fail')?.payload.error).toBe('gemini_send_authority_withdrawn');
  });
  it('preserves a stale failed draft instead of merging old and new COS tags', async () => {
    const drv = mountDriver({
      url: `https://gemini.google.com/app?cos-input=${INPUT_ID}`,
      html: `<!doctype html><body><div data-test-id="prompt-input" contenteditable="true">COS-TASK e8dfb9f2 old unsent text</div><button data-test-id="send-button">Send</button></body>`,
      onMessage: type => type === 'gemini_claim'
        ? { ok: true, status: 200, data: { input: { id: INPUT_ID, purpose: 'user', text: 'new task' } } }
        : { ok: true, status: 200, data: { ok: true } }
    });
    await drv.flush(20);
    expect(drv.clickedSends).toHaveLength(0);
    expect(drv.doc.querySelector('[data-test-id="prompt-input"]')?.textContent).toContain('COS-TASK e8dfb9f2');
    expect(drv.calls.some(c => c.type === 'gemini_authorize')).toBe(false);
    expect(drv.calls.find(c => c.type === 'gemini_fail')?.payload.error).toBe('gemini_existing_draft');
  });
  it('never authorizes Send or falls back to a DOM write when native insertion cannot obtain its transport', async () => {
    const drv = mountDriver({ url: `https://gemini.google.com/app?cos-input=${INPUT_ID}`,
      html: `<!doctype html><body>${BASE_COMPOSER}</body>`, nativeEditRefused: true,
      onMessage: type => type === 'gemini_claim'
        ? { ok: true, status: 200, data: { input: { id: INPUT_ID, purpose: 'user', text: 'new task' } } }
        : { ok: true, status: 200, data: { ok: true } } });
    await drv.flush(20);
    expect(drv.calls.filter(c => c.type === 'gemini_insert_text')).toHaveLength(1);
    expect(drv.clickedSends).toHaveLength(0);
    expect(drv.calls.some(c => c.type === 'gemini_authorize')).toBe(false);
    expect(drv.calls.find(c => c.type === 'gemini_fail')?.payload.error).toBe('gemini_edit_transport_unavailable');
    expect(drv.doc.querySelector('[data-test-id="prompt-input"]')?.textContent).toBe('');
  });
  it('refuses to send when the editor inserts reordered text from a prior draft', async () => {
    const drv = mountDriver({
      url: `https://gemini.google.com/app?cos-input=${INPUT_ID}`, html: `<!doctype html><body>${BASE_COMPOSER}</body>`,
      onMessage: (type, _payload, doc) => {
        if (type === 'gemini_claim') {
          const editor = doc.querySelector('[data-test-id="prompt-input"]')!;
          editor.addEventListener('input', () => { editor.textContent = 'COS-FINISH 11111111 COS-TASK e8dfb9f2 old text'; }, { once: true });
          return { ok: true, status: 200, data: { input: { id: INPUT_ID, purpose: 'user', text: 'new task' } } };
        }
        return { ok: true, status: 200, data: { ok: true } };
      }
    });
    await drv.flush(35);
    expect(drv.clickedSends).toHaveLength(0);
    expect(drv.calls.some(c => c.type === 'gemini_authorize')).toBe(false);
    expect(drv.calls.find(c => c.type === 'gemini_fail')?.payload.error).toBe('gemini_send_draft_changed');
  });

  it('allows an ordinary new-chat send when Gemini remounts and reflows the composer during insertion', async () => {
    const drv = mountDriver({
      url: `https://gemini.google.com/app?cos-input=${INPUT_ID}`,
      html: `<!doctype html><body>${BASE_COMPOSER}</body>`,
      onSendClick: (doc, text) => { appendUser(doc, text); doc.defaultView!.history.replaceState(null, '', '/app/aaaa1111bbbb2222'); },
      onMessage: (type, _payload, doc) => {
        if (type === 'gemini_claim') {
          const editor = doc.querySelector('[data-test-id="prompt-input"]')!;
          editor.addEventListener('input', () => {
            const next = editor.cloneNode(true) as HTMLElement;
            next.textContent = editor.textContent!.replace(/\n/g, '\n\n');
            editor.replaceWith(next);
          }, { once: true });
          return { ok: true, status: 200, data: { input: { id: INPUT_ID, purpose: 'user', text: 'new task' } } };
        }
        return { ok: true, status: 200, data: { ok: true } };
      }
    });
    await drv.flush(35);
    expect(drv.clickedSends).toHaveLength(1);
    expect(drv.calls.filter(c => c.type === 'gemini_fail')).toHaveLength(0);
    expect(drv.calls.filter(c => c.type === 'gemini_ack')).toHaveLength(1);
  });

  it('ignores a stale pre-existing model response when a new input is claimed (executor and decision)', async () => {
    // Existing settled response from an OLD turn already sits in DOM.
    const drv = mountDriver({
      url: `https://gemini.google.com/app/aaaa1111bbbb2222`,
      html: `<!doctype html><body>
        ${BASE_COMPOSER}
        <section data-test-id="user-query"><div data-testid="user-prompt-content">old question</div></section>
        <section data-test-id="model-response" data-turn-status="settled">
          <div data-model-response-turn-id="r_old_stale_turn">COS-FINISH ${TAG}\nstale answer</div>
        </section>
      </body>`,
      onSendClick: (doc, text) => {
        // Only echo the user prompt; model has NOT replied yet!
        appendUser(doc, text);
      },
      onMessage: (type) => {
        if (type === 'register_document') return { ok: true };
        if (type === 'gemini_claim') {
          return { ok: true, status: 200, data: { input: { id: INPUT_ID, conversationId: CID_A, purpose: 'user', text: 'new task' } } };
        }
        if (type === 'gemini_ack') return { ok: true, status: 200, data: { ok: true } };
        if (type === 'gemini_activity') return { ok: true, status: 200, data: { nextInputId: INPUT_ID } };
        return { ok: true, status: 200, data: { ok: true } };
      }
    });

    await drv.flush(15);
    expect(drv.clickedSends).toHaveLength(1);
    expect(drv.calls.some(c => c.type === 'gemini_ack')).toBe(true);

    // Next tick: old stale model-response is still visible (before Gemini creates the new turn).
    await drv.runNextTick(15);
    expect(drv.calls.some(c => c.type === 'gemini_events')).toBe(false);
    expect(drv.calls.some(c => c.type === 'gemini_tool_step')).toBe(false);
    expect(drv.readState()?.active).not.toBeNull();

    // Only once a strictly NEW model response appears does the driver record completion.
    appendModel(drv.doc, 'r_new_real_turn', `COS-FINISH ${TAG}\nreal fresh answer`);
    await drv.runNextTick(15);
    const ev = drv.calls.find(c => c.type === 'gemini_events' && Array.isArray(c.payload.events) && (c.payload.events as Array<{ kind: string }>).some(e => e.kind === 'turn_end'));
    expect(ev).toBeDefined();
    expect(JSON.stringify(ev?.payload)).toContain('real fresh answer');
    expect(drv.readState()?.active).toBeNull();
  });

  it('accepts the next response already hydrated when a tool result is confirmed, without re-running the first call', async () => {
    const resultPrefix = `COS-TOOL-RESULT ${TAG} r_first_tool`;
    const dispatched: string[] = [];
    const drv = mountDriver({
      url: 'https://gemini.google.com/app/aaaa1111bbbb2222',
      html: `<!doctype html><body>${BASE_COMPOSER}
        <section data-test-id="user-query"><div data-testid="user-prompt-content">COS-TASK ${TAG} fix</div></section>
        <section data-test-id="model-response" data-turn-status="settled"><div data-model-response-turn-id="r_first_tool">COS-TOOL-CALL ${TAG} {"tool":"read","args":{},"callId":"call_first"}</div></section>
        <section data-test-id="user-query"><div data-testid="user-prompt-content">${resultPrefix} {"results":[]}</div></section>
        <section data-test-id="model-response" data-turn-status="settled"><div data-model-response-turn-id="r_second_tool">COS-TOOL-CALL ${TAG} {"tool":"read","args":{},"callId":"call_second"}</div></section>
      </body>`,
      initialState: { owner: 'gem-owner-1', handledTurns: [], active: {
        inputId: INPUT_ID, conversationId: CID_A, purpose: 'user', tag: TAG, echoPrefix: `COS-TASK ${TAG}`,
        baselineSectionCount: 0, baselineUserQueryCount: 0, baselineTurnId: null,
        sentEcho: true, deliveryPending: false, ackDone: true, turnStarted: true, activeTurnId: 'r_first_tool',
        pendingTurnId: 'r_first_tool', pendingCalls: [{ callId: 'call_first', tool: 'read', surface: 'core' }],
        pendingResult: true, resultEchoPrefix: resultPrefix, resultDeliveryPending: true, uncertain: false, stopped: false
      } },
      onMessage: (type, payload) => {
        if (type === 'register_document') return { ok: true };
        if (type === 'gemini_activity') return { ok: true, status: 200, data: {} };
        if (type === 'gemini_tool_step' && payload.action === 'dispatch') dispatched.push(String(payload.callId));
        return { ok: true, status: 200, data: { ok: true, tool: 'read', surface: 'core', result: { content: [] } } };
      },
      onSendClick: (doc, text) => appendUser(doc, text)
    });
    await drv.flush(15);
    expect(drv.readState()?.handledTurns).toContain('r_first_tool');
    await drv.runNextTick(15);
    expect(dispatched).toEqual(['call_second']);
    expect(drv.clickedSends).toHaveLength(1);
  });

  it('picks up the native Goal helper draft for the exact finished Gemini turn and sends it once', async () => {
    const turn = 'r_finished_step';
    const token = 'goal-ready-test';
    let pending = false, drafting = false, acked = false;
    const drv = mountDriver({
      url: 'https://gemini.google.com/app/aaaa1111bbbb2222',
      html: `<!doctype html><body>${BASE_COMPOSER}
        <section data-test-id="user-query"><div data-testid="user-prompt-content">COS-TASK ${TAG} audit</div></section>
        <section data-test-id="model-response" data-turn-status="settled"><div data-model-response-turn-id="${turn}">I read the file but have not fixed it.</div></section>
      </body>`,
      initialState: { owner: 'gem-owner-1', handledTurns: [], active: {
        inputId: INPUT_ID, conversationId: CID_A, purpose: 'user', tag: TAG, echoPrefix: `COS-TASK ${TAG}`,
        baselineSectionCount: 0, baselineUserQueryCount: 0, baselineTurnId: null,
        sentEcho: true, deliveryPending: false, ackDone: true, turnStarted: true, activeTurnId: turn,
        pendingResult: false, uncertain: false, stopped: false
      } },
      onMessage: (type, payload) => {
        if (type === 'register_document') return { ok: true };
        if (type === 'gemini_activity') return { ok: true, status: 200, data: { pendingTools: 0, goal: {
          enabled: true, hasKey: true, pending: pending && !acked ? { turnId: turn } : null,
          draft: drafting && !acked ? { turnId: turn, token, stage: 'ready', reply: 'Patch the proven bug.' } : null
        } } };
        if (type === 'gemini_events' && JSON.stringify(payload).includes('goalEligible')) pending = true;
        if (type === 'gemini_goal_draft') { expect(payload.turnId).toBe(turn); drafting = true; }
        if (type === 'gemini_goal_ack') { expect(payload.token).toBe(token); acked = true; return { ok: true, status: 200, data: { acknowledged: true } }; }
        return { ok: true, status: 200, data: { ok: true } };
      },
      onSendClick: (doc, text) => appendUser(doc, text)
    });
    await drv.flush(15);
    expect(pending).toBe(true);
    await drv.runNextTick(15);
    expect(drafting).toBe(true);
    await drv.runNextTick(15);
    expect(drv.clickedSends).toHaveLength(1);
    expect(drv.clickedSends[0]).toContain('Patch the proven bug.');
    expect(drv.clickedSends[0]).toContain('do not append follow-up or suggested questions (Q1/Q2/Q3)');
    await drv.runNextTick(15);
    expect(acked).toBe(true);
    await drv.runNextTick(15);
    expect(drv.clickedSends).toHaveLength(1);
  });

  it('refuses cross-chat navigation while bound to another conversation', async () => {
    const drv = mountDriver({
      url: `https://gemini.google.com/app/cccc3333dddd4444`,
      html: `<!doctype html><body>
        ${BASE_COMPOSER}
        <section data-test-id="user-query"><div data-testid="user-prompt-content">COS-TASK ${TAG} hello</div></section>
        <section data-test-id="model-response" data-turn-status="settled">
          <div data-model-response-turn-id="r_wrong_chat_1">COS-FINISH ${TAG}\nwrong chat</div>
        </section>
      </body>`,
      initialState: {
        owner: 'gem-owner-1',
        active: {
          inputId: INPUT_ID,
          conversationId: CID_A,
          purpose: 'user',
          tag: TAG,
          echoPrefix: `COS-TASK ${TAG}`,
          baselineSectionCount: 0,
          baselineUserQueryCount: 0,
          baselineTurnId: null,
          sentEcho: true,
          deliveryPending: false,
          ackDone: true,
          turnStarted: false,
          activeTurnId: null,
          pendingTurnId: null,
          pendingCalls: [],
          pendingResult: false,
          resultEchoPrefix: null,
          resultDeliveryPending: false,
          uncertain: false,
          stopped: false
        },
        handledTurns: []
      },
      onMessage: (type) => {
        if (type === 'register_document') return { ok: true };
        return { ok: true };
      }
    });

    await drv.flush(15);
    expect(drv.calls.some(c => c.type === 'gemini_events')).toBe(false);
    expect(drv.calls.some(c => c.type === 'gemini_tool_step')).toBe(false);
    expect(drv.clickedSends).toHaveLength(0);
  });

  it('honors COS /activity stopTurn contract and halts tool batch without emitting turn_end completed', async () => {
    const dispatched: string[] = [];
    let stopActive = false;
    const drv = mountDriver({
      url: `https://gemini.google.com/app/aaaa1111bbbb2222`,
      html: `<!doctype html><body>
        ${BASE_COMPOSER}
        <button data-test-id="stop-button" hidden>Stop</button>
        <section data-test-id="user-query"><div data-testid="user-prompt-content">COS-TASK ${TAG} audit</div></section>
        <section data-test-id="model-response" data-turn-status="settled">
          <div data-model-response-turn-id="r_stop_turn_1">\`\`\`json\nCOS-TOOL-CALL ${TAG} {"calls":[{"tool":"read","args":{"paths":["/p/a.ts"]},"callId":"call_s1"},{"tool":"apply_patch","args":{"patch":"x"},"callId":"call_s2"}]}\n\`\`\`</div>
        </section>
      </body>`,
      initialState: {
        owner: 'gem-owner-1',
        active: {
          inputId: INPUT_ID,
          conversationId: CID_A,
          purpose: 'user',
          tag: TAG,
          echoPrefix: `COS-TASK ${TAG}`,
          baselineSectionCount: 0,
          baselineUserQueryCount: 0,
          baselineTurnId: null,
          sentEcho: true,
          deliveryPending: false,
          ackDone: true,
          turnStarted: true,
          activeTurnId: 'r_stop_turn_1',
          pendingTurnId: null,
          pendingCalls: [],
          pendingResult: false,
          resultEchoPrefix: null,
          resultDeliveryPending: false,
          uncertain: false,
          stopped: false
        },
        handledTurns: []
      },
      onMessage: (type, payload, doc) => {
        if (type === 'register_document') return { ok: true };
        if (type === 'gemini_activity') {
          return { ok: true, status: 200, data: stopActive ? { stopTurn: { turnId: 'r_stop_turn_1', userMessageId: null } } : {} };
        }
        if (type === 'gemini_tool_step' && payload.action === 'dispatch') {
          dispatched.push(String(payload.callId));
          // Stop arrives right after the first call completes and Stop button is visible.
          stopActive = true;
          doc.querySelector('[data-test-id="stop-button"]')?.removeAttribute('hidden');
          return { ok: true, status: 200, data: { ok: true, tool: payload.tool, surface: 'core', result: { content: [{ type: 'text', text: 'data' }] } } };
        }
        return { ok: true, status: 200, data: { ok: true } };
      }
    });

    await drv.flush(20);
    expect(dispatched).toEqual(['call_s1']);
    expect(drv.clickedStops.length).toBeGreaterThanOrEqual(1);
    expect(drv.clickedSends).toHaveLength(0);
    expect(drv.readState()?.active?.stopped).toBe(true);
    expect(drv.calls.some(c => c.type === 'gemini_events' && JSON.stringify(c.payload).includes('turn_end'))).toBe(false);
  });

  it('acknowledges the exact user Stop after Gemini proves the settled turn is no longer generating', async () => {
    const events: unknown[]=[];
    const initial: StoredState={owner:'gem-owner-1',handledTurns:[],active:{
      inputId:INPUT_ID,conversationId:CID_A,purpose:'user',tag:TAG,ackDone:true,sentEcho:true,
      baselineSectionCount:0,baselineUserQueryCount:0,turnStarted:true,activeTurnId:'r_stop_settled',
      pendingResult:false,resultDeliveryPending:false,uncertain:false,stopped:false
    }};
    const html='<!doctype html><body>'+BASE_COMPOSER+'<section data-test-id="user-query"><div data-testid="user-prompt-content">COS-TASK '+TAG+' inspect</div></section><section data-test-id="model-response" data-turn-status="settled"><div data-model-response-turn-id="r_stop_settled">COS-TOOL-CALL '+TAG+' {bad}</div></section></body>';
    const drv=mountDriver({url:'https://gemini.google.com/app/aaaa1111bbbb2222',html,initialState:initial,onMessage(type,payload){
      if(type==='gemini_activity')return {ok:true,status:200,data:{stopTurn:{turnId:'r_stop_settled'}}};
      if(type==='gemini_events')events.push(payload.events);
      return {ok:true,status:200,data:{ok:true}};
    }});
    await drv.flush(20);
    await drv.runNextTick(20);
    expect(drv.calls.filter(c=>c.type==='gemini_tool_step')).toHaveLength(0);
    expect(drv.clickedSends).toHaveLength(0);
    expect(events.flat()).toContainEqual(expect.objectContaining({kind:'turn_end',turnId:'r_stop_settled',outcome:'stopped'}));
    expect(drv.readState()?.active).toBeNull();
    await drv.runNextTick(20);
    expect(events.flat().filter((event: unknown)=> (event as {kind?:string}).kind==='turn_end')).toHaveLength(1);
  });

  it.each(['operation_uncertain', 'unauthorized_owner', 'conversation_superseded', 'input_not_found', 'unexpected_server_refusal'])('halts immediately on %s without executing later calls in batch', async error => {
    const dispatched: string[] = [];
    const drv = mountDriver({
      url: `https://gemini.google.com/app/aaaa1111bbbb2222`,
      html: `<!doctype html><body>
        ${BASE_COMPOSER}
        <section data-test-id="user-query"><div data-testid="user-prompt-content">COS-TASK ${TAG} fix</div></section>
        <section data-test-id="model-response" data-turn-status="settled">
          <div data-model-response-turn-id="r_unc_turn_1">\`\`\`json\nCOS-TOOL-CALL ${TAG} {"calls":[{"tool":"apply_patch","args":{"patch":"a"},"callId":"call_u1"},{"tool":"exec_command","args":{"cmd":"node --test"},"callId":"call_u2"}]}\n\`\`\`</div>
        </section>
      </body>`,
      initialState: {
        owner: 'gem-owner-1',
        active: {
          inputId: INPUT_ID,
          conversationId: CID_A,
          purpose: 'user',
          tag: TAG,
          echoPrefix: `COS-TASK ${TAG}`,
          baselineSectionCount: 0,
          baselineUserQueryCount: 0,
          baselineTurnId: null,
          sentEcho: true,
          deliveryPending: false,
          ackDone: true,
          turnStarted: true,
          activeTurnId: 'r_unc_turn_1',
          pendingTurnId: null,
          pendingCalls: [],
          pendingResult: false,
          resultEchoPrefix: null,
          resultDeliveryPending: false,
          uncertain: false,
          stopped: false
        },
        handledTurns: []
      },
      onMessage: (type, payload) => {
        if (type === 'register_document') return { ok: true };
        if (type === 'gemini_activity') return { ok: true, status: 200, data: {} };
        if (type === 'gemini_tool_step' && payload.action === 'dispatch') {
          dispatched.push(String(payload.callId));
          return { ok: false, status: 409, data: { error, message: 'crash' } };
        }
        return { ok: true, status: 200, data: { ok: true } };
      }
    });

    await drv.flush(20);
    expect(dispatched).toEqual(['call_u1']);
    expect(drv.clickedSends).toHaveLength(0);
    expect(drv.readState()?.active?.uncertain).toBe(true);
    expect(drv.readState()?.active?.pendingResult).toBe(true);
  });

  it.each(['completed', 'uncertain'] as const)('recovers an exact receipt after a transport timeout without replay (%s)', async receiptStatus => {
    const operations: string[] = [];
    const drv = mountDriver({
      url: 'https://gemini.google.com/app/aaaa1111bbbb2222',
      html: `<!doctype html><body>${BASE_COMPOSER}</body>`,
      onSendClick: (doc, text) => appendUser(doc, text),
      onMessage: (type, payload) => {
        if (type === 'gemini_activity') return { ok: true, status: 200, data: { nextInputId: INPUT_ID } };
        if (type === 'gemini_claim') return { ok: true, status: 200, data: { input: { id: INPUT_ID, conversationId: CID_A, purpose: 'user', text: 'run tests' } } };
        if (type === 'gemini_tool_step') {
          operations.push(`${payload.action}:${payload.callId}`);
          if (payload.action === 'dispatch') return { ok: false, status: 0, error: 'the app took too long to answer', retryable: true };
          return { ok: receiptStatus === 'completed', status: receiptStatus === 'completed' ? 200 : 409,
            data: { status: receiptStatus, tool: 'exec_command', surface: 'core', result: { content: [{ type: 'text', text: 'Process running with session ID 36061' }] } } };
        }
        return { ok: true, status: 200, data: { ok: true } };
      }
    });
    await drv.flush(15);
    appendModel(drv.doc, 'r_timeout_1', `COS-TOOL-CALL ${TAG} {"tool":"exec_command","args":{"cmd":"node --test"},"callId":"call_timeout"}`);
    await drv.runNextTick(20);
    expect(operations).toEqual(['dispatch:call_timeout', 'recover:call_timeout']);
    if (receiptStatus === 'completed') {
      expect(drv.clickedSends).toHaveLength(2);
      expect(drv.clickedSends[1]).toContain('Process running with session ID 36061');
      expect(drv.clickedSends[1]).not.toContain('the app took too long to answer');
      expect(drv.readState()?.active?.pendingResult).toBe(false);
    } else {
      expect(drv.clickedSends).toHaveLength(1);
      expect(drv.readState()?.active?.pendingResult).toBe(true);
      expect(drv.readState()?.active?.uncertain).toBe(true);
    }
  });

  it('completes an autonomous multi-turn tool loop (read -> patch+test -> COS-FINISH) with zero manual refresh', async () => {
    const dispatched: string[] = [];
    const events: unknown[] = [];
    const drv = mountDriver({
      url: `https://gemini.google.com/app/aaaa1111bbbb2222`,
      html: `<!doctype html><body>${BASE_COMPOSER}</body>`,
      onSendClick: (doc, text) => {
        appendUser(doc, text);
      },
      onMessage: (type, payload) => {
        if (type === 'register_document') return { ok: true };
        if (type === 'gemini_activity') return { ok: true, status: 200, data: { nextInputId: INPUT_ID } };
        if (type === 'gemini_claim') {
          return { ok: true, status: 200, data: { input: { id: INPUT_ID, conversationId: CID_A, purpose: 'user', text: 'find and fix bug' } } };
        }
        if (type === 'gemini_ack') return { ok: true, status: 200, data: { ok: true } };
        if (type === 'gemini_events') { events.push(payload.events); return { ok: true, status: 200, data: { ok: true } }; }
        if (type === 'gemini_tool_step' && payload.action === 'dispatch') {
          dispatched.push(`${payload.turnId}:${payload.tool}`);
          return { ok: true, status: 200, data: { ok: true, tool: payload.tool, surface: 'core', result: { content: [{ type: 'text', text: 'ok' }] } } };
        }
        return { ok: true, status: 200, data: { ok: true } };
      }
    });

    // Claim + send initial prompt.
    await drv.flush(15);
    expect(drv.clickedSends).toHaveLength(1);
    expect(drv.clickedSends[0]).toContain('do not append follow-up or suggested questions (Q1/Q2/Q3)');

    // Turn 1: model requests read.
    appendModel(drv.doc, 'r_loop_1', `\`\`\`json\nCOS-TOOL-CALL ${TAG} {"tool":"read","args":{"paths":["/fixture/src/stats.cjs"]},"callId":"call_l1"}\n\`\`\``);
    await drv.runNextTick(20);
    expect(dispatched).toEqual(['r_loop_1:read']);
    expect(drv.clickedSends).toHaveLength(2);
    expect(drv.clickedSends[1]).toContain('do not append follow-up or suggested questions (Q1/Q2/Q3)');
    expect(drv.readState()?.active?.pendingResult).toBe(false);

    // Turn 2: model requests apply_patch + exec_command.
    appendModel(drv.doc, 'r_loop_2', `\`\`\`json\nCOS-TOOL-CALL ${TAG} {"calls":[{"tool":"apply_patch","args":{"patch":"p"},"callId":"call_l2"},{"tool":"exec_command","args":{"cmd":"node --test"},"callId":"call_l3"}]}\n\`\`\``);
    await drv.runNextTick(20);
    expect(dispatched).toEqual(['r_loop_1:read', 'r_loop_2:apply_patch', 'r_loop_2:exec_command']);
    expect(drv.clickedSends).toHaveLength(3);

    // Turn 3: model finishes cleanly.
    appendModel(drv.doc, 'r_loop_3', `COS-FINISH ${TAG}\nFixed bug and verified tests pass.`);
    await drv.runNextTick(20);
    expect(drv.readState()?.active).toBeNull();
    const flat = events.flat() as Array<{ kind: string; text?: string; outcome?: string }>;
    expect(flat.some(e => e.kind === 'assistant_message' && e.text === 'Fixed bug and verified tests pass.')).toBe(true);
    expect(flat.some(e => e.kind === 'turn_end' && e.outcome === 'completed')).toBe(true);
  });

  it('dispatches an exact native tagged code block despite visual token breaks, once', async () => {
    const dispatched: Record<string, unknown>[] = [];
    const drv = mountDriver({
      url: 'https://gemini.google.com/app/aaaa1111bbbb2222',
      html: '<!doctype html><body>' + BASE_COMPOSER + '</body>',
      onSendClick: (doc, text) => appendUser(doc, text),
      onMessage(type, payload) {
        if (type === 'gemini_activity') return { ok: true, status: 200, data: { nextInputId: INPUT_ID } };
        if (type === 'gemini_claim') return { ok: true, status: 200, data: { input: { id: INPUT_ID, conversationId: CID_A, purpose: 'user', text: 'inspect fixture only' } } };
        if (type === 'gemini_tool_step' && payload.action === 'dispatch') {
          dispatched.push(payload);
          return { ok: true, status: 200, data: { ok: true, tool: payload.tool, surface: 'core', result: { content: [{ type: 'text', text: 'ok' }] } } };
        }
        return { ok: true, status: 200, data: { ok: true } };
      }
    });
    await drv.flush(20);
    expect(drv.clickedSends).toHaveLength(1);
    const command = "Get-Item 'resources\\app.asar'";
    const args = { cmds: [command], workdir: '/fixture' };
    const envelope = 'COS-TOOL-CALL ' + TAG + '\n' + JSON.stringify({ calls: [{ callId: 'test_read2', surface: 'core', tool: 'exec_command', args }] }, null, 2);
    appendModel(drv.doc, 'r_native_code', '');
    const body = drv.doc.querySelector<HTMLElement>('[data-model-response-turn-id="r_native_code"]')!;
    const pre = drv.doc.createElement('pre');
    const code = drv.doc.createElement('code');
    code.setAttribute('data-testid', 'code-content');
    code.textContent = envelope;
    pre.append(code);
    body.append(pre);
    Object.defineProperty(body, 'innerText', {value:'JSON\nCopy code\n' + envelope.replace('resources\\\\app','resources\\\n\\app')});
    await drv.runNextTick(20);
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]?.args).toEqual(args);
    expect(drv.clickedSends).toHaveLength(2);
    await drv.runNextTick(20);
    expect(dispatched).toHaveLength(1);
  });

  it('sends one explicit format correction without dispatching invalid JSON, then accepts the corrected call', async () => {
    const dispatched: Record<string, unknown>[] = [];
    const events: unknown[] = [];
    const drv = mountDriver({
      url: 'https://gemini.google.com/app/aaaa1111bbbb2222',
      html: '<!doctype html><body>' + BASE_COMPOSER + '</body>',
      onSendClick: (doc, text) => appendUser(doc, text),
      onMessage(type, payload) {
        if (type === 'gemini_activity') return { ok: true, status: 200, data: { nextInputId: INPUT_ID } };
        if (type === 'gemini_claim') return { ok: true, status: 200, data: { input: { id: INPUT_ID, conversationId: CID_A, purpose: 'user', text: 'read local file' } } };
        if (type === 'gemini_events') events.push(payload.events);
        if (type === 'gemini_tool_step' && payload.action === 'dispatch') {
          dispatched.push(payload);
          return { ok: true, status: 200, data: { ok: true, tool: payload.tool, surface: 'core', result: { content: [{ type: 'text', text: 'ok' }] } } };
        }
        return { ok: true, status: 200, data: { ok: true } };
      }
    });
    await drv.flush(20);
    appendModel(drv.doc, 'r_bad_json', 'COS-TOOL-CALL ' + TAG + ' {"calls":[{"tool":"read"},"workdir":"/fixture"]}');
    await drv.runNextTick(20);
    expect(dispatched).toHaveLength(0);
    expect(drv.clickedSends).toHaveLength(2);
    expect(drv.clickedSends[1]).toContain('invalid_call_json');
    expect(drv.clickedSends[1]).toContain('no_tool_executed');
    expect(JSON.stringify(events)).toContain('invalid_call_json');
    await drv.runNextTick(20);
    expect(drv.clickedSends).toHaveLength(2);
    appendModel(drv.doc, 'r_corrected', 'COS-TOOL-CALL ' + TAG + ' {"tool":"read","args":{"paths":["/fixture/package.json"]},"callId":"call_corrected"}');
    await drv.runNextTick(20);
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]?.callId).toBe('call_corrected');
    expect(drv.clickedSends).toHaveLength(3);
    appendModel(drv.doc, 'r_corrected_finish', 'COS-FINISH ' + TAG + '\nRead confirmed.');
    await drv.runNextTick(20);
    expect(drv.readState()?.active).toBeNull();
    expect(JSON.stringify(events)).toContain('Read confirmed.');
  });

  it('does not replay a malformed-envelope correction whose Send was already attempted before reload', async () => {
    const initial: StoredState = { owner:'gem-owner-1', handledTurns:[], active:{
      inputId:INPUT_ID, conversationId:CID_A, purpose:'user', tag:TAG, ackDone:true, sentEcho:true,
      pendingResult:true, pendingTurnId:'r_bad_json', pendingCalls:[], pendingFormatError:'invalid_call_json',
      formatErrorCount:1, resultDeliveryPending:true, resultEchoPrefix:'COS-TOOL-RESULT '+TAG+' r_bad_json',
      turnStarted:true, activeTurnId:'r_bad_json'
    }};
    const drv=mountDriver({url:'https://gemini.google.com/app/aaaa1111bbbb2222',html:'<!doctype html><body>'+BASE_COMPOSER+'</body>',initialState:initial,onMessage:()=>({ok:true,status:200,data:{ok:true}})});
    await drv.flush(20);
    await drv.runNextTick(20);
    expect(drv.clickedSends).toHaveLength(0);
    expect(drv.calls.filter(c=>c.type==='gemini_tool_step')).toHaveLength(0);
    expect(drv.readState()?.active?.uncertain).toBe(true);
  });

  it('recovers a prepared format correction only from the exact old settled turn', async () => {
    const prefix='COS-TOOL-RESULT '+TAG+' r_bad_json';
    const reset: StoredState = {owner:'gem-owner-1',handledTurns:[],active:{
      inputId:INPUT_ID,conversationId:CID_A,purpose:'user',tag:TAG,sentEcho:true,ackDone:true,
      pendingResult:true,pendingTurnId:'r_bad_json',pendingCalls:[],pendingFormatError:'invalid_call_json',
      formatErrorCount:1,resultDeliveryPending:false,resultEchoPrefix:prefix,turnStarted:true,activeTurnId:'r_bad_json'
    }};
    const html='<!doctype html><body>'+BASE_COMPOSER+'<section data-test-id="model-response" data-turn-status="settled"><div data-model-response-turn-id="r_bad_json">COS-TOOL-CALL '+TAG+' {bad}</div></section></body>';
    const drv=mountDriver({url:'https://gemini.google.com/app/aaaa1111bbbb2222',html,initialState:reset,onSendClick:appendUser,onMessage:()=>({ok:true,status:200,data:{ok:true}})});
    await drv.flush(20);
    expect(drv.clickedSends).toHaveLength(1);
    expect(drv.clickedSends[0]).toContain(prefix);
    expect(drv.clickedSends[0]).toContain('no_tool_executed');
    expect(drv.calls.filter(c=>c.type==='gemini_tool_step')).toHaveLength(0);
    await drv.runNextTick(20);
    expect(drv.clickedSends).toHaveLength(1);
  });

  it('bounds consecutive malformed replies and records a failed turn instead of sending endlessly', async () => {
    const events: unknown[]=[];
    let claimed=false;
    const drv=mountDriver({
      url:'https://gemini.google.com/app/aaaa1111bbbb2222',html:'<!doctype html><body>'+BASE_COMPOSER+'</body>',
      onSendClick:appendUser,
      onMessage(type, payload){
        if(type==='gemini_activity')return {ok:true,status:200,data:{nextInputId:claimed?null:INPUT_ID}};
        if(type==='gemini_claim'){claimed=true;return {ok:true,status:200,data:{input:{id:INPUT_ID,conversationId:CID_A,purpose:'user',text:'inspect'}}};}
        if(type==='gemini_events')events.push(payload.events);
        return {ok:true,status:200,data:{ok:true}};
      }
    });
    await drv.flush(20);
    for(let i=1;i<=3;i++){appendModel(drv.doc,'r_invalid_'+i,'COS-TOOL-CALL '+TAG+' {bad}');await drv.runNextTick(20);}
    expect(drv.clickedSends).toHaveLength(3);
    expect(drv.calls.filter(c=>c.type==='gemini_tool_step')).toHaveLength(0);
    expect(JSON.stringify(events)).toContain('Automatic format correction stopped');
    expect(events.flat()).toContainEqual(expect.objectContaining({kind:'turn_end',turnId:'r_invalid_3',outcome:'failed'}));
    expect(drv.readState()?.active).toBeNull();
    await drv.runNextTick(20);
    expect(drv.clickedSends).toHaveLength(3);
  });

  it('does not click Send for a local tool result if a newer model turn appears during final authority check', async () => {
    let changed=false;
    let dispatched=0;
    const drv=mountDriver({
      url:'https://gemini.google.com/app/aaaa1111bbbb2222',html:'<!doctype html><body>'+BASE_COMPOSER+'</body>',
      onSendClick:appendUser,
      onMessage(type,payload,doc){
        if(type==='gemini_activity'){
          const draft=doc.querySelector('[contenteditable]')?.textContent??'';
          if(!changed&&draft.startsWith('COS-TOOL-RESULT ')){changed=true;appendModel(doc,'r_newer_turn','Newer response', 'settled');}
          return {ok:true,status:200,data:{nextInputId:INPUT_ID}};
        }
        if(type==='gemini_claim')return {ok:true,status:200,data:{input:{id:INPUT_ID,conversationId:CID_A,purpose:'user',text:'read'}}};
        if(type==='gemini_tool_step'&&payload.action==='dispatch'){dispatched++;return {ok:true,status:200,data:{ok:true,tool:payload.tool,surface:'core',result:{content:[{type:'text',text:'ok'}]}}};}
        return {ok:true,status:200,data:{ok:true}};
      }
    });
    await drv.flush(20);
    appendModel(drv.doc,'r_old_tool','COS-TOOL-CALL '+TAG+' {"tool":"read","args":{"paths":["/fixture/package.json"]},"callId":"call_old"}');
    await drv.runNextTick(20);
    expect(changed).toBe(true);
    expect(dispatched).toBe(1);
    expect(drv.clickedSends).toHaveLength(1);
    expect(drv.readState()?.active?.pendingResult).toBe(true);
    expect(drv.readState()?.active?.resultDeliveryPending).toBe(false);
    await drv.runNextTick(20);
    expect(dispatched).toBe(1);
    expect(drv.clickedSends).toHaveLength(1);
  });

  it('reads the fresh helper JSON Code view instead of sending visual Tree chrome', async () => {
    const answered: string[] = [];
    const decision = '{"action":"continue","reply":"Продолжи аудит."}';
    const drv = mountDriver({
      url: `https://gemini.google.com/app?cos-input=${INPUT_ID}`,
      html: `<!doctype html><body>${BASE_COMPOSER}</body>`,
      onSendClick: (doc, text) => appendUser(doc, text),
      onMessage: (type, payload) => {
        if (type === 'register_document') return { ok: true };
        if (type === 'gemini_claim') return { ok: true, status: 200, data: { input: { id: INPUT_ID, purpose: 'decision', text: 'Decide next step' } } };
        if (type === 'gemini_answer') answered.push(String(payload.response));
        return { ok: true, status: 200, data: { ok: true } };
      }
    });
    await drv.flush(15);
    appendModel(drv.doc, 'r_tree', '');
    const body = drv.doc.querySelector('[data-model-response-turn-id="r_tree"]')!;
    body.innerHTML = '<div>JSON <button role="tab" aria-selected="true">Tree</button><button role="tab" aria-selected="false">Code</button><div class="tree">search collapse_content Copy path action : "continue" Copy path reply : "Продолжи аудит."</div></div>';
    let switches = 0;
    body.querySelectorAll('button')[1]!.addEventListener('click', () => {
      switches++;
      body.innerHTML = '<div>JSON Tree Code content_copy<pre><code></code></pre></div>';
      body.querySelector('code')!.textContent = decision;
    });
    await drv.runNextTick(15);
    await drv.runNextTick(15);
    expect(switches).toBe(1);
    expect(answered).toEqual([decision]);
    expect(drv.calls.some(c => c.type === 'gemini_tool_step')).toBe(false);
  });

  it('decision helper ignores stale response, never calls tools, and returns fresh answer via gemini_answer', async () => {
    let answered: string | null = null;
    const drv = mountDriver({
      url: `https://gemini.google.com/app?cos-input=${INPUT_ID}`,
      html: `<!doctype html><body>
        ${BASE_COMPOSER}
        <section data-test-id="user-query"><div data-testid="user-prompt-content">old helper prompt</div></section>
        <section data-test-id="model-response" data-turn-status="settled">
          <div data-model-response-turn-id="r_old_h">{"action":"continue","reply":"STALE"}</div>
        </section>
      </body>`,
      onSendClick: (doc, text) => {
        appendUser(doc, text);
      },
      onMessage: (type, payload) => {
        if (type === 'register_document') return { ok: true };
        if (type === 'gemini_claim') {
          return { ok: true, status: 200, data: { input: { id: INPUT_ID, conversationId: null, purpose: 'decision', text: 'Decide next step for Goal' } } };
        }
        if (type === 'gemini_ack') return { ok: true, status: 200, data: { ok: true } };
        if (type === 'gemini_answer') { answered = String(payload.response); return { ok: true, status: 200, data: { ok: true } }; }
        return { ok: true, status: 200, data: { ok: true } };
      }
    });

    await drv.flush(15);
    expect(drv.clickedSends).toHaveLength(1);

    // Old settled reply must NOT be returned.
    await drv.runNextTick(15);
    expect(answered).toBeNull();
    expect(drv.calls.some(c => c.type === 'gemini_tool_step')).toBe(false);

    // Fresh response arrives -> answered cleanly, still zero tool calls.
    appendModel(drv.doc, 'r_new_h', '```json\n{"action":"stop","reply":"Verified complete."}\n```');
    await drv.runNextTick(15);
    expect(answered).toContain('Verified complete.');
    expect(drv.calls.some(c => c.type === 'gemini_tool_step')).toBe(false);
    expect(drv.readState()?.active).toBeNull();
    // The native retirement offer can close only this completed decision's
    // unchanged document, not an ordinary Gemini chat or a later user draft.
    const owner = drv.readState()!.owner;
    const close = { type: 'clf-close-temporary-planner', id: INPUT_ID, owner };
    // Native Gemini clears the composer when it accepts the helper prompt;
    // the mock send button only appended the echo above.
    drv.doc.querySelector('[data-test-id="prompt-input"]')!.textContent = '';
    (drv.doc.querySelector('[data-test-id="send-button"]') as HTMLButtonElement).disabled = true;
    expect(drv.wake(close)).toMatchObject({ safe: true });
    expect(drv.wake({ ...close, owner: 'another-owner' })).toMatchObject({ safe: false });
    drv.doc.querySelector('[data-test-id="prompt-input"]')!.textContent = 'A personal draft';
    expect(drv.wake(close)).toMatchObject({ safe: false });
    drv.doc.querySelector('[data-test-id="prompt-input"]')!.textContent = '';
    appendUser(drv.doc, 'A later personal request');
    expect(drv.wake(close)).toMatchObject({ safe: false });
  });
});

describe('Gemini independent audit regressions', () => {
  const url='https://gemini.google.com/app/aaaa1111bbbb2222';
  const user=(text:string)=>'<section data-test-id="user-query"><div data-testid="user-prompt-content">'+text+'</div></section>';
  const model=(id:string,text:string,status='settled')=>'<section data-test-id="model-response" data-turn-status="'+status+'"><div data-model-response-turn-id="'+id+'">'+text+'</div></section>';
  const html=(body:string)=>'<!doctype html><body>'+BASE_COMPOSER+body+'</body>';
  const init=(extra:Record<string,unknown>={}):StoredState=>({owner:'gem-owner-1',handledTurns:[],active:{inputId:INPUT_ID,conversationId:CID_A,purpose:'user',tag:TAG,echoPrefix:'COS-TASK '+TAG,baselineSectionCount:0,baselineUserQueryCount:0,baselineTurnId:null,sentEcho:true,ackDone:true,turnStarted:false,pendingResult:false,uncertain:false,stopped:false,...extra}});
  const ok=(data:Record<string,unknown>={ok:true})=>({ok:true,status:200,data});
  const eventsOf=(drv:ReturnType<typeof mountDriver>)=>drv.calls.filter(c=>c.type==='gemini_events').flatMap(c=>c.payload.events as Record<string,unknown>[]);
  it('A1: never dispatch a later native question under the old input',async()=>{
    const envelope='COS-TOOL-CALL '+TAG+' {"tool":"read","args":{"paths":["/unrelated"]},"callId":"call_wrong"}';
    const drv=mountDriver({url,html:html(user('COS-TASK '+TAG+' original')+model('old','original answer')+user('unrelated native question')+model('wrong','```json\n'+envelope+'\n```')), initialState:init(),onSendClick:appendUser,onMessage(type,payload){
      if(type==='gemini_tool_step'&&payload.action==='dispatch')return ok({ok:true,tool:'read',surface:'core',result:{content:[{type:'text',text:'mock result'}]}});
      return ok();
    }});
    await drv.flush(30);
    expect(drv.calls.filter(c=>c.type==='gemini_tool_step'&&c.payload.action==='dispatch')).toHaveLength(0);
  });
    it('A1: native question arriving while turn_start is in flight fences dispatch',async()=>{
    const turn='r_race', envelope='COS-TOOL-CALL '+TAG+' {"tool":"read","args":{"paths":["/original"]},"callId":"call_race"}';
    const drv=mountDriver({url,html:html(user('COS-TASK '+TAG+' original')+model(turn,'```json\n'+envelope+'\n```')),initialState:init(),onMessage(type,payload,doc){
      if(type==='gemini_events' && (payload.events as Record<string,unknown>[]).some(e=>e.kind==='turn_start')){
        appendUser(doc,'A new personal question'); appendModel(doc,'r_personal','Unrelated response');
      }
      return ok();
    }});
    await drv.flush(20); await drv.runNextTick(20);
    expect(drv.calls.filter(c=>c.type==='gemini_tool_step'&&c.payload.action==='dispatch')).toHaveLength(0);
  });
  it('A3: old error does not mark the next exact native query failed',async()=>{
    const drv=mountDriver({url,html:html(user('old')+'<div data-test-id="response-error">Old error</div>'+user('COS-TASK '+TAG+' original')+model('r_good','COS-FINISH '+TAG+' success')),initialState:init(),onMessage:()=>ok()});
    await drv.flush(20); await drv.runNextTick(20);
    expect(eventsOf(drv).filter(e=>e.kind==='turn_end'&&e.outcome==='failed')).toHaveLength(0);
    expect(eventsOf(drv).filter(e=>e.kind==='turn_end'&&e.outcome==='completed')).toHaveLength(1);
  });
  it('A3: helper native error reports its exact claim without executing tools',async()=>{
    const drv=mountDriver({url,html:html(user('Plan this')+'<div data-test-id="response-error">Native error</div>'),initialState:init({purpose:'decision',decisionText:'Plan this'}),onMessage:()=>ok()});
    await drv.flush(20); await drv.runNextTick(20);
    expect(drv.calls.filter(c=>c.type==='gemini_fail').map(c=>c.payload)).toEqual([expect.objectContaining({id:INPUT_ID,owner:'gem-owner-1',conversationId:CID_A,detail:'gemini-response-error'})]);
    expect(drv.calls.filter(c=>c.type==='gemini_tool_step')).toHaveLength(0);
  });
it('A2: return confirmed partial results and identify commands never dispatched',async()=>{
    const turn='r_partial';
    const drv=mountDriver({url,html:html(user('COS-TASK '+TAG+' original')+model(turn,'two calls')),initialState:init({activeTurnId:turn,pendingTurnId:turn,pendingResult:true,resultDeliveryPending:false,pendingCalls:[{callId:'first',tool:'read',surface:'core',attempted:true},{callId:'second',tool:'read',surface:'core',attempted:false}],uncertain:true}),onSendClick:appendUser,onMessage(type,payload){
      if(type==='gemini_tool_step'&&payload.action==='recover') return ok(payload.callId==='first'?{status:'completed',tool:'read',surface:'core',result:{content:[{type:'text',text:'saved'}]}}:{status:'missing'});
      return ok();
    }});
    await drv.flush(20); await drv.runNextTick(20); await drv.runNextTick(20);
    expect(drv.calls.filter(c=>c.type==='gemini_tool_step'&&c.payload.callId==='second')).toHaveLength(0);
    expect(drv.clickedSends).toHaveLength(1);
    expect(drv.clickedSends[0]).toContain('second');
    expect(drv.clickedSends[0]).toContain('not dispatched');
    expect(drv.readState()?.active?.pendingResult).toBe(false);
    expect(drv.calls.filter(c=>c.type==='gemini_tool_step'&&c.payload.action==='dispatch')).toHaveLength(0);
  });
  it('A3: native error without response reaches COS as a terminal failure',async()=>{
    const drv=mountDriver({url,html:html(user('COS-TASK '+TAG+' original')+'<div data-test-id="response-error">Rate limit reached</div>'),initialState:init(),onMessage:()=>ok()});
    await drv.flush(20); await drv.runNextTick(20); await drv.runNextTick(20);
    expect(eventsOf(drv).filter(e=>e.kind==='turn_end'&&e.outcome==='failed')).toHaveLength(1);
    expect(drv.readState()?.active).toBeNull();
  });
  const quota='<div data-test-id="inline-upgrade-banner"><span data-test-id="inline-upgrade-banner-title">Limit reached</span><span data-test-id="inline-upgrade-banner-subtitle">Resets at 01:11</span><a data-test-id="inline-upgrade-banner-see-usage-button" href="/usage">See usage</a></div>';
  it('reports the real inline quota banner for an unanswered owned query',async()=>{
    const drv=mountDriver({url,html:html(user('COS-TASK '+TAG+' original')+quota),initialState:init(),onMessage:()=>ok()});
    await drv.flush(20); await drv.runNextTick(20);
    expect(eventsOf(drv).filter(e=>e.kind==='chat_error')).toEqual([expect.objectContaining({text:'Limit reached · Resets at 01:11'})]);
    expect(eventsOf(drv).filter(e=>e.kind==='turn_end'&&e.outcome==='failed')).toHaveLength(1);
    expect(drv.readState()?.active).toBeNull();
  });
  it('reports quota while preserving pending result custody even when preparation already failed',async()=>{
    const turn='r_quota_receipt';
    const drv=mountDriver({url,html:html(user('COS-TASK '+TAG+' original')+model(turn,'tool call')+quota),initialState:init({activeTurnId:turn,pendingTurnId:turn,pendingResult:true,preparationFailed:true,lastError:'gemini_duplicate_tabs',pendingCalls:[{callId:'saved',attempted:true}]}),onMessage:()=>ok()});
    await drv.flush(20); await drv.runNextTick(20); await drv.runNextTick(20);
    expect(eventsOf(drv).filter(e=>e.kind==='page_tool'&&String(e.text).includes('Limit reached'))).toHaveLength(1);
    expect(drv.readState()?.active).toMatchObject({pendingResult:true,pendingCalls:[{callId:'saved',attempted:true}],lastError:'gemini_duplicate_tabs'});
    expect(drv.calls.filter(c=>c.type==='gemini_tool_step')).toHaveLength(0);
    expect(drv.clickedSends).toHaveLength(0);
  });
  it('does not discard an already completed answer merely because a quota banner appeared',async()=>{
    const drv=mountDriver({url,html:html(user('COS-TASK '+TAG+' original')+model('r_answer','COS-FINISH '+TAG+' success')+quota),initialState:init(),onMessage:()=>ok()});
    await drv.flush(20); await drv.runNextTick(20);
    expect(eventsOf(drv).filter(e=>e.kind==='turn_end'&&e.outcome==='completed')).toHaveLength(1);
    expect(eventsOf(drv).filter(e=>e.kind==='turn_end'&&e.outcome==='failed')).toHaveLength(0);
  });
  it('does not execute a fresh tool call while Gemini cannot accept its receipt',async()=>{
    const turn='r_quota_tool', call='COS-TOOL-CALL '+TAG+' {"tool":"read","args":{"paths":["/project/file"]},"callId":"held"}';
    const drv=mountDriver({url,html:html(user('COS-TASK '+TAG+' original')+model(turn,call)+quota),initialState:init(),onMessage:()=>ok()});
    await drv.flush(20); await drv.runNextTick(20);
    expect(eventsOf(drv).filter(e=>e.kind==='page_tool'&&String(e.text).includes('Limit reached'))).toHaveLength(1);
    expect(drv.calls.filter(c=>c.type==='gemini_tool_step'&&c.payload.action==='dispatch')).toHaveLength(0);
    expect(drv.readState()?.active).not.toBeNull();
  });
  it('A4: rejected Goal ACK stays fenced rather than attempting another Send',async()=>{
    const turn='r_goal_source',token='goal-token',prefix='COS-GOAL '+TAG+' '+token;
    const drv=mountDriver({url,html:html(model(turn,'done')+user(prefix+' continue')+model('r_goal_new','new result')),initialState:init({goalAwaiting:{turnId:turn,prefix,token,reply:'continue',echoBaseline:0}}),onMessage:type=>type==='gemini_goal_ack'?ok({acknowledged:false}):ok()});
    await drv.flush(20); await drv.runNextTick(20); await drv.runNextTick(20);
    expect(drv.calls.filter(c=>c.type==='gemini_goal_ack').length).toBeGreaterThanOrEqual(2);
    expect(drv.readState()?.active?.goalAwaiting).toMatchObject({token});
    expect(eventsOf(drv).filter(e=>e.turnId==='r_goal_new')).toHaveLength(0);
  });
  it('A5: Stop requested before the button appears clicks the late matching control once',async()=>{
    const turn='r_stop_late';
    const drv=mountDriver({url,html:html(user('COS-TASK '+TAG+' original')+model(turn,'working','streaming')),initialState:init({turnStarted:true,activeTurnId:turn}),onMessage:type=>type==='gemini_activity'?ok({stopTurn:{turnId:turn}}):ok()});
    await drv.flush(20);
    expect(drv.readState()?.active?.stopped).toBe(true);
    const stop=drv.doc.createElement('button'); stop.setAttribute('data-test-id','stop-button');stop.textContent='Stop';drv.doc.body.appendChild(stop);
    await drv.runNextTick(20); await drv.runNextTick(20);
    expect(drv.clickedStops).toHaveLength(1); expect(eventsOf(drv).filter(e=>e.kind==='turn_end')).toHaveLength(0);
  });
  it('does not apply a delayed Stop response after navigating away from its chat',async()=>{
    const turn='r_stop_nav';
    const drv=mountDriver({url,html:html(user('COS-TASK '+TAG+' original')+model(turn,'working','streaming')+'<button data-test-id="stop-button">Stop</button>'),initialState:init({turnStarted:true,activeTurnId:turn}),onMessage(type,_payload,doc){
      if(type==='gemini_activity'){
        doc.defaultView!.history.replaceState(null,'','/app/cccc3333dddd4444');
        return ok({stopTurn:{turnId:turn}});
      }
      return ok();
    }});
    await drv.flush(20);
    expect(drv.clickedStops).toHaveLength(0);
    expect(drv.readState()?.active?.stopped).toBe(false);
  });
  it('does not click a late Stop control after its confirmation navigates away',async()=>{
    const turn='r_stop_retry_nav';
    const drv=mountDriver({url,html:html(user('COS-TASK '+TAG+' original')+model(turn,'working','streaming')+'<button data-test-id="stop-button">Stop</button>'),initialState:init({turnStarted:true,activeTurnId:turn,stopped:true,stopRequestedTurnId:turn}),onMessage(type,_payload,doc){
      if(type==='gemini_activity'){
        doc.defaultView!.history.replaceState(null,'','/app/cccc3333dddd4444');
        return ok({stopTurn:{turnId:turn}});
      }
      return ok();
    }});
    await drv.flush(20);
    expect(drv.clickedStops).toHaveLength(0);
  });
  it('retains a recovered receipt when the native question changes during final Send custody',async()=>{
    const turn='r_receipt_guard';
    const drv=mountDriver({url,html:html(user('COS-TASK '+TAG+' original')+model(turn,'tool call')),initialState:init({activeTurnId:turn,pendingTurnId:turn,pendingResult:true,pendingCalls:[{callId:'saved',tool:'read',surface:'core',attempted:true}]}),onSendClick:appendUser,onMessage(type,payload,doc){
      if(type==='gemini_tool_step'&&payload.action==='recover')return ok({status:'completed',tool:'read',surface:'core',result:{content:[{type:'text',text:'saved'}]}});
      if(type==='gemini_send_guard'){appendUser(doc,'New personal question');appendModel(doc,'r_other','Personal answer');}
      return ok();
    }});
    await drv.flush(40);
    expect(drv.calls.some(c=>c.type==='gemini_send_guard')).toBe(true);
    expect(drv.clickedSends).toHaveLength(0);
    expect(drv.readState()?.active).toMatchObject({pendingResult:true,resultDeliveryPending:false});
  });
  it('does not confirm a result echo from another chat after native Send',async()=>{
    const turn='r_receipt_echo_nav';
    const drv=mountDriver({url,html:html(user('COS-TASK '+TAG+' original')+model(turn,'tool call')),initialState:init({activeTurnId:turn,pendingTurnId:turn,pendingResult:true,pendingCalls:[{callId:'saved',tool:'read',surface:'core',attempted:true}]}),onSendClick(doc,text){
      doc.defaultView!.history.replaceState(null,'','/app/cccc3333dddd4444');
      appendUser(doc,text);
    },onMessage(type,payload){
      if(type==='gemini_tool_step'&&payload.action==='recover')return ok({status:'completed',tool:'read',surface:'core',result:{content:[{type:'text',text:'saved'}]}});
      return ok();
    }});
    await drv.flush(40);
    expect(drv.clickedSends).toHaveLength(1);
    expect(drv.readState()?.active).toMatchObject({pendingResult:true,resultDeliveryPending:true,uncertain:true});
    expect(drv.readState()?.handledTurns).not.toContain(turn);
  });
});
