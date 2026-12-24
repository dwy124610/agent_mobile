import { sha256 } from '@noble/hashes/sha2.js';
import { hex } from '@scure/base';
import { z } from 'zod';

export const DEFAULT_RELAY_DOMAIN = 'https://121.41.12.23:8790';
export const DEFAULT_RELAY_ENDPOINT = DEFAULT_RELAY_DOMAIN;
export const PAIR_DEEP_LINK_SCHEME = 'agent-mobile';
export const MAX_ENVELOPE_BYTES = 1_572_864;

const PROTO_SEP = ':' + '//';

export const transportModeSchema = z.enum(['official', 'custom', 'lan']);
export type TransportMode = z.infer<typeof transportModeSchema>;

export interface NormalizedRelayEndpoints {
  wsBase: string;
  httpBase: string;
  displayHost: string;
  isSecure: boolean;
}

export interface ClassifiedRelayTransport {
  mode: TransportMode;
  host: string;
  label: string;
  endpoint: NormalizedRelayEndpoints;
}

export function isLanIPv4(host: string): boolean {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;
  const parts = host.split('.').map(Number);
  if (parts.some((part) => Number.isNaN(part) || part < 0 || part > 255)) return false;
  const [a, b] = parts as [number, number, number, number];
  return (
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254)
  );
}

export function isLoopbackHost(host: string): boolean {
  const lower = host.trim().toLowerCase();
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '[::1]' || lower === '::1';
}

const RETIRED_DEFAULT_HASHES = new Set([
  'b3db80e20b4b29aef91f1d55b0ad161621f68b997f33cbe4f24bcd32fbe430e1', // 1.0.1 retired domain
]);
const RETIRED_DEFAULT_HOSTS = new Set(['am.dyyrjj.xyz']);
// Match only retired official defaults. Never migrate private servers or nonstandard ports.
export function migrateRelayEndpoint(endpoint: string): string {
  const name = endpoint
    .trim()
    .toLowerCase()
    .replace(/^(?:https?|wss?):\/\//, '')
    .replace(/\/+$/, '')
    .replace(/:443$/, '');
  if (
    RETIRED_DEFAULT_HOSTS.has(name) ||
    // The former HTTP/WS default kept the same IP and port when it moved to TLS.
    name === '121.41.12.23:8790' ||
    RETIRED_DEFAULT_HASHES.has(hex.encode(sha256(new TextEncoder().encode(name))))
  ) {
    return DEFAULT_RELAY_DOMAIN;
  }
  return endpoint;
}

export function normalizeRelayEndpoints(rawRelayInput?: string): NormalizedRelayEndpoints {
  const trimmed = (rawRelayInput ?? '').trim() || DEFAULT_RELAY_DOMAIN;
  const sepIdx = trimmed.indexOf(PROTO_SEP);
  let scheme = '';
  let remainder = trimmed;
  if (sepIdx > 0) {
    scheme = trimmed.slice(0, sepIdx).toLowerCase();
    remainder = trimmed.slice(sepIdx + PROTO_SEP.length);
  }
  const hostPort = remainder.replace(/\/+$/, '');
  const match = /^(\[[\da-f:]+\]|[a-z0-9_-]+(?:\.[a-z0-9_-]+)*)(?::(\d{1,5}))?$/i.exec(hostPort);
  if (!['', 'wss', 'ws', 'https', 'http'].includes(scheme) || !match ||
      (match[2] && (Number(match[2]) < 1 || Number(match[2]) > 65535))) {
    throw new Error('请填写有效的中继域名或 IP:端口，不要包含路径和账号');
  }
  const host = match[1]!.toLowerCase();
  const isIpv4 = /^\d+\.\d+\.\d+\.\d+$/.test(host);
  const isPlainByDefault = host === 'localhost' || host === '[::1]' || isIpv4;
  try {
    new URL('https://' + hostPort);
  } catch {
    throw new Error('中继地址无效');
  }
  const isSecure =
    scheme === 'wss' || scheme === 'https'
      ? true
      : scheme === 'ws' || scheme === 'http'
        ? false
        : !isPlainByDefault;

  const wsProto = (isSecure ? 'wss' : 'ws') + PROTO_SEP;
  const httpProto = (isSecure ? 'https' : 'http') + PROTO_SEP;
  return {
    wsBase: `${wsProto}${hostPort}`,
    httpBase: `${httpProto}${hostPort}`,
    displayHost: hostPort,
    isSecure,
  };
}

export function classifyRelayEndpoint(rawRelayInput?: string): ClassifiedRelayTransport {
  const migrated = migrateRelayEndpoint(rawRelayInput ?? DEFAULT_RELAY_DOMAIN);
  const endpoint = normalizeRelayEndpoints(migrated);
  const official = normalizeRelayEndpoints(DEFAULT_RELAY_DOMAIN);
  if (endpoint.httpBase === official.httpBase) {
    return { mode: 'official', host: endpoint.displayHost, label: '官方中继', endpoint };
  }
  const hostname = new URL(endpoint.httpBase).hostname;
  if (!endpoint.isSecure && (isLanIPv4(hostname) || isLoopbackHost(hostname))) {
    return {
      mode: 'lan',
      host: endpoint.displayHost,
      label: `局域网 · ${endpoint.displayHost}`,
      endpoint,
    };
  }
  return {
    mode: 'custom',
    host: endpoint.displayHost,
    label: `自定义中继 · ${endpoint.displayHost}`,
    endpoint,
  };
}

export const transportIdSchema = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);
export const base64TokenSchema = z.string().regex(/^[A-Za-z0-9_-]{16,512}$/);
export const envelopeQosSchema = z.enum(['high', 'droppable']).default('high');
export type EnvelopeQos = z.infer<typeof envelopeQosSchema>;

export const envelopeSchema = z.object({
  v: z.literal(1),
  senderId: transportIdSchema,
  targetId: transportIdSchema,
  iv: z.string().regex(/^[A-Za-z0-9_-]{16}$/),
  ct: z.string().min(16).max(MAX_ENVELOPE_BYTES),
  qos: envelopeQosSchema.optional(),
});
export type EncryptedEnvelope = z.infer<typeof envelopeSchema>;

export const pairingUriPayloadSchema = z.object({
  v: z.literal(1),
  relay: z.string().min(3).max(256),
  hostId: transportIdSchema,
  secret: base64TokenSchema,
  pub: base64TokenSchema,
  name: z.string().min(1).max(80),
});
export type PairingUriPayload = z.infer<typeof pairingUriPayloadSchema>;

export function buildPairingUri(payload: PairingUriPayload): string {
  const params = new URLSearchParams({
    v: '1',
    relay: payload.relay,
    hostId: payload.hostId,
    secret: payload.secret,
    pub: payload.pub,
    name: payload.name,
  });
  return `${PAIR_DEEP_LINK_SCHEME}${PROTO_SEP}pair?${params.toString()}`;
}

export function parsePairingUri(uri: string): PairingUriPayload {
  const trimmed = uri.trim();
  const prefix = `${PAIR_DEEP_LINK_SCHEME}${PROTO_SEP}pair?`;
  if (!trimmed.startsWith(prefix)) {
    throw new Error(`无效的 Agent Mobile 配对链接（需以 ${PAIR_DEEP_LINK_SCHEME} 开头）`);
  }
  const params = new URLSearchParams(trimmed.slice(prefix.length));
  return pairingUriPayloadSchema.parse({
    v: Number(params.get('v')),
    relay: migrateRelayEndpoint(params.get('relay') ?? DEFAULT_RELAY_DOMAIN),
    hostId: params.get('hostId') ?? '',
    secret: params.get('secret') ?? '',
    pub: params.get('pub') ?? '',
    name: params.get('name') ?? 'Mac Host',
  });
}

export const pairClaimSchema = z.object({
  hostId: transportIdSchema,
  otp: base64TokenSchema,
  mobileId: transportIdSchema,
  deviceName: z.string().min(1).max(80),
  mobilePubKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  proof: base64TokenSchema,
});
export type PairClaimRequest = z.infer<typeof pairClaimSchema>;

export const welcomePayloadSchema = z.object({
  hostId: transportIdSchema,
  hostName: z.string(),
  platform: z.enum(['darwin', 'linux', 'win32']),
  relayAccessToken: base64TokenSchema,
  pairedAt: z.string(),
});
export type WelcomePayload = z.infer<typeof welcomePayloadSchema>;

export const hostAuthSchema = z.object({
  type: z.literal('host.auth'),
  publicKey: base64TokenSchema,
  signature: base64TokenSchema,
});

export const mobileAuthSchema = z.object({
  type: z.literal('mobile.auth'),
  mobileId: transportIdSchema,
  accessToken: base64TokenSchema,
});

export const hostRelayControlSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('relay.ping'),
    ts: z.number().optional(),
  }),
  z.object({
    type: z.literal('mobile.authorizations'),
    devices: z.array(z.object({ mobileId: transportIdSchema, authHash: base64TokenSchema })).max(64),
  }),
  z.object({
    type: z.literal('mobile.revoke'),
    mobileId: transportIdSchema,
  }),
  z.object({
    type: z.literal('pair.registerOtp'),
    requestId: z.string().min(1).max(64),
    otpHash: base64TokenSchema,
    ttlSec: z.number().int().min(30).max(900),
  }),
  z.object({
    type: z.literal('pair.accept'),
    claimId: transportIdSchema,
    mobileId: transportIdSchema,
    authHash: base64TokenSchema,
    encryptedWelcome: envelopeSchema,
  }),
  z.object({
    type: z.literal('pair.reject'),
    claimId: transportIdSchema,
    reason: z.string().optional(),
  }),
]);
export type HostRelayControl = z.infer<typeof hostRelayControlSchema>;

export const relayToPeerControlSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('relay.challenge'), nonce: base64TokenSchema }),
  z.object({ type: z.literal('relay.authenticated') }),
  z.object({ type: z.literal('relay.pong'), ts: z.number().optional() }),
  z.object({ type: z.literal('host.presence'), online: z.boolean() }),
  z.object({ type: z.literal('mobile.presence'), mobileId: transportIdSchema, online: z.boolean() }),
  z.object({ type: z.literal('device.revoked') }),
  z.object({
    type: z.literal('pair.otpRegistered'),
    requestId: z.string(),
    expiresAt: z.string(),
  }),
  z.object({
    type: z.literal('pair.request'),
    claimId: transportIdSchema,
    otpHash: base64TokenSchema,
    mobileId: transportIdSchema,
    deviceName: z.string().min(1).max(80),
    mobilePubKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    proof: base64TokenSchema,
  }),
]);
export type RelayToPeerControl = z.infer<typeof relayToPeerControlSchema>;
