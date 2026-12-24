import { afterEach, describe, expect, test } from 'bun:test';
import { startAgentMobileRelay } from './server';

const running: Array<{ stop: (closeActive?: boolean) => Promise<void> }> = [];

afterEach(async () => {
  while (running.length) await running.pop()!.stop(true);
});

function start(options: Parameters<typeof startAgentMobileRelay>[0] = {}) {
  const relay = startAgentMobileRelay({ hostname: '127.0.0.1', port: 0, ...options });
  running.push(relay);
  return `http://127.0.0.1:${relay.port}`;
}

describe('relay HTTP safety boundaries', () => {
  test('keeps health usable while refusing cross-site origins', async () => {
    const base = start();
    const sameOrigin = await fetch(`${base}/health`, {
      headers: { Origin: base },
    });
    expect(sameOrigin.status).toBe(200);
    expect(sameOrigin.headers.get('access-control-allow-origin')).toBe(base);

    const crossSite = await fetch(`${base}/health`, {
      headers: { Origin: 'https://attacker.example' },
    });
    expect(crossSite.status).toBe(403);
    expect(await crossSite.json()).toEqual({ ok: false, error: 'ORIGIN_NOT_ALLOWED' });
  });

  test('rate-limits pairing attempts inside the relay process', async () => {
    const base = start({ pairClaimsPerMinute: 1 });
    const first = await fetch(`${base}/pair/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(first.status).toBe(400);

    const second = await fetch(`${base}/pair/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(second.status).toBe(429);
    expect(second.headers.get('retry-after')).toBe('60');
  });

  test('does not expose a fake Apple entitlement when verification is unconfigured', async () => {
    const base = start();
    const response = await fetch(`${base}/v1/apple/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hostId: 'host_test', productId: 'agentmobile.pro.monthly', transactionId: '1' }),
    });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false, error: 'APPLE_VERIFICATION_NOT_CONFIGURED' });
  });
});
