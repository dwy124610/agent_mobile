import { networkInterfaces } from 'node:os';
import { z } from 'zod';
import {
  DEFAULT_RELAY_DOMAIN,
  classifyRelayEndpoint,
  isLanIPv4,
  isLoopbackHost,
  migrateRelayEndpoint,
  normalizeRelayEndpoints,
  transportModeSchema,
} from '@agent-mobile/protocol';
import type { NormalizedRelayEndpoints, TransportMode } from '@agent-mobile/protocol';
import { startAgentMobileRelay } from '@agent-mobile/relay';

export const DEFAULT_LAN_PORT = 18790;

export const hostTransportConfigSchema = z.object({
  mode: transportModeSchema,
  customUrl: z.string().trim().max(256).optional(),
  lanHost: z.string().trim().max(64).optional(),
  lanPort: z.number().int().min(1024).max(65535).default(DEFAULT_LAN_PORT),
});
export type HostTransportConfig = z.infer<typeof hostTransportConfigSchema>;

export const transportDraftSchema = z.object({
  mode: transportModeSchema,
  customUrl: z.string().trim().max(256).optional(),
  lanHost: z.string().trim().max(64).optional(),
  lanPort: z.number().int().min(1024).max(65535).optional(),
  confirmed: z.boolean().optional(),
});
export type TransportDraft = z.infer<typeof transportDraftSchema>;

export interface ResolvedTransportRoute {
  mode: TransportMode;
  connectRelay: string;
  pairRelay: string;
  displayHost: string;
  embeddedLanPort?: number;
}

export interface EmbeddedLanRelayHandle {
  port: number;
  stop: (closeActive?: boolean) => Promise<void>;
}

export function listLanIPv4Addresses(): string[] {
  return [
    ...new Set(
      Object.values(networkInterfaces()).flatMap((items) =>
        (items ?? [])
          .filter((item) => !item.internal && item.family === 'IPv4' && isLanIPv4(item.address))
          .map((item) => item.address),
      ),
    ),
  ];
}

export function normalizeCustomRelayUrl(raw: string): NormalizedRelayEndpoints {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('请填写自定义中继地址，例如 wss://relay.example.com');
  }
  const ep = normalizeRelayEndpoints(migrateRelayEndpoint(trimmed));
  const official = normalizeRelayEndpoints(DEFAULT_RELAY_DOMAIN);
  if (ep.httpBase === official.httpBase) {
    throw new Error('此地址为官方中继，请直接切换到「官方中继」模式');
  }
  const hostname = new URL(ep.httpBase).hostname;
  if (!ep.isSecure) {
    if (isLoopbackHost(hostname)) return ep;
    if (isLanIPv4(hostname)) {
      throw new Error('局域网地址请切换到「局域网」模式，由本机自动启动内嵌中继');
    }
    throw new Error('公网自定义中继必须使用加密的 wss:// 或 https:// 地址');
  }
  return ep;
}

export async function probeCustomRelay(
  rawUrl: string,
  signal?: AbortSignal,
): Promise<{ relay: string; displayHost: string; latencyMs: number }> {
  const ep = normalizeCustomRelayUrl(rawUrl);
  const started = performance.now();
  const timeout = AbortSignal.timeout(5_000);
  const combined = signal ? AbortSignal.any([timeout, signal]) : timeout;
  try {
    const response = await fetch(`${ep.httpBase}/health`, {
      signal: combined,
      redirect: 'error',
    });
    const body: unknown = await response.json();
    if (
      response.ok &&
      body &&
      typeof body === 'object' &&
      'ok' in body &&
      body.ok === true &&
      'service' in body &&
      body.service === 'agent-mobile-relay'
    ) {
      return {
        relay: ep.wsBase,
        displayHost: ep.displayHost,
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
      };
    }
    throw new Error('该地址的 /health 未返回 Agent Mobile 中继状态');
  } catch (err) {
    if (err instanceof Error && err.message.includes('Agent Mobile')) throw err;
    const detail = err as { name?: string; code?: string };
    if (timeout.aborted || detail.name === 'TimeoutError') {
      throw new Error('自定义中继测活超时（5s），请检查服务器是否在线及防火墙放行情况');
    }
    if (/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY/i.test(detail.code ?? '')) {
      throw new Error('自定义中继 TLS 证书校验失败，请检查域名解析与 HTTPS 证书');
    }
    throw new Error('无法连接自定义中继 /health，请检查地址、TLS 证书及服务状态');
  }
}

export function deriveTransportConfigFromRelay(
  relayEndpoint: string,
  availableLanHosts = listLanIPv4Addresses(),
): HostTransportConfig {
  const classified = classifyRelayEndpoint(relayEndpoint);
  if (classified.mode === 'official') {
    return {
      mode: 'official',
      lanHost: availableLanHosts[0],
      lanPort: DEFAULT_LAN_PORT,
    };
  }
  const parsed = new URL(classified.endpoint.httpBase);
  const portNum = parsed.port ? Number(parsed.port) : undefined;
  if (
    classified.mode === 'lan' &&
    isLanIPv4(parsed.hostname) &&
    portNum !== undefined &&
    portNum >= 1024 &&
    portNum <= 65535
  ) {
    return {
      mode: 'lan',
      lanHost: parsed.hostname,
      lanPort: portNum,
    };
  }
  return {
    mode: 'custom',
    customUrl: classified.endpoint.wsBase,
    lanHost: availableLanHosts[0],
    lanPort: DEFAULT_LAN_PORT,
  };
}

export function buildTransportConfig(
  current: HostTransportConfig,
  draft: TransportDraft,
  availableLanHosts = listLanIPv4Addresses(),
): HostTransportConfig {
  const next: HostTransportConfig = {
    mode: draft.mode,
    customUrl: current.customUrl,
    lanHost: current.lanHost ?? availableLanHosts[0],
    lanPort: current.lanPort || DEFAULT_LAN_PORT,
  };
  if (draft.mode === 'official') {
    return next;
  }
  if (draft.mode === 'custom') {
    const ep = normalizeCustomRelayUrl(draft.customUrl ?? '');
    next.customUrl = ep.wsBase;
    return next;
  }
  const port = draft.lanPort ?? next.lanPort ?? DEFAULT_LAN_PORT;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('局域网端口需在 1024 到 65535 之间');
  }
  const chosenHost = (draft.lanHost ?? next.lanHost ?? availableLanHosts[0] ?? '').trim();
  if (!availableLanHosts.length) {
    throw new Error('未检测到可用局域网 IPv4，请确认电脑已连接 Wi-Fi 或以太网');
  }
  if (!chosenHost || !isLanIPv4(chosenHost) || !availableLanHosts.includes(chosenHost)) {
    throw new Error('请选择电脑当前有效的局域网 IPv4 地址');
  }
  next.lanHost = chosenHost;
  next.lanPort = port;
  return next;
}

export function resolveTransportRoute(config: HostTransportConfig): ResolvedTransportRoute {
  if (config.mode === 'official') {
    const ep = normalizeRelayEndpoints(DEFAULT_RELAY_DOMAIN);
    return {
      mode: 'official',
      connectRelay: DEFAULT_RELAY_DOMAIN,
      pairRelay: DEFAULT_RELAY_DOMAIN,
      displayHost: ep.displayHost,
    };
  }
  if (config.mode === 'custom') {
    const ep = normalizeCustomRelayUrl(config.customUrl ?? '');
    return {
      mode: 'custom',
      connectRelay: ep.wsBase,
      pairRelay: ep.wsBase,
      displayHost: ep.displayHost,
    };
  }
  const host = config.lanHost;
  const port = config.lanPort || DEFAULT_LAN_PORT;
  if (!host || !isLanIPv4(host)) {
    throw new Error('请选择电脑当前有效的局域网 IPv4 地址');
  }
  return {
    mode: 'lan',
    connectRelay: `ws://127.0.0.1:${port}`,
    pairRelay: `ws://${host}:${port}`,
    displayHost: `${host}:${port}`,
    embeddedLanPort: port,
  };
}

export function resolveDirectOverrideRoute(relayOverride: string): ResolvedTransportRoute {
  const migrated = migrateRelayEndpoint(relayOverride);
  const classified = classifyRelayEndpoint(migrated);
  const hostname = new URL(classified.endpoint.httpBase).hostname;
  const mode =
    classified.mode === 'official'
      ? 'official'
      : isLanIPv4(hostname) && !classified.endpoint.isSecure
        ? 'lan'
        : 'custom';
  return {
    mode,
    connectRelay: migrated,
    pairRelay: migrated,
    displayHost: classified.host,
  };
}

export function startEmbeddedLanRelay(port: number): EmbeddedLanRelayHandle {
  try {
    const srv = startAgentMobileRelay({ hostname: '0.0.0.0', port });
    return {
      port: srv.port,
      stop: (closeActive = true) => srv.stop(closeActive),
    };
  } catch {
    throw new Error(`无法启动局域网中继，端口 ${port} 可能已被占用，请更换端口后重试`);
  }
}
