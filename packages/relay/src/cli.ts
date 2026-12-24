import { startAgentMobileRelay } from './server';
import { createApplePurchaseVerifier } from './applePurchase';

const hostname = process.env.AM_RELAY_HOST ?? '127.0.0.1';
const port = Number(process.env.AM_RELAY_PORT ?? '8790');
const siteDir = process.env.AM_SITE_DIR || undefined;
const parsePositive = (name: string, fallback: number) => {
  const value = Number(process.env[name] ?? fallback);
  return Number.isInteger(value) && value > 0 ? value : fallback;
};
const allowedOrigins = (process.env.AM_RELAY_ALLOWED_ORIGINS ?? '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);
const tlsCert = process.env.AM_RELAY_TLS_CERT;
const tlsKey = process.env.AM_RELAY_TLS_KEY;
if (Boolean(tlsCert) !== Boolean(tlsKey)) {
  throw new Error('AM_RELAY_TLS_CERT 和 AM_RELAY_TLS_KEY 必须同时设置');
}
const appleConfigValues = [
  process.env.AM_APPLE_ISSUER_ID,
  process.env.AM_APPLE_KEY_ID,
  process.env.AM_APPLE_PRIVATE_KEY_FILE,
  process.env.AM_APPLE_BUNDLE_ID,
  process.env.AM_APPLE_PRODUCT_ID,
  process.env.AM_APPLE_APP_ID,
  process.env.AM_APPLE_ROOT_CA_FILES,
  process.env.AM_RELAY_ENTITLEMENTS_FILE,
];
const appleConfigured = appleConfigValues.some(Boolean);
if (appleConfigured && appleConfigValues.some((value) => !value)) {
  throw new Error('Apple 会员校验需要同时设置 AM_APPLE_*、AM_APPLE_ROOT_CA_FILES 和 AM_RELAY_ENTITLEMENTS_FILE');
}
const applePurchaseVerifier = appleConfigured
  ? createApplePurchaseVerifier({
      issuerId: process.env.AM_APPLE_ISSUER_ID!,
      keyId: process.env.AM_APPLE_KEY_ID!,
      privateKeyFile: process.env.AM_APPLE_PRIVATE_KEY_FILE!,
      bundleId: process.env.AM_APPLE_BUNDLE_ID!,
      productId: process.env.AM_APPLE_PRODUCT_ID!,
      appAppleId: Number(process.env.AM_APPLE_APP_ID),
      rootCertificateFiles: process.env.AM_APPLE_ROOT_CA_FILES!.split(',').map((value) => value.trim()).filter(Boolean),
      entitlementsFile: process.env.AM_RELAY_ENTITLEMENTS_FILE!,
    })
  : undefined;

const relay = startAgentMobileRelay({
  hostname,
  port,
  siteDir,
  allowedOrigins,
  trustProxy: process.env.AM_RELAY_TRUST_PROXY === '1',
  maxRooms: parsePositive('AM_RELAY_MAX_ROOMS', 4_096),
  maxSocketsPerClient: parsePositive('AM_RELAY_MAX_SOCKETS_PER_CLIENT', 64),
  pairClaimsPerMinute: parsePositive('AM_RELAY_PAIR_CLAIMS_PER_MINUTE', 12),
  websocketHandshakesPerMinute: parsePositive('AM_RELAY_WS_HANDSHAKES_PER_MINUTE', 120),
  maxPendingClaimsPerRoom: parsePositive('AM_RELAY_MAX_PENDING_CLAIMS', 4),
  entitlementsFile: process.env.AM_RELAY_ENTITLEMENTS_FILE || undefined,
  defaultPlan: process.env.AM_RELAY_DEFAULT_PLAN === 'pro' ? 'pro' : 'free',
  freeDeviceLimit: parsePositive('AM_RELAY_FREE_DEVICE_LIMIT', 1),
  paidDeviceLimit: parsePositive('AM_RELAY_PAID_DEVICE_LIMIT', 3),
  tls: tlsCert && tlsKey ? { certFile: tlsCert, keyFile: tlsKey } : undefined,
  applePurchaseVerifier,
  applePurchaseVerificationsPerMinute: parsePositive('AM_APPLE_VERIFY_PER_MINUTE', 10),
});
console.log(
  `[agent-mobile-relay] listening on ${relay.hostname}:${relay.port}`,
);

const shutdown = async () => {
  console.log('[agent-mobile-relay] shutting down...');
  await relay.stop(true);
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
