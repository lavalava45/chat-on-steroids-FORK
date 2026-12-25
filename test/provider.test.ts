import { describe, expect, it } from 'vitest';
import {
  CHAT_PROVIDERS,
  geminiConversationIdFromNative,
  geminiNativeIdFromConversation,
  isChatGptConversationId,
  isChatProvider,
  isGeminiConversationId,
  isProviderConversationId,
  parseProviderChatUrl,
  providerCapabilities,
  providerChatUrl,
  providerForConversationId,
  providerForRecordedSession,
  providerNewChatUrl
} from '../src/shared/provider.js';
import { conversationIdFromChatUrl, providerChatFromUrl } from '../src/shared/chat-url.js';
import { opensInCosBrowser } from '../src/shared/cos-browser-sites.js';

const CHATGPT_ID = '6761f1a2-0c5e-4d3b-9a77-2f6c1d0e8b44';
const GEMINI_NATIVE = 'c8e5214e85ee3824';
const GEMINI_ID = `gemini-${GEMINI_NATIVE}`;

describe('shared provider contract', () => {
  it('retains the exact provider of an unbound legacy opening without authorizing replay', () => {
    const id = 'original-opening';
    const session = { id, conversationId: null, origin: { kind: 'desktop' } };
    const row = { id, sessionId: id, opening: true, provider: 'gemini' as const, conversationId: null };
    expect(providerForRecordedSession(session, [row])).toBe('gemini');
    expect(providerForRecordedSession(session, [{ ...row, id: 'other-input' }])).toBe('chatgpt');
    expect(providerForRecordedSession({ ...session, conversationId: CHATGPT_ID }, [row])).toBe('chatgpt');
    expect(providerForRecordedSession({ ...session, provider: 'chatgpt' }, [row])).toBe('chatgpt');
    expect(providerForRecordedSession({ ...session, origin: { kind: 'helper' } }, [row])).toBe('chatgpt');
    expect(providerForRecordedSession(session, [])).toBe('chatgpt');
  });
  it('lists supported providers without dropping ChatGPT', () => {
    expect(CHAT_PROVIDERS).toEqual(['chatgpt', 'gemini']);
    expect(isChatProvider('chatgpt')).toBe(true);
    expect(isChatProvider('gemini')).toBe(true);
    expect(isChatProvider('other')).toBe(false);
    expect(isChatProvider(null)).toBe(false);
  });

  it('classifies ChatGPT and Gemini conversation ids unambiguously', () => {
    expect(isChatGptConversationId(CHATGPT_ID)).toBe(true);
    expect(isChatGptConversationId(GEMINI_ID)).toBe(false);

    expect(isGeminiConversationId(GEMINI_ID)).toBe(true);
    expect(isGeminiConversationId('gemini-ab')).toBe(false);
    expect(isGeminiConversationId('gemini-../evil')).toBe(false);
    expect(isGeminiConversationId(CHATGPT_ID)).toBe(false);

    expect(isProviderConversationId(CHATGPT_ID)).toBe(true);
    expect(isProviderConversationId(GEMINI_ID)).toBe(true);
    expect(isProviderConversationId('not-a-chat')).toBe(false);

    expect(providerForConversationId(CHATGPT_ID)).toBe('chatgpt');
    expect(providerForConversationId(GEMINI_ID)).toBe('gemini');
    expect(providerForConversationId(null)).toBe('chatgpt');
    expect(providerForConversationId(undefined)).toBe('chatgpt');
  });

  it('round-trips Gemini native ids and URLs', () => {
    expect(geminiConversationIdFromNative(GEMINI_NATIVE)).toBe(GEMINI_ID);
    expect(geminiNativeIdFromConversation(GEMINI_ID)).toBe(GEMINI_NATIVE);
    expect(geminiNativeIdFromConversation(CHATGPT_ID)).toBeNull();

    expect(providerChatUrl(CHATGPT_ID)).toBe(`https://chatgpt.com/c/${CHATGPT_ID}`);
    expect(providerChatUrl(GEMINI_ID)).toBe(`https://gemini.google.com/app/${GEMINI_NATIVE}`);
    expect(providerNewChatUrl('chatgpt')).toBe('https://chatgpt.com/');
    expect(providerNewChatUrl('gemini')).toBe('https://gemini.google.com/app');
  });

  it('parses both ChatGPT and Gemini URLs while keeping conversationIdFromChatUrl ChatGPT-only', () => {
    expect(parseProviderChatUrl(`https://chatgpt.com/c/${CHATGPT_ID}`)).toEqual({
      provider: 'chatgpt',
      conversationId: CHATGPT_ID
    });
    expect(parseProviderChatUrl(`https://gemini.google.com/app/${GEMINI_NATIVE}`)).toEqual({
      provider: 'gemini',
      conversationId: GEMINI_ID
    });
    expect(parseProviderChatUrl(`  gemini.google.com/app/${GEMINI_NATIVE}/?hl=en#top  `)).toEqual({
      provider: 'gemini',
      conversationId: GEMINI_ID
    });
    expect(parseProviderChatUrl(`https://gemini.google.com/u/1/app/${GEMINI_NATIVE}`)).toEqual({
      provider: 'gemini',
      conversationId: GEMINI_ID
    });
    expect(parseProviderChatUrl('https://gemini.google.com/app')).toBeNull();
    expect(parseProviderChatUrl(`https://gemini.google.com.evil.example/app/${GEMINI_NATIVE}`)).toBeNull();
    expect(parseProviderChatUrl(`https://user@gemini.google.com/app/${GEMINI_NATIVE}`)).toBeNull();
    expect(parseProviderChatUrl(`see https://gemini.google.com/app/${GEMINI_NATIVE}`)).toBeNull();

    expect(providerChatFromUrl(`https://gemini.google.com/app/${GEMINI_NATIVE}`)).toEqual({
      provider: 'gemini',
      conversationId: GEMINI_ID
    });
    // Existing ChatGPT-only parser stays unchanged.
    expect(conversationIdFromChatUrl(`https://gemini.google.com/app/${GEMINI_NATIVE}`)).toBeNull();
    expect(conversationIdFromChatUrl(`https://chatgpt.com/c/${CHATGPT_ID}`)).toBe(CHATGPT_ID);
  });

  it('describes provider capabilities without imposing global payload limits', () => {
    const cg = providerCapabilities('chatgpt');
    const gm = providerCapabilities('gemini');
    expect(cg.nativeMcpTunnel).toBe(true);
    expect(cg.fiberObserver).toBe(true);
    expect(cg.branchEdit).toBe(true);
    expect(cg.compactResume).toBe(true);
    expect(cg.temporaryChatUrl).toBe(true);
    expect(cg.inlineEditorCharsHint).toBeNull();

    expect(gm.nativeMcpTunnel).toBe(false);
    expect(gm.fiberObserver).toBe(false);
    expect(gm.branchEdit).toBe(false);
    expect(gm.compactResume).toBe(false);
    expect(gm.temporaryChatUrl).toBe(false);
    expect(gm.nativeFileUpload).toBe(true);
    expect(gm.inlineEditorCharsHint).toBe(32_000);
  });

  it('allows gemini.google.com in the built-in browser host list', () => {
    expect(opensInCosBrowser('https://gemini.google.com/app')).toBe(true);
    expect(opensInCosBrowser('https://chatgpt.com/')).toBe(true);
    expect(opensInCosBrowser('https://evil.example/')).toBe(false);
  });
});
