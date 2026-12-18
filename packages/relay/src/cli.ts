import { DEFAULT_RELAY_DOMAIN, normalizeRelayEndpoints } from '@agent-mobile/protocol';
import { startAgentMobileRelay } from './server';

const hostname = process.env.AM_RELAY_HOST ?? '127.0.0.1';
const port = Number(process.env.AM_RELAY_PORT ?? '8790');
const publicDomain = process.env.AM_RELAY_DOMAIN ?? normalizeRelayEndpoints(DEFAULT_RELAY_DOMAIN).displayHost;
const siteDir = process.env.AM_SITE_DIR || undefined;

const relay = startAgentMobileRelay({ hostname, port, publicDomain, siteDir });
console.log(
  `[agent-mobile-relay] listening on ${relay.hostname}:${relay.port} (public endpoint: ${publicDomain})`,
);

const shutdown = async () => {
  console.log('[agent-mobile-relay] shutting down...');
  await relay.stop(true);
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
