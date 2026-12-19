import { expect, test } from 'bun:test';
import { DEFAULT_RELAY_DOMAIN, normalizeRelayEndpoints } from '@agent-mobile/protocol';
import { assertMobileRelayTransport } from '../apps/mobile/src/pairing';

test('Android accepts the existing relay, loopback and TLS; other cleartext is refused', () => {
  for (const relay of [DEFAULT_RELAY_DOMAIN, 'http://127.0.0.1:45900', 'http://localhost:45900', 'https://relay.example.test']) {
    expect(() => assertMobileRelayTransport(normalizeRelayEndpoints(relay), 'android')).not.toThrow();
  }
  for (const relay of ['http://192.168.1.2:45900', 'http://relay.example.test']) {
    expect(() => assertMobileRelayTransport(normalizeRelayEndpoints(relay), 'android')).toThrow('明文中继');
    expect(() => assertMobileRelayTransport(normalizeRelayEndpoints(relay), 'ios')).not.toThrow();
  }
});
