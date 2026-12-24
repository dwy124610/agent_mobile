import { gcm } from '@noble/ciphers/aes.js';
import { ed25519, x25519 } from '@noble/curves/ed25519.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { base64url, base64urlnopad } from '@scure/base';
import { MAX_ENVELOPE_BYTES } from './wire';
import type { EncryptedEnvelope, EnvelopeQos, PairClaimRequest } from './wire';

export type RandomBytesFn = (size: number) => Uint8Array;

export const defaultRandomBytes: RandomBytesFn = (size) =>
  globalThis.crypto.getRandomValues(new Uint8Array(size));

export const encodeBase64Url = (bytes: Uint8Array): string => base64urlnopad.encode(bytes);
export const decodeBase64Url = (text: string): Uint8Array => base64urlnopad.decode(text);

const toUtf8 = (value: string): Uint8Array => new TextEncoder().encode(value);
const fromUtf8 = (bytes: Uint8Array): string =>
  new TextDecoder('utf-8', { fatal: true }).decode(bytes);

const domainTag = (domain: string, ...values: unknown[]): Uint8Array =>
  toUtf8(JSON.stringify([`agent-mobile/${domain}/1`, ...values]));

export const envelopeAAD = (senderId: string, targetId: string): Uint8Array =>
  domainTag('envelope-aad', senderId, targetId);

export const randomId = (random: RandomBytesFn = defaultRandomBytes): string =>
  encodeBase64Url(random(18));

export const randomSecret = (random: RandomBytesFn = defaultRandomBytes): string =>
  encodeBase64Url(random(32));

export interface KeyPairStrings {
  privateKey: string;
  publicKey: string;
}

export function generateX25519KeyPair(random: RandomBytesFn = defaultRandomBytes): KeyPairStrings {
  const priv = random(32);
  const pub = x25519.getPublicKey(priv);
  return { privateKey: encodeBase64Url(priv), publicKey: encodeBase64Url(pub) };
}

export function generateEd25519KeyPair(random: RandomBytesFn = defaultRandomBytes): KeyPairStrings {
  const priv = random(32);
  const pub = ed25519.getPublicKey(priv);
  return { privateKey: encodeBase64Url(priv), publicKey: encodeBase64Url(pub) };
}

export const x25519PublicFromPrivate = (privateKey: string): string =>
  encodeBase64Url(x25519.getPublicKey(decodeBase64Url(privateKey)));

export const ed25519PublicFromPrivate = (privateKey: string): string =>
  encodeBase64Url(ed25519.getPublicKey(decodeBase64Url(privateKey)));

export const hostIdFromSigningPubKey = (signingPublicKey: string): string =>
  encodeBase64Url(sha256(domainTag('host-id', signingPublicKey))).slice(0, 28);

/** Stable RFC 4122 UUID used to bind an Apple subscription to a relay host. */
export function appAccountTokenForHost(hostId: string): string {
  const bytes = sha256(domainTag('app-account', hostId));
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes.subarray(0, 16), (value) => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function deriveSessionKey(
  myPrivateKey: string,
  peerPublicKey: string,
  hostId: string,
  mobileId: string,
): Uint8Array {
  const shared = x25519.getSharedSecret(
    decodeBase64Url(myPrivateKey),
    decodeBase64Url(peerPublicKey),
  );
  return hkdf(sha256, shared, undefined, domainTag('session-key', hostId, mobileId), 32);
}

export const relayClaimTokenFromSecret = (qrSecret: string): string =>
  encodeBase64Url(sha256(domainTag('claim-token', qrSecret)));

export const otpHashFromClaimToken = (claimToken: string): string =>
  encodeBase64Url(sha256(domainTag('otp-hash', claimToken)));

export const relayAccessHashFromToken = (accessToken: string): string =>
  encodeBase64Url(sha256(domainTag('relay-access', accessToken)));

export function createPairProof(
  qrSecret: string,
  hostId: string,
  device: Pick<PairClaimRequest, 'mobileId' | 'mobilePubKey' | 'deviceName'>,
): string {
  return encodeBase64Url(
    hmac(
      sha256,
      decodeBase64Url(qrSecret),
      domainTag('pair-proof', hostId, device.mobileId, device.mobilePubKey, device.deviceName),
    ),
  );
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function signRelayChallenge(signingPrivateKey: string, hostId: string, nonce: string): string {
  return encodeBase64Url(
    ed25519.sign(domainTag('relay-challenge', hostId, nonce), decodeBase64Url(signingPrivateKey)),
  );
}

export function verifyRelayChallenge(
  signingPublicKey: string,
  hostId: string,
  nonce: string,
  signature: string,
): boolean {
  try {
    if (hostIdFromSigningPubKey(signingPublicKey) !== hostId) return false;
    return ed25519.verify(
      decodeBase64Url(signature),
      domainTag('relay-challenge', hostId, nonce),
      decodeBase64Url(signingPublicKey),
      { zip215: false },
    );
  } catch {
    return false;
  }
}

export function encryptEnvelope(
  sessionKey: Uint8Array,
  senderId: string,
  targetId: string,
  payload: unknown,
  qos: EnvelopeQos = 'high',
  random: RandomBytesFn = defaultRandomBytes,
): EncryptedEnvelope {
  const iv = random(12);
  const cipher = gcm(sessionKey, iv, envelopeAAD(senderId, targetId));
  const ctBytes = cipher.encrypt(toUtf8(JSON.stringify(payload)));
  const ct = base64url.encode(ctBytes).replace(/=+$/, '');
  if (ct.length > MAX_ENVELOPE_BYTES) {
    throw new Error('Encrypted envelope exceeds maximum size');
  }
  return {
    v: 1,
    senderId,
    targetId,
    iv: encodeBase64Url(iv),
    ct,
    qos,
  };
}

export function decryptEnvelope<T = unknown>(
  sessionKey: Uint8Array,
  envelope: EncryptedEnvelope,
  expectedSenderId: string,
  expectedTargetId: string,
): T {
  if (envelope.senderId !== expectedSenderId || envelope.targetId !== expectedTargetId) {
    throw new Error('Envelope participant ID mismatch');
  }
  if (envelope.ct.includes('=')) {
    throw new Error('Expected unpadded base64url ciphertext');
  }
  const padded = envelope.ct.padEnd(Math.ceil(envelope.ct.length / 4) * 4, '=');
  const ctBytes = base64url.decode(padded);
  const plainBytes = gcm(
    sessionKey,
    decodeBase64Url(envelope.iv),
    envelopeAAD(expectedSenderId, expectedTargetId),
  ).decrypt(ctBytes);
  return JSON.parse(fromUtf8(plainBytes)) as T;
}
