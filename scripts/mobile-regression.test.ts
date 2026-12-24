import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_RELAY_DOMAIN, buildPairingUri, defaultRandomBytes, generateX25519KeyPair,
  migrateRelayEndpoint, randomSecret } from '@agent-mobile/protocol';
import { authenticateMobileSocket, claimHost, readPairingCode } from '../apps/mobile/src/pairing';
import { resolveTerminalPalette, resolveUiPalette } from '../apps/mobile/src/palettes';
import {
  formatLocalDateTime,
  formatProjectLabel,
  formatReadableSessionTitle,
  formatShortPath,
} from '../apps/mobile/src/sessionFormat';
import { AgentMobileHostDaemon } from '../packages/host/src/daemon';
import { startAgentMobileRelay } from '../packages/relay/src/server';

describe('mobile pairing', () => {
  const makeCode = () => buildPairingUri({
    v: 1, hostId: 'host_test012', secret: randomSecret(), pub: generateX25519KeyPair().publicKey,
    name: '电脑', relay: DEFAULT_RELAY_DOMAIN,
  });

  test('preserves private relay choices and rejects invalid scans without sending a request', async () => {
    for (const value of ['192.168.0.3:8790', 'ws://172.20.10.3:18790', 'ws://127.0.0.1:48799', 'wss://relay.example.com:8443', DEFAULT_RELAY_DOMAIN]) {
      expect(migrateRelayEndpoint(value)).toBe(value);
    }
    expect(migrateRelayEndpoint('am.dyyrjj.xyz')).toBe(DEFAULT_RELAY_DOMAIN);
    expect(migrateRelayEndpoint('http://121.41.12.23:8790')).toBe(DEFAULT_RELAY_DOMAIN);
    const legacy = new URL(makeCode());
    for (const relay of ['http://121.41.12.23:8790', 'ws://121.41.12.23:8790']) {
      legacy.searchParams.set('relay', relay);
      const { payload, endpoint } = readPairingCode(legacy.toString());
      expect(payload.relay).toBe(DEFAULT_RELAY_DOMAIN);
      expect(endpoint.wsBase).toBe('wss://121.41.12.23:8790');
    }
    expect(readPairingCode(makeCode()).endpoint.wsBase).toBe('wss://121.41.12.23:8790');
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
  const light = resolveUiPalette('light', 'dark');
  const dark = resolveUiPalette('dark', 'light');
  expect(light.isDark).toBe(false);
  expect(light.bg).toBe('#FFFFFF');
  expect(light.surface).toBe('#FFFFFF');
  expect(light.border).toBe('#DCE3EE');
  expect(light.primary).toBe('#1D5BFF');
  expect(dark.isDark).toBe(true);
  expect(dark.bg).toBe('#0B1120');
  expect(dark.surface).toBe('#101829');
  expect(dark.border).toBe('#1F2D45');
});

test('formats readable session titles, project labels, and local timestamps cleanly', () => {
  expect(formatReadableSessionTitle('一键快筛与明细诊断的列表查询', '/Users/alice/orca/yt-erp', 'Claude')).toBe(
    '一键快筛与明细诊断的列表查询',
  );
  expect(formatReadableSessionTitle('Codex 会话 · 01a283b4-1', '/Users/alice/orca/agent_mobile', 'Codex')).toBe(
    'agent_mobile 历史会话',
  );
  expect(formatReadableSessionTitle('erp · e160f84f', '/Users/alice/orca/yt-erp', 'Claude')).toBe(
    'yt-erp 历史会话',
  );
  expect(formatProjectLabel('/Users/alice')).toBe('主目录');
  expect(formatProjectLabel('/Users/alice/orca/agent_mobile')).toBe('agent_mobile');
  expect(formatShortPath('/Users/alice/orca/agent_mobile')).toBe('~/orca/agent_mobile');
  expect(formatLocalDateTime('2026-12-17T15:15:34.072Z')).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  expect(formatLocalDateTime('invalid')).toBe('');
});
