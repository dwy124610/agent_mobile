import { expect, test } from 'bun:test';
import { DEFAULT_RELAY_DOMAIN, normalizeRelayEndpoints } from '@agent-mobile/protocol';
import { assertMobileRelayTransport } from '../apps/mobile/src/pairing';

test('Android accepts official relay, loopback, private LAN IPv4 and TLS; public cleartext is refused', () => {
  for (const relay of [
    DEFAULT_RELAY_DOMAIN,
    'http://127.0.0.1:45900',
    'http://localhost:45900',
    'ws://192.168.1.2:18790',
    'ws://10.0.0.8:18790',
    'ws://172.16.0.5:18790',
    'ws://169.254.1.2:18790',
    'https://relay.example.test',
    'wss://relay.example.test',
  ]) {
    expect(() => assertMobileRelayTransport(normalizeRelayEndpoints(relay), 'android')).not.toThrow();
  }
  for (const relay of ['http://relay.example.test', 'http://8.8.8.8:8790', 'ws://172.32.0.1:8790']) {
    expect(() => assertMobileRelayTransport(normalizeRelayEndpoints(relay), 'android')).toThrow('明文中继');
    expect(() => assertMobileRelayTransport(normalizeRelayEndpoints(relay), 'ios')).not.toThrow();
  }
});
