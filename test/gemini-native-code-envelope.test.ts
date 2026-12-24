import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';

const tag = 'd2e524c1';
const command = "Get-Item 'resources\\app.asar' | Select-Object Name";
const calls = [
  { callId: 'call_2', surface: 'core', tool: 'exec_command', args: { cmds: [command], workdir: '/fixture' } },
  { callId: 'call_3', surface: 'core', tool: 'read', args: { paths: ['/fixture/.git/HEAD'] } }
];
const packet = 'COS-TOOL-CALL ' + tag + '\n' + JSON.stringify({ calls }, null, 2);
const corrupt = packet.replace('resources\\\\app', 'resources\\\n\\app');
const visual = 'JSON\nCopy code\n' + corrupt;

function fixture() {
  const dom = new JSDOM('<!doctype html><body><section data-test-id="model-response" data-turn-status="settled"><div data-model-response-turn-id="r_exact"><div data-testid="json-yaml-tree-view"><button>Copy code</button><div role="region" aria-label="JSON"><pre><code data-testid="code-content"></code></pre></div></div></div></section></body>');
  const doc = dom.window.document;
  const body = doc.querySelector('[data-model-response-turn-id]')!;
  const code = doc.querySelector('code')!;
  code.append(doc.createTextNode('COS-TOOL-CALL ' + tag + '\n'));
  const span = doc.createElement('span');
  span.textContent = JSON.stringify({ calls }, null, 2);
  code.append(span);
  Object.defineProperty(body, 'innerText', { value: visual, configurable: true });
  vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../extension-gemini/gemini-dom.js'), 'utf8'),
    vm.createContext({ globalThis: dom.window, window: dom.window, document: doc, URL, URLSearchParams, setTimeout }));
  const api = (dom.window as unknown as { COSGeminiDom: {
    turnState(doc: Document): { lastText: string; lastTurnId: string; codeTexts: string[] };
    parseToolEnvelope(raw: string, tag: string, turnId?: string, codeTexts?: string[]): unknown;
  } }).COSGeminiDom;
  return { api, doc };
}

describe('Gemini exact native code envelope', () => {
  it('accepts a sole native envelope with real Gemini code-viewer header icons', () => {
    const { api, doc } = fixture();
    const body = doc.querySelector('[data-model-response-turn-id]')!;
    const code = doc.querySelector('code')!;
    body.innerHTML = '<div data-stream-block="assistant_boq_bard_application_ast_Code"><div data-testid="json-yaml-tree-view"><div data-testid="code-block-header-shell" data-mode="code"><div><span data-testid="code-block-header-label">JSON</span><button data-testid="code-block-header-download-button"><span aria-hidden="true">arrow_circle_down</span></button><button data-testid="code-block-header-copy-button"><span aria-hidden="true">content_copy</span></button></div><div data-testid="code-block-header-code-pane"><pre></pre></div></div></div></div>';
    body.querySelector('pre')!.append(code);
    const rendered = 'JSON\narrow_circle_down\ncontent_copy\n' + corrupt;
    Object.defineProperty(body, 'innerText', { value: rendered, configurable: true });
    const state = api.turnState(doc);
    expect(api.parseToolEnvelope(state.lastText, tag, state.lastTurnId, state.codeTexts)).toEqual({ kind: 'tool', calls });
    for (const before of [true, false]) {
      const prose = doc.createElement('p');
      prose.textContent = 'This is an example, do not execute.';
      if (before) body.prepend(prose); else body.append(prose);
      Object.defineProperty(body, 'innerText', { value: before ? prose.textContent + '\n' + rendered : rendered + '\n' + prose.textContent, configurable: true });
      const quoted = api.turnState(doc);
      expect(api.parseToolEnvelope(quoted.lastText, tag, quoted.lastTurnId, quoted.codeTexts)).not.toMatchObject({ kind: 'tool' });
      prose.remove();
    }
  });
  it('does not execute a quoted tool envelope accompanied by ordinary prose', () => {
    const quoted = 'Do not execute this example:\n```json\n' + packet + '\n```';
    expect(fixture().api.parseToolEnvelope(quoted, tag, 'r_exact', [packet])).not.toMatchObject({ kind: 'tool' });
    expect(fixture().api.parseToolEnvelope(quoted, tag, 'r_exact')).not.toMatchObject({ kind: 'tool' });
  });
  it('rejects extra prose after a native code block even when its payload parses', () => {
    expect(fixture().api.parseToolEnvelope(packet + '\nThis was an example; do not execute.', tag, 'r_exact', [packet]))
      .toMatchObject({ kind: 'invalid', reason: 'call_with_prose' });
  });
  it('prefers the actual code text over visual token breaks and preserves command bytes', () => {
    const { api, doc } = fixture();
    const state = api.turnState(doc);
    expect(api.parseToolEnvelope(state.lastText, tag, state.lastTurnId, state.codeTexts)).toEqual({ kind: 'tool', calls });
  });
  it('accepts the tag followed by valid multiline JSON even without fences', () => {
    expect(fixture().api.parseToolEnvelope(packet, tag, 'r_exact')).toEqual({ kind: 'tool', calls });
  });
  it('rejects multiple matching native code blocks', () => {
    expect(fixture().api.parseToolEnvelope(visual, tag, 'r_exact', [packet, packet])).toMatchObject({ kind: 'invalid' });
  });
  it('does not reconstruct broken escape sequences or fall back to a different payload', () => {
    expect(fixture().api.parseToolEnvelope(packet, tag, 'r_exact', [corrupt])).toMatchObject({ kind: 'invalid' });
  });
  it('rejects a mixed finish and tool call', () => {
    expect(fixture().api.parseToolEnvelope(visual + '\nCOS-FINISH ' + tag, tag, 'r_exact', [packet])).toMatchObject({ kind: 'invalid' });
  });
  it('ignores unrelated code in an ordinary answer', () => {
    expect(fixture().api.parseToolEnvelope('Example:', tag, 'r_exact', ['const x=1;'])).toEqual({ kind: 'plain', text: 'Example:' });
  });
  it('preserves existing indented one-line fallback framing', () => {
    expect(fixture().api.parseToolEnvelope('JSON\n  COS-TOOL-CALL ' + tag + ' ' + JSON.stringify({ calls }), tag, 'r_exact')).toEqual({ kind: 'tool', calls });
  });
  it('refuses a stale task tag rather than recording it as a successful plain answer', () => {
    const stale = 'COS-TOOL-CALL oldtag12 ' + JSON.stringify({ calls });
    expect(fixture().api.parseToolEnvelope(stale, tag, 'r_exact', [stale])).toMatchObject({ kind: 'invalid' });
    expect(fixture().api.parseToolEnvelope('COS-FINISH oldtag12\nDone.', tag, 'r_exact')).toMatchObject({ kind: 'invalid' });
  });
  it('rejects duplicate call IDs and unknown tool surfaces before any batch member can execute', () => {
    const duplicate = 'COS-TOOL-CALL ' + tag + ' ' + JSON.stringify({calls:[calls[0],{...calls[1],callId:calls[0]!.callId}]});
    const wrongSurface = 'COS-TOOL-CALL ' + tag + ' ' + JSON.stringify({...calls[0],surface:'invented'});
    expect(fixture().api.parseToolEnvelope(duplicate, tag, 'r_exact')).toMatchObject({ kind: 'invalid' });
    expect(fixture().api.parseToolEnvelope(wrongSurface, tag, 'r_exact')).toMatchObject({ kind: 'invalid' });
  });
});
