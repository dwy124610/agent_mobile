import { describe, expect, test } from 'bun:test';
import {
  DEFAULT_RELAY_DOMAIN,
  buildPairingUri,
  createPairProof,
  decryptEnvelope,
  deriveSessionKey,
  encryptEnvelope,
  generateEd25519KeyPair,
  generateX25519KeyPair,
  hostIdFromSigningPubKey,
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

  test('validates Ed25519 relay challenge and pairing URI with am.dwy520ryj.xin', () => {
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
    expect(parsed.relay).toBe('am.dwy520ryj.xin');
    expect(parsed.hostId).toBe(hostId);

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
    expect(ep.displayHost).toBe('am.dwy520ryj.xin');
    expect(ep.isSecure).toBe(true);
  });
});
