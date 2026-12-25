/**
 * Pure multi-provider contract shared by main, renderer and tests.
 *
 * ChatGPT remains the default whenever a provider is omitted so existing sessions,
 * outbox entries, URLs and companion extensions stay backward compatible.
 */

export const CHAT_PROVIDERS = ['chatgpt', 'gemini'] as const;
export type ChatProvider = (typeof CHAT_PROVIDERS)[number];

export const GEMINI_CONVERSATION_PREFIX = 'gemini-';

const CHATGPT_HOSTS = new Set(['chatgpt.com', 'chat.openai.com']);
const CHATGPT_PATH = /^\/(?:g\/[^/]+\/)?c\/([0-9a-f-]{8,64})\/?$/i;
const CHATGPT_ID_RE = /^[0-9a-f-]{8,64}$/i;

const GEMINI_HOSTS = new Set(['gemini.google.com']);
const GEMINI_PATH = /^\/(?:u\/\d+\/)?app\/([0-9a-z_-]{8,128})\/?$/i;
const GEMINI_NATIVE_ID_RE = /^[0-9a-z_-]{8,128}$/i;
const GEMINI_ID_RE = /^gemini-([0-9a-z_-]{8,128})$/i;

export interface ProviderCapabilities {
  /** Whether the provider connects directly to COS over the public MCP tunnel. */
  nativeMcpTunnel: boolean;
  /** Where the composer model selector gets its list. */
  modelPicker: 'catalog' | 'dom-observed' | 'none';
  /** Whether the provider supports COS reasoning-effort selection. */
  reasoningPicker: boolean;
  /** Whether a fresh temporary chat can be opened via URL flag. */
  temporaryChatUrl: boolean;
  /** Whether native browser file uploads are supported. */
  nativeFileUpload: boolean;
  /** Whether native branch/edit-in-place operations exist. */
  branchEdit: boolean;
  /** Whether the installed adapter implements the native Compact & Resume transaction. */
  compactResume: boolean;
  /** Whether ChatGPT's React Fiber / usage MAIN-world observers apply. */
  fiberObserver: boolean;
  /**
   * Observed soft threshold where an adapter may switch from inline composer typing
   * to a file attachment. Never a global COS payload or tool-output cap.
   */
  inlineEditorCharsHint: number | null;
}

const PROVIDER_CAPABILITIES: Record<ChatProvider, ProviderCapabilities> = {
  chatgpt: {
    nativeMcpTunnel: true,
    modelPicker: 'catalog',
    reasoningPicker: true,
    temporaryChatUrl: true,
    nativeFileUpload: true,
    branchEdit: true,
    compactResume: true,
    fiberObserver: true,
    inlineEditorCharsHint: null
  },
  gemini: {
    nativeMcpTunnel: false,
    modelPicker: 'dom-observed',
    reasoningPicker: false,
    temporaryChatUrl: false,
    nativeFileUpload: true,
    branchEdit: false,
    compactResume: false,
    fiberObserver: false,
    inlineEditorCharsHint: 32_000
  }
};

export function isChatProvider(value: unknown): value is ChatProvider {
  return value === 'chatgpt' || value === 'gemini';
}

export function providerCapabilities(provider: ChatProvider): ProviderCapabilities {
  return PROVIDER_CAPABILITIES[provider];
}

export function isChatGptConversationId(id: unknown): id is string {
  return typeof id === 'string' && CHATGPT_ID_RE.test(id);
}

export function isGeminiConversationId(id: unknown): id is string {
  return typeof id === 'string' && GEMINI_ID_RE.test(id);
}

export function isProviderConversationId(id: unknown): id is string {
  return isChatGptConversationId(id) || isGeminiConversationId(id);
}

export function providerForConversationId(id: string | null | undefined): ChatProvider {
  return isGeminiConversationId(id) ? 'gemini' : 'chatgpt';
}

/** The original durable opening is the only fallback for a legacy unbound
 * desktop recording whose metadata predates provider persistence. A failed
 * opening's provider is still known even though native Send is not proved. */
export function providerForRecordedSession(session: { id: string; conversationId?: string | null;
  provider?: ChatProvider | null; origin?: { kind: string } | null } | undefined,
  inputs: readonly { id: string; sessionId: string | null; opening?: boolean; provider?: ChatProvider; conversationId?: string | null }[]): ChatProvider {
  if (!session) return 'chatgpt';
  if (session.conversationId) return providerForConversationId(session.conversationId);
  if (isChatProvider(session.provider)) return session.provider;
  if (session.origin?.kind !== 'desktop') return 'chatgpt';
  const original = inputs.find(row => row.id === session.id && row.sessionId === session.id && row.opening === true && !row.conversationId);
  return original?.provider === 'gemini' ? 'gemini' : 'chatgpt';
}

export function geminiConversationIdFromNative(nativeId: string): string {
  const trimmed = nativeId.trim().toLowerCase();
  if (!GEMINI_NATIVE_ID_RE.test(trimmed)) throw new Error('Invalid Gemini native conversation id');
  return `${GEMINI_CONVERSATION_PREFIX}${trimmed}`;
}

export function geminiNativeIdFromConversation(id: string | null | undefined): string | null {
  if (typeof id !== 'string') return null;
  const match = GEMINI_ID_RE.exec(id);
  return match ? match[1]!.toLowerCase() : null;
}

export function providerNewChatUrl(provider: ChatProvider): string {
  return provider === 'gemini' ? 'https://gemini.google.com/app' : 'https://chatgpt.com/';
}

export function providerChatUrl(conversationId: string, explicitProvider?: ChatProvider): string {
  const provider = explicitProvider ?? providerForConversationId(conversationId);
  if (provider === 'gemini') {
    const nativeId = geminiNativeIdFromConversation(conversationId);
    if (!nativeId) throw new Error(`Invalid Gemini conversation id: ${conversationId}`);
    return `https://gemini.google.com/app/${encodeURIComponent(nativeId)}`;
  }
  return `https://chatgpt.com/c/${encodeURIComponent(conversationId)}`;
}

/**
 * Parses a bare pasted chat URL for any supported provider.
 * Sentences containing URLs, share snapshots, and URLs with credentials return null.
 */
export function parseProviderChatUrl(text: string): { provider: ChatProvider; conversationId: string } | null {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 400 || /\s/.test(trimmed)) return null;
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^[a-z0-9.-]+\//i.test(trimmed)
      ? `https://${trimmed}`
      : null;
  if (!withScheme) return null;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (CHATGPT_HOSTS.has(host)) {
    const match = CHATGPT_PATH.exec(url.pathname);
    return match ? { provider: 'chatgpt', conversationId: match[1]!.toLowerCase() } : null;
  }
  if (GEMINI_HOSTS.has(host)) {
    const match = GEMINI_PATH.exec(url.pathname);
    return match
      ? { provider: 'gemini', conversationId: `${GEMINI_CONVERSATION_PREFIX}${match[1]!.toLowerCase()}` }
      : null;
  }
  return null;
}
