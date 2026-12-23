export function isGeminiUrl(value: unknown): boolean;
export function geminiConversationFromUrl(value: unknown): string | null;
export function createGeminiAddon(chrome: any, fetcher?: typeof fetch, Socket?: typeof WebSocket | null): {
  start(): void;
  pump(): Promise<void>;
  call(route: string, init?: object): Promise<{ok: boolean; status: number; data?: any; error?: string}>;
  message(input: any, sender: any, reply: (result: any) => void): boolean;
  deliver(row: any, list: any[], background: boolean): Promise<void>;
  pair(): Promise<{ok: boolean; error?: string}>;
  ensureDriver(tab: any): Promise<void>;
  closeTerminal(row: any, tabs: any[]): Promise<void>;
  repair(row: any, tabs: any[]): Promise<void>;
};
