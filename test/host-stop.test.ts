import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { bindHostStopCall, closeHostStopService, hostStopEnvironment } from '../src/main/plugins/host-stop.js';
import * as store from '../src/main/session/store.js';
import * as bridge from '../src/main/bridge.js';

afterEach(async () => { vi.restoreAllMocks(); await closeHostStopService(); });

describe('signed exact-call COS Stop authority', () => {
  it('rejects missing and retired tokens, and signs a single exact owner only', async () => {
    const env = await hostStopEnvironment();
    const first = { sessionId: 'session-aaaaaaaaaaaaa', conversationId: 'conversation-aaaaaaaaa', turnId: 'turn-aaaaaa' };
    const second = { sessionId: 'session-bbbbbbbbbbbbb', conversationId: 'conversation-bbbbbbbbb', turnId: 'turn-bbbbbb' };
    const a = bindHostStopCall(first);
    const b = bindHostStopCall(second);
    vi.spyOn(store, 'getSession').mockImplementation(async id => ({
      ...(id === first.sessionId ? first : second), activeTurnId: id === first.sessionId ? first.turnId : second.turnId
    } as never));
    vi.spyOn(bridge, 'sessionControlsFor').mockImplementation(async id => ({
      ...(id === first.sessionId ? first : second), activeTurnId: id === first.sessionId ? first.turnId : second.turnId,
      blocked: ''
    } as never));
    vi.spyOn(bridge, 'hostStopRequestedFor').mockImplementation((id, turn) =>
      id === first.sessionId && turn === first.turnId);

    const probe = async (callToken: string) => fetch(env.COS_HOST_STOP_ENDPOINT, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ protocol: 'cos.stop.v1', nonce: 'testing-nonce-1234567890', callToken })
    });
    expect((await probe('a'.repeat(64))).status).toBe(403);
    const bodyA = await (await probe(a.token)).json() as Record<string, string | number>;
    const bodyB = await (await probe(b.token)).json() as Record<string, string | number>;
    expect(bodyA).toMatchObject({ ...first, state: 'stop_requested' });
    expect(bodyB).toMatchObject({ ...second, state: 'running' });
    const signed = (body: typeof bodyA) => [body.protocol, body.nonce, body.sessionId,
      body.conversationId, body.turnId, body.state, String(body.issuedAt), String(body.expiresAt)].join('\n');
    expect(bodyA.mac).toBe(createHmac('sha256', Buffer.from(env.COS_HOST_STOP_KEY, 'hex')).update(signed(bodyA)).digest('hex'));
    a.release();
    expect((await probe(a.token)).status).toBe(403);
    b.release();
  });
});
