/**
 * The chat a pasted ChatGPT address names (#1989).
 *
 * Same rule as the page's own reader (`conversationFromPath` in `extension/chatgpt-dom.js`, which is plain JS and
 * cannot import this): `/c/<id>` with one optional `/g/<slug>` segment in front, a uuid-shaped id, and nothing
 * after it. `/share/c/<id>` is a public read-only snapshot, not a chat this app recorded, so it is refused.
 * Only a text that is nothing but the address counts: an address inside a sentence is searched as words.
 */
import { parseProviderChatUrl, type ChatProvider } from './provider.js';

/** The chat a pasted ChatGPT or Gemini Web address names. */
export function providerChatFromUrl(text: string): { provider: ChatProvider; conversationId: string } | null {
  return parseProviderChatUrl(text);
}

/** The chat id (lower case) in `text` when it is exactly one ChatGPT chat address, else null. */
export function conversationIdFromChatUrl(text: string): string | null {
  const parsed = parseProviderChatUrl(text);
  return parsed?.provider === 'chatgpt' ? parsed.conversationId : null;
}
