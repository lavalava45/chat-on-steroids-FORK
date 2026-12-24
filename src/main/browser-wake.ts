/** Wake transport plus bounded manual-resync receipts. Durable HTTP claims remain the sole delivery authority. */
import type http from 'node:http';
import { randomUUID } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import { logInfo } from './logger.js';

const subscribers = new Set<(topic: string) => void>();
/** The CoS browser's own copy of the extension, or the one in the person's browser. */
export type WakeHost = 'cos' | 'browser' | 'gemini';
export type ChatResyncDetail = { tabId: number; conversationId: string; reason: string };
export type ChatResyncResult = { browsers: number; responded: number; tabs: number; confirmed: number; details?: ChatResyncDetail[] };
export function wakeBrowserWork(topic: 'wake' | 'browser-control' = 'wake'): void {
  for (const wake of subscribers) wake(topic);
}

/** Signals open ChatGPT tabs to pull `/activity` now without carrying state payloads. */
export function wakeActivityWork(conversationId?: string): void {
  const topic = conversationId && /^[0-9a-z-]{8,64}$/i.test(conversationId) ? `activity:${conversationId}` : 'activity';
  for (const wake of subscribers) wake(topic);
}

/** `changed` hears an authenticated channel open or close: whether the browser is there at all. */
export function attachBrowserWake(server: http.Server, allowed: (request: http.IncomingMessage) => boolean,
  authenticate: (token: string, host?: WakeHost) => Promise<boolean>, changed: () => void = () => undefined,
  options: { quietReconnectMs?: number; summaryMs?: number } = {}): {
    connected(host?: WakeHost | 'chatgpt'): boolean; resync(host: WakeHost): Promise<ChatResyncResult>; revoke(): void; dispose(): void;
  } {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 512, perMessageDeflate: false });
  const authorized = new Map<WebSocket, number>();
  /** Which copy of the extension holds each socket, as its URL says; older builds say nothing. */
  const hosts = new Map<WebSocket, WakeHost>();
  /** Why the app itself dropped a socket, for its one log line; a socket missing here was closed by the browser. */
  const dropped = new Map<WebSocket, string>();
  const drop = (client: WebSocket, why: string) => { dropped.set(client, why); client.terminate(); };
  const named = (client: WebSocket) => hosts.get(client) ?? 'host not named';
  /*
   * 2026-10-30: Firefox suspends an idle add-on's background page, which closes its channel, and the
   * add-on reconnects about every 32 s: 2,592 lines a day that pushed everything else out of the log.
   * Per host, the first close-and-reopen within `quietReconnectMs` is logged as before; after that the
   * cycles are counted and said once an hour. A counted close with no reopen in time is a real drop and
   * is logged when that time is up.
   */
  const quietReconnectMs = options.quietReconnectMs ?? 10_000;
  const summaryMs = options.summaryMs ?? 60 * 60_000;
  type PendingClose = { at: number; quiet: boolean; timer: NodeJS.Timeout };
  type Churn = { pending: PendingClose[]; quiet: boolean; counted: number; saidAt: number; flush: NodeJS.Timeout | null };
  const churn = new Map<string, Churn>();
  const churnOf = (host: string): Churn => {
    let entry = churn.get(host);
    if (!entry) churn.set(host, entry = { pending: [], quiet: false, counted: 0, saidAt: Date.now(), flush: null });
    return entry;
  };
  const lateDrop = (host: string, entry: Churn, close: PendingClose) => {
    clearTimeout(close.timer);
    entry.pending = entry.pending.filter(other => other !== close);
    if (!close.quiet) return; // Its disconnect was logged when it happened.
    entry.quiet = false;
    logInfo(`bridge: browser wake channel (${host}) disconnected: closed by the browser (it did not come back)`);
  };
  const flushCount = (host: string, entry: Churn) => {
    if (entry.flush) { clearTimeout(entry.flush); entry.flush = null; }
    if (entry.counted > 0) {
      logInfo(`bridge: browser wake channel (${host}) was closed by the browser and reopened at once ${entry.counted} more ` +
        'times since the last line like this; an extension whose background sleeps when idle does this');
    }
    entry.counted = 0;
    entry.saidAt = Date.now();
  };
  /** A browser closed one of its channels: remember it for `quietReconnectMs`, one record per close. */
  const browserClosed = (host: string) => {
    const entry = churnOf(host);
    const close: PendingClose = { at: Date.now(), quiet: entry.quiet, timer: setTimeout(() => lateDrop(host, entry, close), quietReconnectMs) };
    close.timer.unref?.();
    entry.pending.push(close);
    if (!close.quiet) logInfo(`bridge: browser wake channel (${host}) disconnected: closed by the browser`);
  };
  /** A channel of `host` authenticated: was it one of its recent closes coming straight back? */
  const browserOpened = (host: string) => {
    const entry = churnOf(host);
    const now = Date.now();
    // A close whose grace ran out, though its timer has not fired yet on a busy computer, is a drop.
    for (const close of [...entry.pending]) if (now - close.at > quietReconnectMs) lateDrop(host, entry, close);
    const close = entry.pending[0];
    if (close) { clearTimeout(close.timer); entry.pending.shift(); }
    if (close && entry.quiet) {
      entry.counted += 1;
      if (now - entry.saidAt >= summaryMs) flushCount(host, entry);
      else if (!entry.flush) {
        entry.flush = setTimeout(() => flushCount(host, entry), Math.max(0, entry.saidAt + summaryMs - now));
        entry.flush.unref?.();
      }
      return;
    }
    logInfo(`bridge: browser wake channel (${host}) authenticated`);
    // Only a reconnect starts the pattern; a second channel opening alongside leaves it as it is.
    if (close) { entry.quiet = true; entry.saidAt = now; }
  };
  // One explicit, bounded user request per host. Receipts are counts only, tied to the
  // exact authenticated sockets and nonce; they grant no delivery authority.
  const resyncFlights = new Map<WakeHost, { id: string; waiting: Set<WebSocket>; reported: Map<WebSocket, Set<number>>; result: ChatResyncResult; finish: () => void; promise: Promise<ChatResyncResult> }>();
  const resyncFor = (client: WebSocket) => {
    const host = hosts.get(client);
    return host ? resyncFlights.get(host) : undefined;
  };
  const resync = (host: WakeHost): Promise<ChatResyncResult> => {
    const active = resyncFlights.get(host);
    if (active) return active.promise;
    const waiting = new Set([...authorized].filter(([client, seen]) => client.readyState === WebSocket.OPEN &&
      client.bufferedAmount < 1024 && Date.now() - seen <= 45000 && hosts.get(client) === host).map(([client]) => client));
    const result: ChatResyncResult = { browsers: waiting.size, responded: 0, tabs: 0, confirmed: 0 };
    if (!waiting.size) return Promise.resolve(result);
    const id = randomUUID();
    let resolve!: (value: ChatResyncResult) => void;
    const promise = new Promise<ChatResyncResult>(done => { resolve = done; });
    const finish = () => {
      if (resyncFlights.get(host)?.id !== id) return;
      clearTimeout(timer); resyncFlights.delete(host); resolve({ ...result });
    };
    const timer = setTimeout(finish, 12_000);
    timer.unref?.();
    resyncFlights.set(host, { id, waiting, reported: new Map(), result, finish, promise });
    for (const client of waiting) client.send('chat-resync-v2:' + id);
    return promise;
  };
  let epoch = 0;
  const upgrade = (request: http.IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => {
    const url = new URL(request.url ?? '', 'http://127.0.0.1');
    if (url.pathname !== '/wake' || !allowed(request) || sockets.clients.size >= 8) { socket.destroy(); return; }
    const host = url.searchParams.get('host');
    sockets.handleUpgrade(request, socket, head, (client) => {
      if (host === 'cos' || host === 'browser' || host === 'gemini') hosts.set(client, host);
      const generation = epoch;
      let authenticating = false;
      const deadline = setTimeout(() => client.terminate(), 5000);
      deadline.unref();
      client.on('error', () => client.terminate());
      client.on('close', () => {
        clearTimeout(deadline);
        if (authorized.delete(client)) {
          const why = dropped.get(client);
          if (why) {
            // The app's own drop always says so, and starts any pattern over.
            churnOf(named(client)).quiet = false;
            logInfo(`bridge: browser wake channel (${named(client)}) disconnected: ${why}`);
          } else browserClosed(named(client));
          changed();
        }
        const sync = resyncFor(client);
        if (sync?.waiting.delete(client) && sync.waiting.size === 0) sync.finish();
        hosts.delete(client);
        dropped.delete(client);
      });
      client.on('message', (bytes, binary) => {
        if (binary) { client.terminate(); return; }
        const message = bytes.toString();
        if (authorized.has(client)) {
          if (message === 'pong') authorized.set(client, Date.now());
          else {
            const detail = /^chat-resync-detail:([a-f0-9-]{36}):([0-9]{1,12}):([a-z0-9-]{8,64}):(confirmed|discarded|frozen|loading|wrong-document|bridge-unavailable|no-session|fiber-unavailable|journal-pending|recorder-error|recorder-unavailable|deadline)$/i.exec(message);
            if (detail) {
              const sync = resyncFor(client);
              if (!sync || sync.id !== detail[1] || !sync.waiting.has(client)) return;
              const reported = sync.reported.get(client) ?? new Set<number>();
              sync.reported.set(client, reported);
              const tabId = Number(detail[2]);
              if (reported.size >= 64 || reported.has(tabId)) return;
              reported.add(tabId);
              (sync.result.details ??= []).push({ tabId, conversationId: detail[3]!, reason: detail[4]! });
              return;
            }
            const receipt = /^chat-resync(?:-v2)?:([a-f0-9-]{36}):(unavailable|[0-9]{1,5}:[0-9]{1,5})$/i.exec(message);
            if (!receipt) { client.terminate(); return; }
            const sync = resyncFor(client);
            if (!sync || sync.id !== receipt[1] || !sync.waiting.has(client)) return;
            if (receipt[2] !== 'unavailable') {
              const [tabs, confirmed] = receipt[2]!.split(':').map(Number) as [number, number];
              if (confirmed > tabs || confirmed > 64) { client.terminate(); return; }
              sync.result.responded++; sync.result.tabs += tabs; sync.result.confirmed += confirmed;
            }
            sync.waiting.delete(client);
            if (!sync.waiting.size) sync.finish();
          }
          return;
        }
        if (authenticating) { client.terminate(); return; }
        authenticating = true;
        void authenticate(message, hosts.get(client)).then((ok) => {
          if (!ok || epoch !== generation) { client.terminate(); return; }
          if (client.readyState !== WebSocket.OPEN) return;
          clearTimeout(deadline);
          authorized.set(client, Date.now());
          browserOpened(named(client));
          changed();
          // Reconnection always reads current work; no lost notification is durable state.
          client.send('wake');
        }).catch(() => client.terminate());
      });
    });
  };
  server.on('upgrade', upgrade);
  const wake = (topic: string) => {
    for (const client of authorized.keys()) {
      if (client.readyState === WebSocket.OPEN && client.bufferedAmount < 1024) client.send(topic);
      else drop(client, client.readyState === WebSocket.OPEN ? 'its wake messages backed up' : 'its socket was no longer open');
    }
  };
  subscribers.add(wake);
  // Chrome 116+ keeps an extension worker alive with WebSocket activity under 30s.
  // This is a transport heartbeat, not a poll of chats or the outbox.
  const heartbeat = setInterval(() => {
    for (const [client, seen] of authorized) {
      if (Date.now() - seen > 45000) drop(client, `no answer for ${Math.round((Date.now() - seen) / 1000)} s`);
      else if (client.bufferedAmount >= 1024) drop(client, 'its wake messages backed up');
      else if (client.readyState === WebSocket.OPEN) client.send('ping');
    }
  }, 20000);
  heartbeat.unref();
  const revoke = () => {
    epoch++;
    for (const flight of resyncFlights.values()) flight.finish();
    const had = authorized.size > 0;
    for (const client of sockets.clients) client.terminate();
    authorized.clear();
    if (had) changed();
  };
  return { connected: (host?: WakeHost | 'chatgpt') => [...authorized].some(([client, seen]) => client.readyState === WebSocket.OPEN &&
    client.bufferedAmount < 1024 && Date.now() - seen <= 45000 &&
    (host === undefined || (host === 'chatgpt' ? hosts.get(client) !== 'gemini' : hosts.get(client) === host))), resync, revoke, dispose() {
    subscribers.delete(wake); clearInterval(heartbeat); server.off('upgrade', upgrade); revoke(); sockets.close();
    for (const entry of churn.values()) {
      for (const close of entry.pending) clearTimeout(close.timer);
      if (entry.flush) clearTimeout(entry.flush);
    }
  } };
}
