import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'bun:test';
import { DEFAULT_RELAY_DOMAIN, parsePairingUri } from '@agent-mobile/protocol';
import { startAgentMobileRelay } from '@agent-mobile/relay';
import { AgentMobileHostDaemon } from './daemon';
import {
  DEFAULT_LAN_PORT,
  buildTransportConfig,
  deriveTransportConfigFromRelay,
  listLanIPv4Addresses,
  normalizeCustomRelayUrl,
  probeCustomRelay,
  resolveTransportRoute,
} from './transport';

describe('@agent-mobile/host transport modes', () => {
  test('validates custom relay URLs and builds official/custom/lan routes', () => {
    expect(normalizeCustomRelayUrl('wss://relay.example.com').wsBase).toBe('wss://relay.example.com');
    expect(normalizeCustomRelayUrl('relay.example.com:8443').wsBase).toBe('wss://relay.example.com:8443');
    expect(normalizeCustomRelayUrl('127.0.0.1:8790').wsBase).toBe('ws://127.0.0.1:8790');

    expect(() => normalizeCustomRelayUrl(DEFAULT_RELAY_DOMAIN)).toThrow('官方中继');
    expect(() => normalizeCustomRelayUrl('http://192.168.1.10:18790')).toThrow('局域网');
    expect(() => normalizeCustomRelayUrl('http://8.8.8.8:8790')).toThrow('wss://');
    expect(() => normalizeCustomRelayUrl('ws://relay.example.com')).toThrow('wss://');

    const official = buildTransportConfig({ mode: 'official', lanPort: DEFAULT_LAN_PORT }, { mode: 'official' }, ['192.168.1.20']);
    expect(resolveTransportRoute(official)).toEqual({
      mode: 'official',
      connectRelay: DEFAULT_RELAY_DOMAIN,
      pairRelay: DEFAULT_RELAY_DOMAIN,
      displayHost: '121.41.12.23:8790',
    });

    const custom = buildTransportConfig(
      official,
      { mode: 'custom', customUrl: 'https://relay.example.com' },
      ['192.168.1.20'],
    );
    expect(resolveTransportRoute(custom)).toEqual({
      mode: 'custom',
      connectRelay: 'wss://relay.example.com',
      pairRelay: 'wss://relay.example.com',
      displayHost: 'relay.example.com',
    });

    const lan = buildTransportConfig(
      custom,
      { mode: 'lan', lanHost: '192.168.1.20', lanPort: 19790 },
      ['192.168.1.20'],
    );
    expect(resolveTransportRoute(lan)).toEqual({
      mode: 'lan',
      connectRelay: 'ws://127.0.0.1:19790',
      pairRelay: 'ws://192.168.1.20:19790',
      displayHost: '192.168.1.20:19790',
      embeddedLanPort: 19790,
    });

    expect(deriveTransportConfigFromRelay('ws://192.168.1.20:19790', ['192.168.1.20'])).toMatchObject({
      mode: 'lan',
      lanHost: '192.168.1.20',
      lanPort: 19790,
    });
    expect(deriveTransportConfigFromRelay('127.0.0.1:8790', ['192.168.1.20'])).toMatchObject({
      mode: 'custom',
      customUrl: 'ws://127.0.0.1:8790',
    });
  });

  test('probes Agent Mobile relay /health and rejects unrelated services', async () => {
    const relay = startAgentMobileRelay({ hostname: '127.0.0.1', port: 0 });
    const fake = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch() {
        return Response.json({ ok: true, service: 'other-service' });
      },
    });
    try {
      const ok = await probeCustomRelay(`ws://127.0.0.1:${relay.port}`);
      expect(ok.relay).toBe(`ws://127.0.0.1:${relay.port}`);
      expect(ok.latencyMs).toBeGreaterThanOrEqual(1);

      await expect(probeCustomRelay(`ws://127.0.0.1:${fake.port}`)).rejects.toThrow('Agent Mobile');
    } finally {
      await relay.stop(true);
      await fake.stop(true);
    }
  });

  test('switches transport modes with confirmation and runs embedded LAN relay', async () => {
    const lanHosts = listLanIPv4Addresses();
    const tmpDir = mkdtempSync(join(tmpdir(), 'am-transport-'));
    const relay1 = startAgentMobileRelay({ hostname: '127.0.0.1', port: 0 });
    const relay2 = startAgentMobileRelay({ hostname: '127.0.0.1', port: 0 });
    const daemon = new AgentMobileHostDaemon({
      customStateRootDir: tmpDir,
      relayOverride: `127.0.0.1:${relay1.port}`,
      disableWebDashboard: true,
    });
    daemon.start();
    try {
      for (let i = 0; i < 80 && !daemon.isRelayAuthenticated; i++) await Bun.sleep(25);
      expect(daemon.isRelayAuthenticated).toBe(true);

      // Simulate an already paired device to verify switch confirmation
      daemon.state.pairedDevices.push({
        mobileId: 'mob_existing_1234',
        deviceName: 'Test Phone',
        mobilePubKey: daemon.state.kemKeys.publicKey,
        accessTokenHash: 'hash_placeholder_1234567890',
        pairedAt: new Date().toISOString(),
        lastSeenAt: new Date().toISOString(),
      });

      const needsConfirm = await daemon.configureTransport({
        mode: 'custom',
        customUrl: `ws://127.0.0.1:${relay2.port}`,
      });
      expect(needsConfirm).toEqual({ confirm: true, pairedCount: 1 });
      expect(daemon.state.pairedDevices).toHaveLength(1);

      const switchedCustom = await daemon.configureTransport({
        mode: 'custom',
        customUrl: `ws://127.0.0.1:${relay2.port}`,
        confirmed: true,
      });
      expect(switchedCustom.confirm).toBe(false);
      if (!switchedCustom.confirm) {
        expect(switchedCustom.switched).toBe(true);
        expect(switchedCustom.latencyMs).toBeGreaterThanOrEqual(1);
        expect(switchedCustom.transport.mode).toBe('custom');
        expect(switchedCustom.transport.pairRelay).toBe(`ws://127.0.0.1:${relay2.port}`);
      }
      expect(daemon.state.pairedDevices).toHaveLength(0);
      expect(daemon.isRelayAuthenticated).toBe(true);

      if (lanHosts.length > 0) {
        const lanPort = 47000 + Math.floor(Math.random() * 10000);
        const switchedLan = await daemon.configureTransport({
          mode: 'lan',
          lanHost: lanHosts[0],
          lanPort,
          confirmed: true,
        });
        expect(switchedLan.confirm).toBe(false);
        if (!switchedLan.confirm) {
          expect(switchedLan.switched).toBe(true);
          expect(switchedLan.transport.mode).toBe('lan');
          expect(switchedLan.transport.lanRunning).toBe(true);
          expect(switchedLan.transport.pairRelay).toBe(`ws://${lanHosts[0]}:${lanPort}`);
        }
        expect(daemon.isRelayAuthenticated).toBe(true);

        const offer = await daemon.createPairingOffer();
        const parsed = parsePairingUri(offer.uri);
        expect(parsed.relay).toBe(`ws://${lanHosts[0]}:${lanPort}`);

        const health = await fetch(`http://127.0.0.1:${lanPort}/health`).then((r) => r.json());
        expect(health).toEqual({ ok: true, service: 'agent-mobile-relay' });

        // Switching back away from LAN shuts down the embedded LAN relay
        const backCustom = await daemon.configureTransport({
          mode: 'custom',
          customUrl: `ws://127.0.0.1:${relay2.port}`,
          confirmed: true,
        });
        expect(backCustom.confirm).toBe(false);
        if (!backCustom.confirm) expect(backCustom.transport.lanRunning).toBe(false);
      }
    } finally {
      await daemon.stop();
      await relay1.stop(true);
      await relay2.stop(true);
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
