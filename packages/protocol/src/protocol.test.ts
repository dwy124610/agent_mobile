import { describe, expect, test } from 'bun:test';
import {
  DEFAULT_RELAY_DOMAIN,
  buildPairingUri,
  classifyRelayEndpoint,
  createPairProof,
  decryptEnvelope,
  deriveSessionKey,
  encryptEnvelope,
  generateEd25519KeyPair,
  generateX25519KeyPair,
  hostIdFromSigningPubKey,
  isLanIPv4,
  isLoopbackHost,
  migrateRelayEndpoint,
  normalizeRelayEndpoints,
  otpHashFromClaimToken,
  parsePairingUri,
  randomId,
  randomSecret,
  relayClaimTokenFromSecret,
  signRelayChallenge,
  verifyRelayChallenge,
} from './index';

describe('@agent-mobile/protocol crypto & wire', () => {
  test('derives matching X25519 + HKDF session keys and encrypts/decrypts envelopes', () => {
    const hostSign = generateEd25519KeyPair();
    const hostId = hostIdFromSigningPubKey(hostSign.publicKey);
    const hostKem = generateX25519KeyPair();
    const mobileKem = generateX25519KeyPair();
    const mobileId = randomId();

    const hostSessionKey = deriveSessionKey(hostKem.privateKey, mobileKem.publicKey, hostId, mobileId);
    const mobileSessionKey = deriveSessionKey(mobileKem.privateKey, hostKem.publicKey, hostId, mobileId);
    expect(Buffer.from(hostSessionKey).toString('hex')).toBe(Buffer.from(mobileSessionKey).toString('hex'));

    const payload = { kind: 'rpc.req', channelId: randomId(), seq: 1, id: 'req_1', method: 'host.getSnapshot', params: {} };
    const env = encryptEnvelope(mobileSessionKey, mobileId, hostId, payload, 'high');
    expect(env.qos).toBe('high');

    const opened = decryptEnvelope<typeof payload>(hostSessionKey, env, mobileId, hostId);
    expect(opened).toEqual(payload);

    expect(() => decryptEnvelope(hostSessionKey, env, 'attacker_id_12345', hostId)).toThrow();
  });

  test('validates Ed25519 relay challenge, direct IP default and legacy domain migration', () => {
    const hostSign = generateEd25519KeyPair();
    const hostKem = generateX25519KeyPair();
    const hostId = hostIdFromSigningPubKey(hostSign.publicKey);
    const nonce = randomSecret();
    const sig = signRelayChallenge(hostSign.privateKey, hostId, nonce);
    expect(verifyRelayChallenge(hostSign.publicKey, hostId, nonce, sig)).toBe(true);
    expect(verifyRelayChallenge(hostSign.publicKey, hostId, randomSecret(), sig)).toBe(false);

    const qrSecret = randomSecret();
    const uri = buildPairingUri({
      v: 1,
      relay: DEFAULT_RELAY_DOMAIN,
      hostId,
      secret: qrSecret,
      pub: hostKem.publicKey,
      name: 'Example-Mac',
    });
    const parsed = parsePairingUri(uri);
    expect(parsed.relay).toBe('https://121.41.12.23:8790');
    expect(parsed.hostId).toBe(hostId);

    // Migrates retired domain to the direct IP relay while preserving custom endpoints
    expect(migrateRelayEndpoint('am.dyyrjj.xyz')).toBe('https://121.41.12.23:8790');
    expect(migrateRelayEndpoint('https://am.dyyrjj.xyz:443/')).toBe('https://121.41.12.23:8790');
    expect(migrateRelayEndpoint('wss://am.dyyrjj.xyz')).toBe('https://121.41.12.23:8790');
    expect(migrateRelayEndpoint('http://121.41.12.23:8790')).toBe('https://121.41.12.23:8790');
    expect(migrateRelayEndpoint('ws://121.41.12.23:8790/')).toBe('https://121.41.12.23:8790');
    expect(migrateRelayEndpoint('121.41.12.23:8790')).toBe('https://121.41.12.23:8790');
    expect(migrateRelayEndpoint('ws://121.41.12.23:8791')).toBe('ws://121.41.12.23:8791');
    expect(migrateRelayEndpoint('relay.custom.example:8443')).toBe('relay.custom.example:8443');

    const claimToken = relayClaimTokenFromSecret(qrSecret);
    expect(otpHashFromClaimToken(claimToken).length).toBeGreaterThan(20);
    const device = {
      mobileId: randomId(),
      mobilePubKey: hostKem.publicKey,
      deviceName: 'iPhone 16 Pro',
    };
    const proof = createPairProof(qrSecret, hostId, device);
    expect(proof.length).toBeGreaterThan(20);
    expect(createPairProof(qrSecret, hostId, { ...device, mobilePubKey: generateX25519KeyPair().publicKey })).not.toBe(proof);
    expect(createPairProof(qrSecret, hostId, { ...device, deviceName: 'another phone' })).not.toBe(proof);
    expect(createPairProof(qrSecret, randomId(), device)).not.toBe(proof);

    const ep = normalizeRelayEndpoints(DEFAULT_RELAY_DOMAIN);
    expect(ep.displayHost).toBe('121.41.12.23:8790');
    expect(ep.httpBase).toBe('https://121.41.12.23:8790');
    expect(ep.wsBase).toBe('wss://121.41.12.23:8790');
    expect(ep.isSecure).toBe(true);

    // Bare IPv4 defaults to ws/http while domain names still default to wss/https
    expect(normalizeRelayEndpoints('121.41.12.23:8790').wsBase).toBe('ws://121.41.12.23:8790');
    expect(normalizeRelayEndpoints('wss://121.41.12.23:8443').wsBase).toBe('wss://121.41.12.23:8443');
    expect(normalizeRelayEndpoints('relay.example.com').wsBase).toBe('wss://relay.example.com');

    // LAN IPv4 detection & relay transport classification
    expect(isLanIPv4('192.168.1.24')).toBe(true);
    expect(isLanIPv4('10.0.0.15')).toBe(true);
    expect(isLanIPv4('172.16.0.1')).toBe(true);
    expect(isLanIPv4('172.31.255.254')).toBe(true);
    expect(isLanIPv4('169.254.10.2')).toBe(true);
    expect(isLanIPv4('172.32.0.1')).toBe(false);
    expect(isLanIPv4('121.41.12.23')).toBe(false);
    expect(isLanIPv4('999.1.1.1')).toBe(false);
    expect(isLoopbackHost('127.0.0.1')).toBe(true);
    expect(isLoopbackHost('localhost')).toBe(true);
    expect(isLoopbackHost('192.168.1.1')).toBe(false);

    expect(classifyRelayEndpoint(DEFAULT_RELAY_DOMAIN).mode).toBe('official');
    expect(classifyRelayEndpoint('am.dyyrjj.xyz').mode).toBe('official');
    expect(classifyRelayEndpoint('ws://192.168.1.10:18790').mode).toBe('lan');
    expect(classifyRelayEndpoint('ws://192.168.1.10:18790').label).toBe('局域网 · 192.168.1.10:18790');
    expect(classifyRelayEndpoint('wss://relay.example.com').mode).toBe('custom');
    expect(classifyRelayEndpoint('wss://relay.example.com').label).toBe('自定义中继 · relay.example.com');
  });
});
