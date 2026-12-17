import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_RELAY_DOMAIN, buildPairingUri, defaultRandomBytes, generateX25519KeyPair,
  migrateRelayEndpoint, randomSecret } from '@agent-mobile/protocol';
import { authenticateMobileSocket, claimHost, readPairingCode } from '../apps/mobile/src/pairing';
import { resolveTerminalPalette, resolveUiPalette } from '../apps/mobile/src/palettes';
import { AgentMobileHostDaemon } from '../packages/host/src/daemon';
import { startAgentMobileRelay } from '../packages/relay/src/server';

describe('mobile pairing', () => {
  const makeCode = () => buildPairingUri({
    v: 1, hostId: 'host_test012', secret: randomSecret(), pub: generateX25519KeyPair().publicKey,
    name: '电脑', relay: DEFAULT_RELAY_DOMAIN,
  });

  test('preserves private relay choices and rejects invalid scans without sending a request', async () => {
    for (const value of ['192.168.0.3:8790', 'wss://relay.example.com:8443', DEFAULT_RELAY_DOMAIN]) {
      expect(migrateRelayEndpoint(value)).toBe(value);
    }
    expect(readPairingCode(makeCode()).endpoint.wsBase).toBe('wss://am.dyyrjj.xyz');
    let invoked = false;
    await expect(claimHost('agent-mobile://pair?v=1', 'phone', defaultRandomBytes, async () => {
      invoked = true;
      return new Response();
    })).rejects.toThrow('配对码无效');
    expect(invoked).toBe(false);
  });

  test('authenticates once whether the handshake finishes first or last, and skips a replaced socket', () => {
    const profile = { mobileId: 'test_mobile', relayAccessToken: 'test_token' };
    for (const state of [WebSocket.CONNECTING, WebSocket.OPEN]) {
      const sent: string[] = [];
      const socket = { readyState: state, send: (data: string) => sent.push(data) };
      const ws = socket as unknown as WebSocket;
      authenticateMobileSocket(ws, profile);
      expect(sent).toHaveLength(state === WebSocket.OPEN ? 1 : 0);
      socket.readyState = WebSocket.OPEN;
      ws.onopen?.(new Event('open'));
      expect(ws.onopen).toBeNull();
      expect(sent.map(data => JSON.parse(data))).toEqual([
        { type: 'mobile.auth', mobileId: profile.mobileId, accessToken: profile.relayAccessToken },
      ]);
      authenticateMobileSocket(ws, profile, () => false);
      expect(sent).toHaveLength(1);
    }
  });

  test('maps network, proxy, invalid JSON, expired and offline errors without leaking response text', async () => {
    for (const [status, body, error] of [
      [404, '<html>private</html>', '中继暂不可用'],
      [502, 'null', '中继暂不可用'],
      [503, '{"error":"HOST_OFFLINE"}', '电脑不在线'],
      [409, '{"error":"INVALID_OTP"}', '配对码已失效'],
      [429, '', '操作频繁'],
      [200, '{"ok":true,"encryptedWelcome":"private"}', '主机验证失败'],
    ] as const) {
      await expect(claimHost(makeCode(), 'phone', defaultRandomBytes, async () =>
        new Response(body, { status }))).rejects.toThrow(error);
    }
    await expect(claimHost(makeCode(), 'phone', defaultRandomBytes, async () => {
      throw new Error('private');
    })).rejects.toThrow('连接失败');
  });

  test('claims the same QR once using the app implementation', async () => {
    const relay = startAgentMobileRelay({ hostname: '127.0.0.1', port: 0 });
    const state = mkdtempSync(join(tmpdir(), 'am-phone-'));
    const host = new AgentMobileHostDaemon({
      customStateRootDir: state, relayOverride: '127.0.0.1:' + relay.port,
      dashboardPortOverride: 0, disableWebDashboard: true,
    });
    try {
      host.start();
      for (let i = 0; i < 100 && !host.isRelayAuthenticated; i++) await Bun.sleep(20);
      const { uri } = await host.createPairingOffer();
      const phone = await claimHost(uri, 'iPhone', defaultRandomBytes);
      expect(phone.hostId).toBe(host.state.hostId);
      expect(phone.mobileId).toBe(host.state.pairedDevices[0]!.mobileId);
      await expect(claimHost(uri, 'iPhone', defaultRandomBytes)).rejects.toThrow('配对码已失效');
      expect(host.state.pairedDevices).toHaveLength(1);
    } finally {
      await host.stop();
      await relay.stop(true);
      rmSync(state, { recursive: true, force: true });
    }
  });
});

test('the terminal follows the effective app appearance unless pinned', () => {
  for (const scheme of ['light', 'dark'] as const) {
    const { isDark } = resolveUiPalette('system', scheme);
    expect(isDark).toBe(scheme === 'dark');
    expect(resolveTerminalPalette('auto', isDark).isDark).toBe(isDark);
    expect(resolveTerminalPalette('tokyo_night', isDark).isDark).toBe(true);
    expect(resolveTerminalPalette('clean_light', isDark).isDark).toBe(false);
  }
  expect(resolveUiPalette('light', 'dark').bg).toBe('#FFFFFF');
  expect(resolveUiPalette('dark', 'light').isDark).toBe(true);
});
