import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';

interface GeminiDomApi {
  INLINE_EDITOR_CHARS_HINT: number;
  isGeminiUrl(value: string): boolean;
  geminiConversationIdFromUrl(value: string): string | null;
  inputMarkerFromUrl(value: string): string | null;
  turnState(doc: Document): { settled: boolean; generating: boolean; modelLabel: string | null; lastTurnId: string | null };
  hasUserEcho(doc: Document, prefix: string): boolean;
  hasNewExactUserEcho(doc: Document, text: string, previousCount: number): boolean;
  hasResultEcho(doc: Document, prefix: string, filename: string): boolean;
  errorBanner(doc: Document): string | null;
  parseToolEnvelope(rawText: string, expectedTag: string, turnId?: string): unknown;
  formatToolResultsPacket(tag: string, inputId: string, turnId: string, results: unknown[]): unknown;
  composerTextMatches(el: Element, text: string): boolean;
  setEditorText(doc: Document, input: HTMLElement, text: string): void;
  composerAttachmentScope(doc: Document): Element | null;
  hasUnexpectedComposerAttachment(doc: Document, expectedName?: string | null): boolean;
  attachmentReady(doc: Document, filename: string): boolean;
  uploadControlElement(doc: Document, stage: string): Element | null;
}

function loadGeminiDom(window: Window & typeof globalThis): GeminiDomApi {
  const src = fs.readFileSync(path.resolve(__dirname, '../extension-gemini/gemini-dom.js'), 'utf8');
  const ctx = vm.createContext({
    globalThis: window,
    window,
    document: window.document,
    URL,
    URLSearchParams,
    Date,
    setTimeout,
    Event: window.Event,
    InputEvent: window.InputEvent,
    DataTransfer: window.DataTransfer,
    File: window.File
  });
  vm.runInContext(src, ctx);
  return (window as unknown as { COSGeminiDom: GeminiDomApi }).COSGeminiDom;
}

describe('extension-gemini/gemini-dom.js', () => {
  it('recognizes Gemini native paragraph echo without conflating changed or stale prompts', () => {
    const dom = new JSDOM('<section data-test-id="user-query"><div data-testid="user-prompt-content"><p>Decide next step.</p><p>&nbsp;</p><p>- Keep  exact spacing.</p><p>Continue only unfinished work.</p></div></section>');
    const doc = dom.window.document;
    const api = loadGeminiDom(dom.window as unknown as Window & typeof globalThis);
    const prompt = 'Decide next step.\n\n- Keep  exact spacing.\nContinue only unfinished work.';
    expect(api.hasNewExactUserEcho(doc, prompt, 0)).toBe(true);
    expect(api.hasNewExactUserEcho(doc, prompt, 1)).toBe(false);
    expect(api.hasNewExactUserEcho(doc, prompt.replace('Keep  exact', 'Keep exact'), 0)).toBe(false);
    expect(api.hasNewExactUserEcho(doc, prompt.replace('\n\n', '\n'), 0)).toBe(false);
    expect(api.hasNewExactUserEcho(doc, prompt.replace('unfinished', 'all'), 0)).toBe(false);
    doc.querySelector('p')!.insertAdjacentHTML('afterend', '<p hidden>different prompt</p>');
    expect(api.hasNewExactUserEcho(doc, prompt, 0)).toBe(false);
  });
  it('does not settle a partial reply just because the Stop button disappeared', () => {
    const dom = new JSDOM('<section data-test-id="model-response"><div data-model-response-turn-id="turn">Partial</div></section>');
    const api = loadGeminiDom(dom.window as unknown as Window & typeof globalThis);
    const doc = dom.window.document;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
    try {
      expect(api.turnState(doc).settled).toBe(false);
      clock.mockReturnValue(3500);
      expect(api.turnState(doc).settled).toBe(false);
      doc.querySelector('[data-model-response-turn-id]')!.textContent = 'Complete';
      clock.mockReturnValue(4000);
      expect(api.turnState(doc).settled).toBe(false);
      clock.mockReturnValue(7000);
      expect(api.turnState(doc).settled).toBe(true);
    } finally { clock.mockRestore(); }
  });
  it('does not recognize the filename in the authored prompt as attachment echo', () => {
    const dom = new JSDOM('<section data-test-id="user-query"><div data-testid="user-prompt-content">COS-TASK abc <span>task.txt</span></div></section>');
    const doc = dom.window.document;
    const api = loadGeminiDom(dom.window as unknown as Window & typeof globalThis);
    expect(api.hasResultEcho(doc, 'COS-TASK abc', 'task.txt')).toBe(false);
    doc.querySelector('section')!.insertAdjacentHTML('beforeend', '<span title="task.txt"></span>');
    expect(api.hasResultEcho(doc, 'COS-TASK abc', 'task.txt')).toBe(true);
  });
  it('does not treat an enabled Send button as proof that a file upload has finished', () => {
    const dom = new JSDOM('<!doctype html><body><div id="composer"><ul aria-label="Attached files"><li><div data-test-id="attachment-tile"><button aria-label="Remove task.txt"></button><div role="progressbar"></div></div></li></ul><div data-test-id="prompt-input" contenteditable="true"></div><button data-test-id="send-button"></button></div></body>');
    const doc = dom.window.document;
    const api = loadGeminiDom(dom.window as unknown as Window & typeof globalThis);
    expect(api.attachmentReady(doc, 'task.txt')).toBe(false);
    doc.querySelector('[role="progressbar"]')!.remove();
    expect(api.attachmentReady(doc, 'task.txt')).toBe(true);
  });
  it('rejects unidentified or duplicated native attachment tiles', () => {
    const dom = new JSDOM('<!doctype html><body><div id="composer"><ul aria-label="Attached files"></ul><div data-test-id="prompt-input" contenteditable="true"></div><button data-test-id="send-button"></button></div></body>');
    const doc = dom.window.document;
    const api = loadGeminiDom(dom.window as unknown as Window & typeof globalThis);
    const list = doc.querySelector('ul')!;
    expect(api.hasUnexpectedComposerAttachment(doc)).toBe(false);
    list.innerHTML = '<li><div data-test-id="attachment-tile"><span>unknown attachment</span></div></li>';
    expect(api.hasUnexpectedComposerAttachment(doc)).toBe(true);
    expect(api.hasUnexpectedComposerAttachment(doc, 'expected.txt')).toBe(true);
    list.innerHTML = '<li><div data-test-id="attachment-tile"><button aria-label="Remove expected.txt"></button></div></li>';
    expect(api.hasUnexpectedComposerAttachment(doc, 'expected.txt')).toBe(false);
    list.insertAdjacentHTML('beforeend', list.innerHTML);
    expect(api.hasUnexpectedComposerAttachment(doc, 'expected.txt')).toBe(true);
  });
  it('finds attachment scope on the empty composer even when Gemini unmounts Send', () => {
    const dom = new JSDOM('<!doctype html><body><main><section data-test-id="model-response">History</section><div id="composer"><div data-test-id="prompt-input" contenteditable="true"></div><button aria-label="Open input menu to select tools and upload types">+</button><button data-test-id="bard-mode-menu-button" aria-label="Selected model: Auto"></button></div></main></body>');
    const api = loadGeminiDom(dom.window as unknown as Window & typeof globalThis);
    expect(api.composerAttachmentScope(dom.window.document)?.id).toBe('composer');
    expect(api.turnState(dom.window.document).modelLabel).toBe('Auto');
    const menu = dom.window.document.createElement('div');
    menu.setAttribute('role','menu');
    menu.innerHTML = '<button role="menuitem" aria-label="Upload files. Documents, data, code files">Upload files</button><button role="menuitem" aria-label="Add from Drive. Sheets, Docs, Slides">Add from Drive</button>';
    dom.window.document.body.append(menu);
    expect(api.uploadControlElement(dom.window.document,'file')?.getAttribute('aria-label')).toBe('Upload files. Documents, data, code files');
    dom.window.document.querySelector('button')!.remove();
    expect(api.composerAttachmentScope(dom.window.document)).toBeNull();
  });
  it('uses one native literal HTML edit for a multiline prompt, including placeholder and angle brackets', () => {
    const dom = new JSDOM('<!doctype html><body><div data-test-id="prompt-input" contenteditable="true"><p><br></p></div></body>');
    const doc = dom.window.document;
    const api = loadGeminiDom(dom.window as unknown as Window & typeof globalThis);
    const input = doc.querySelector<HTMLElement>('[contenteditable]')!;
    const edits: string[] = [];
    Object.defineProperty(doc, 'execCommand', { value(command: string, _ui: boolean, html: string) {
      edits.push(command);
      expect(doc.activeElement).toBe(input);
      expect(html).toContain('&lt;tag&gt;');
      input.innerHTML = `<p>${html}</p>`;
      return true;
    } });
    const prompt = 'COS-TASK newest\n\n<tag> & literal\nCOS-FINISH newest';
    api.setEditorText(doc, input, prompt);
    expect(edits).toEqual(['insertHTML']);
    expect(api.composerTextMatches(input, prompt)).toBe(true);
    expect(api.composerTextMatches(input, 'COS-FINISH newest\nCOS-TASK newest\n<tag> & literal')).toBe(false);
    expect(() => api.setEditorText(doc, input, 'other')).toThrow('gemini_existing_draft');
    expect(edits).toHaveLength(1);
  });
  it('detects Gemini URLs, conversation ids, input markers, and rejects look-alikes', () => {
    const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://gemini.google.com/app/c8e5214e85ee3824' });
    const api = loadGeminiDom(dom.window as unknown as Window & typeof globalThis);

    expect(api.isGeminiUrl('https://gemini.google.com/app/c8e5214e85ee3824')).toBe(true);
    expect(api.isGeminiUrl('https://chatgpt.com/')).toBe(false);
    expect(api.geminiConversationIdFromUrl('https://gemini.google.com/app/C8E5214E85EE3824')).toBe('gemini-c8e5214e85ee3824');
    expect(api.geminiConversationIdFromUrl('https://gemini.google.com/u/2/app/c8e5214e85ee3824')).toBe('gemini-c8e5214e85ee3824');
    expect(api.geminiConversationIdFromUrl('https://gemini.google.com.evil.example/app/c8e5214e85ee3824')).toBeNull();
    expect(api.geminiConversationIdFromUrl('https://gemini.google.com/app')).toBeNull();

    const id = '11111111-1111-4111-8111-111111111111';
    expect(api.inputMarkerFromUrl(`https://gemini.google.com/app?cos-input=${id}`)).toBe(id);
    expect(api.inputMarkerFromUrl(`https://gemini.google.com/app#cos-input=${id}`)).toBe(id);
    expect(api.inputMarkerFromUrl('https://gemini.google.com/app')).toBeNull();
  });

  it('tracks streaming vs settled turns, model label, user echo, and error banners', () => {
    const dom = new JSDOM(`
      <!doctype html><body>
        <button data-test-id="bard-mode-menu-button">2.5 Pro</button>
        <div data-test-id="prompt-input" contenteditable="true"></div>
        <button data-test-id="send-button">Send</button>
        <section data-test-id="user-query"><div data-testid="user-prompt-content">COS-TASK abc12345 hello</div></section>
        <section data-test-id="model-response" data-turn-status="streaming">
          <div data-model-response-turn-id="r_1234567890abcdef">Thinking...</div>
        </section>
        <button data-test-id="stop-button">Stop</button>
      </body>
    `, { url: 'https://gemini.google.com/app/c8e5214e85ee3824' });
    const api = loadGeminiDom(dom.window as unknown as Window & typeof globalThis);

    const streaming = api.turnState(dom.window.document) as {
      settled: boolean; generating: boolean; modelLabel: string; lastTurnId: string;
    };
    expect(streaming.generating).toBe(true);
    expect(streaming.settled).toBe(false);
    expect(streaming.modelLabel).toBe('2.5 Pro');
    expect(streaming.lastTurnId).toBe('r_1234567890abcdef');
    expect(api.hasUserEcho(dom.window.document, 'COS-TASK abc12345')).toBe(true);
    expect(api.hasUserEcho(dom.window.document, 'COS-TASK other')).toBe(false);

    // Transition to settled (stop button gone, status settled).
    dom.window.document.querySelector('[data-test-id="stop-button"]')?.remove();
    dom.window.document.querySelector('[data-test-id="model-response"]')?.setAttribute('data-turn-status', 'settled');
    const settled = api.turnState(dom.window.document) as { settled: boolean; generating: boolean };
    expect(settled.generating).toBe(false);
    expect(settled.settled).toBe(true);

    // Error banner detection.
    const alert = dom.window.document.createElement('div');
    alert.setAttribute('role', 'alert');
    alert.setAttribute('data-test-id', 'response-error');
    alert.textContent = 'Something went wrong';
    dom.window.document.body.appendChild(alert);
    expect(api.errorBanner(dom.window.document)).toContain('Something went wrong');
  });

  it('parses single and batched COS-TOOL-CALL envelopes, COS-FINISH, plain text, and rejects mixed packets', () => {
    const dom = new JSDOM('<!doctype html><body></body>');
    const api = loadGeminiDom(dom.window as unknown as Window & typeof globalThis);

    const single = api.parseToolEnvelope(
      '```json\nCOS-TOOL-CALL tag12345 {"surface":"core","tool":"read","args":{"paths":["/p/a.ts"]},"callId":"c_one"}\n```',
      'tag12345',
      'r_1'
    ) as { kind: string; calls: Array<{ tool: string; callId: string; args: { paths: string[] } }> };
    expect(single.kind).toBe('tool');
    expect(single.calls).toEqual([{ surface: 'core', tool: 'read', args: { paths: ['/p/a.ts'] }, callId: 'c_one' }]);

    const batch = api.parseToolEnvelope(
      '```json\nCOS-TOOL-CALL tag12345 {"calls":[{"tool":"read","args":{"paths":["/p/a.ts"]}},{"tool":"apply_patch","args":{"patch":"*** Begin Patch\\n*** End Patch"}}]}\n```',
      'tag12345',
      'r_2'
    ) as { kind: string; calls: Array<{ tool: string; callId: string }> };
    expect(batch.kind).toBe('tool');
    expect(batch.calls).toHaveLength(2);
    expect(batch.calls[0]!.callId).toBe('c_r_2_1');
    expect(batch.calls[1]!.callId).toBe('c_r_2_2');

    const finish = api.parseToolEnvelope('COS-FINISH tag12345\nAll tests pass.', 'tag12345', 'r_3') as { kind: string; report: string };
    expect(finish).toEqual({ kind: 'finish', report: 'All tests pass.' });

    expect(api.parseToolEnvelope('This is an example, do not finish:\nCOS-FINISH tag12345\nExample', 'tag12345', 'r_3'))
      .toEqual({ kind: 'invalid', reason: 'finish_with_prose' });

    const plain = api.parseToolEnvelope('Just a regular answer.', 'tag12345', 'r_4');
    expect(plain).toEqual({ kind: 'plain', text: 'Just a regular answer.' });

    const mixed = api.parseToolEnvelope(
      'COS-TOOL-CALL tag12345 {"tool":"read","args":{}}\nCOS-FINISH tag12345\nDone',
      'tag12345',
      'r_5'
    );
    expect(mixed).toEqual({ kind: 'invalid', reason: 'mixed_call_and_finish' });
  });

  it('keeps tool results intact inline below 32k hint and attaches full file packet above 32k hint without truncation', () => {
    const dom = new JSDOM('<!doctype html><body></body>');
    const api = loadGeminiDom(dom.window as unknown as Window & typeof globalThis);

    const small = api.formatToolResultsPacket('tag12345', '11111111-1111-4111-8111-111111111111', 'r_1', [
      { callId: 'c1', tool: 'read', text: 'hello' }
    ]) as { inline: string; packet: null };
    expect(small.packet).toBeNull();
    expect(small.inline).toContain('hello');
    expect(small.inline).toContain('do not append follow-up or suggested questions (Q1/Q2/Q3)');

    const huge = 'X'.repeat(api.INLINE_EDITOR_CHARS_HINT + 5_000);
    const large = api.formatToolResultsPacket('tag12345', '11111111-1111-4111-8111-111111111111', 'r_2', [
      { callId: 'c2', tool: 'read', text: huge }
    ]) as { inline: string; packet: { filename: string; text: string } };
    expect(large.packet).not.toBeNull();
    expect(large.packet.text.length).toBeGreaterThan(huge.length);
    expect(large.inline).toContain(large.packet.filename);
    expect(large.inline).toContain('do not append follow-up or suggested questions (Q1/Q2/Q3)');
  });

  it('keeps the Gemini-only Companion manifest free of MAIN-world scripts on gemini.google.com', () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../extension-gemini/manifest.json'), 'utf8')
    ) as {
      host_permissions: string[];
      content_scripts: Array<{ matches: string[]; js: string[]; world?: string }>;
    };
    expect(manifest.host_permissions).toContain('https://gemini.google.com/*');
    expect(manifest.host_permissions).toEqual(['https://gemini.google.com/*', 'http://127.0.0.1/*']);
    const author = JSON.parse(fs.readFileSync(path.resolve(__dirname,'../extension/manifest.json'),'utf8'));
    expect(author.content_scripts.every((entry: {matches: string[]}) => entry.matches.every(m=>!m.includes('gemini.google.com')))).toBe(true);
    expect(manifest.content_scripts.every(entry=>entry.matches.every(m=>m==='https://gemini.google.com/*'))).toBe(true);
    const geminiScripts = manifest.content_scripts.filter(entry =>
      entry.matches.some(m => m.includes('gemini.google.com'))
    );
    expect(geminiScripts).toHaveLength(1);
    expect(geminiScripts[0]!.world).not.toBe('MAIN');
    expect(geminiScripts[0]!.js).toEqual(['gemini-dom.js', 'gemini-driver.js']);
    expect(geminiScripts[0]!.js).not.toContain('fiber.js');
    expect(geminiScripts[0]!.js).not.toContain('usage.js');
  });
});
