/** Per-call local Stop authority for the shared Photoshop MCP process.
 * A random call token crosses MCP _meta; the HTTP endpoint never guesses a
 * conversation from the process, socket, or last selected desktop chat.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { hostStopRequestedFor, sessionControlsFor } from '../bridge.js';
import { isChatBlocked } from '../session/blocked-chats.js';
import { getSession } from '../session/store.js';

type Owner = { sessionId: string; conversationId: string; turnId: string };
const leases = new Map<string, Owner>();
const key = randomBytes(32);
let server: Server | undefined;
let starting: Promise<string> | undefined;

export function bindHostStopCall(owner: Owner): { token: string; release: () => void } {
  if (leases.size >= 256) throw new Error('host_stop_capacity_exceeded');
  const token = randomBytes(32).toString('hex');
  leases.set(token, { ...owner });
  return { token, release: () => { leases.delete(token); } };
}

async function stateFor(owner: Owner): Promise<'running' | 'stop_requested' | 'blocked' | 'unknown'> {
  if (isChatBlocked(owner.conversationId)) return 'blocked';
  if (hostStopRequestedFor(owner.sessionId, owner.turnId)) return 'stop_requested';
  try {
    const summary = await getSession(owner.sessionId);
    if (!summary || summary.conversationId !== owner.conversationId || summary.activeTurnId !== owner.turnId)
      return 'unknown';
    const controls = await sessionControlsFor(owner.sessionId);
    if (controls.conversationId !== owner.conversationId || controls.activeTurnId !== owner.turnId)
      return 'unknown';
    if (controls.blocked) return 'blocked';
    if (hostStopRequestedFor(owner.sessionId, owner.turnId) ||
        (summary.hostStopRequestedTurn?.conversationId === owner.conversationId &&
          summary.hostStopRequestedTurn.turnId === owner.turnId)) return 'stop_requested';
    return 'running';
  } catch { return 'unknown'; }
}

function send(response: import('node:http').ServerResponse, status: number, data: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end(JSON.stringify(data));
}

/** Ephemeral loopback listener; the secret is supplied only to the owned child. */
export async function hostStopEnvironment(): Promise<{ COS_HOST_STOP_ENDPOINT: string; COS_HOST_STOP_KEY: string }> {
  if (!starting) starting = new Promise<string>((resolve, reject) => {
    const candidate = createServer((req, res) => {
      if (req.method !== 'POST' || req.url !== '/v1/stop-status') { send(res, 404, { error: 'not_found' }); return; }
      let raw = '';
      req.setEncoding('utf8');
      req.on('data', (chunk: string) => {
        raw += chunk;
        if (raw.length > 2048) req.destroy();
      });
      req.on('end', () => { void (async () => {
        let payload: unknown;
        try { payload = JSON.parse(raw); } catch { send(res, 400, { error: 'invalid' }); return; }
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) { send(res, 400, { error: 'invalid' }); return; }
        const { protocol, nonce, callToken } = payload as Record<string, unknown>;
        if (protocol !== 'cos.stop.v1' || typeof nonce !== 'string' || !/^[a-zA-Z0-9_-]{16,128}$/.test(nonce) ||
            typeof callToken !== 'string' || !/^[a-f0-9]{64}$/.test(callToken)) {
          send(res, 403, { error: 'invalid_identity' }); return;
        }
        const owner = leases.get(callToken);
        if (!owner) { send(res, 403, { error: 'unknown_call' }); return; }
        const state = await stateFor(owner);
        // Do not answer for a call retired while an awaited projection was read.
        if (leases.get(callToken) !== owner) { send(res, 409, { error: 'call_retired' }); return; }
        const issuedAt = Date.now(), expiresAt = issuedAt + 1000;
        const body = { protocol: 'cos.stop.v1', nonce, ...owner, state, issuedAt, expiresAt };
        const fields = [body.protocol, body.nonce, body.sessionId, body.conversationId, body.turnId,
          body.state, String(issuedAt), String(expiresAt)].join('\n');
        const mac = createHmac('sha256', key).update(fields, 'utf8').digest('hex');
        send(res, 200, { ...body, mac });
      })().catch(() => { if (!res.headersSent) send(res, 503, { error: 'unknown' }); }); });
    });
    candidate.on('error', reject);
    candidate.listen(0, '127.0.0.1', () => {
      const address = candidate.address();
      if (!address || typeof address === 'string') { candidate.close(); reject(new Error('host_stop_listener_invalid')); return; }
      server = candidate;
      resolve(`http://127.0.0.1:${address.port}/v1/stop-status`);
    });
  }).catch(error => { starting = undefined; throw error; });
  return { COS_HOST_STOP_ENDPOINT: await starting, COS_HOST_STOP_KEY: key.toString('hex') };
}

export async function closeHostStopService(): Promise<void> {
  leases.clear();
  if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
  server = undefined;
  starting = undefined;
}
