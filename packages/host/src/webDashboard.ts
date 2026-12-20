import { readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import QRCode from 'qrcode';
import { z } from 'zod';
import {
  DEFAULT_RELAY_DOMAIN, constantTimeEqual, pendingApprovalPromptSchema, randomSecret,
  sessionStatusSchema, simulatorAiActionOverlaySchema, transportIdSchema, normalizeRelayEndpoints,
} from '@agent-mobile/protocol';
import type { PendingApprovalPrompt, SessionStatus, SimulatorAiActionOverlay, TransportMode } from '@agent-mobile/protocol';
import { atomicWriteJson } from './paths';
import type { HostPersistedState } from './paths';
import { LocalScripts, scriptSchema } from './localScripts';
import { transportDraftSchema } from './transport';
import type { TransportDraft } from './transport';
import html from './dashboard/index.html' with { type: 'text' };
import css from './dashboard/style.css' with { type: 'text' };
import js from './dashboard/app.js' with { type: 'text' };

export interface HostTransportStatus {
  mode: TransportMode;
  pairRelay: string;
  displayHost: string;
  defaultRelay: string;
  customUrl?: string;
  customLatencyMs?: number;
  lanHost?: string;
  lanPort: number;
  lanHosts: string[];
  lanRunning: boolean;
  issue?: string;
}

export interface DashboardControllerHooks {
  getState: () => HostPersistedState;
  getTransportStatus: () => HostTransportStatus;
  isRelayConnected: () => boolean;
  isOnline: (mobileId: string) => boolean;
  activeOffer: () => string | null;
  createPairingOffer: () => Promise<{ uri: string; expiresAt: string; relayHost: string }>;
  updateRelayEndpoint: (next: string) => Promise<void>;
  configureTransport: (draft: TransportDraft) => Promise<
    | { confirm: true; pairedCount: number }
    | { confirm: false; switched: boolean; reconnected: boolean; latencyMs?: number; transport: HostTransportStatus }
  >;
  probeCustomRelay: (url: string) => Promise<{ relay: string; displayHost: string; latencyMs: number }>;
  revokeMobileDevice: (mobileId: string) => void;
  toggleAgent: (id: string, enabled: boolean) => void;
  onLocalSimAiAction: (action: Omit<SimulatorAiActionOverlay, 'actionId' | 'timestamp'>) => SimulatorAiActionOverlay;
  onLocalSessionHook: (sessionId: string, status: SessionStatus, approval?: PendingApprovalPrompt) => void;
}

const tokenFile = (dir: string, port: number) => join(dir, 'dashboard-' + port + '.json');
const DEFAULT_MOBILE_DOWNLOAD_PORT = 45981;
const mobileDownloadPort = (() => {
  const value = Number(process.env.AM_DOWNLOAD_PORT ?? DEFAULT_MOBILE_DOWNLOAD_PORT);
  return Number.isInteger(value) && value >= 1024 && value <= 65535 ? value : DEFAULT_MOBILE_DOWNLOAD_PORT;
})();
export function readDashboardToken(dir: string, port: number): string {
  return JSON.parse(readFileSync(tokenFile(dir, port), 'utf8')).token;
}

const simAction = simulatorAiActionOverlaySchema.omit({ actionId: true, timestamp: true });
const sessionHook = z.object({
  sessionId: z.string().min(1), status: sessionStatusSchema, approval: pendingApprovalPromptSchema.optional(),
});
const idSchema = scriptSchema.pick({ id: true });
const headers = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
};
const ok = (data: object = {}) => Response.json({ ok: true, ...data }, { headers });
const error = (status: number, error: string) => Response.json({ ok: false, error }, { headers, status });
const asset = (body: BodyInit, type: string) =>
  new Response(body, { headers: { ...headers, 'Content-Type': type + '; charset=utf-8' } });

export function startLocalWebDashboard(port: number, configDir: string, hooks: DashboardControllerHooks) {
  const scripts = new LocalScripts(configDir);
  const token = randomSecret();
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port,
    maxRequestBodySize: 64 * 1024,
    development: false,
    async fetch(req, srv) {
      const host = '127.0.0.1:' + srv.port;
      const origin = req.headers.get('origin');
      if (req.headers.get('host') !== host || (origin && origin !== 'http://' + host)) {
        return error(403, '仅允许本机同源访问');
      }
      const url = new URL(req.url);
      const path = url.pathname;
      const get = req.method === 'GET';
      if (get && path === '/') return asset(String(html), 'text/html');
      if (get && path === '/style.css') return asset(css, 'text/css');
      if (get && path === '/app.js') return asset(js, 'text/javascript');
      if (!constantTimeEqual(req.headers.get('authorization') || '', 'Bearer ' + token)) {
        return error(401, '请在本机执行 am open 重新打开控制台');
      }
      try {
        if (get && path === '/api/status') {
          const st = hooks.getState();
          const transport = hooks.getTransportStatus();
          return ok({
            hostId: st.hostId, hostName: st.hostName, relayEndpoint: transport.pairRelay,
            defaultRelay: DEFAULT_RELAY_DOMAIN, relayConnected: hooks.isRelayConnected(),
            transport, mobileDownloadPort,
            platform: process.platform, arch: process.arch, activeOffer: hooks.activeOffer(),
            pairedDevices: st.pairedDevices.map(({ mobileId, deviceName, pairedAt, lastSeenAt }) => ({
              mobileId, deviceName, pairedAt, lastSeenAt, online: hooks.isOnline(mobileId),
            })),
            agents: st.agents.map(({ id, displayName, installedOnHost, enabledInTabBar, command }) =>
              ({ id, displayName, installedOnHost, enabledInTabBar, command })),
            ...scripts.snapshot(),
          });
        }
        if (get && path === '/api/run') return ok({ run: scripts.details(url.searchParams.get('id') || '') });
        if (req.method !== 'POST') return error(405, '请求方法不支持');
        if (req.headers.get('content-type')?.split(';')[0] !== 'application/json') {
          return error(415, '请使用 JSON');
        }
        const body: unknown = await req.json();
        switch (path) {
          case '/api/scripts/save':
            return ok({ script: scripts.save(scriptSchema.partial({ id: true }).parse(body)) });
          case '/api/scripts/delete':
            scripts.remove(idSchema.parse(body).id);
            return ok();
          case '/api/scripts/run':
            return ok({ runId: scripts.start(idSchema.parse(body).id) });
          case '/api/scripts/stop':
            scripts.stop(idSchema.parse(body).id);
            return ok();
          case '/api/pair': {
            if (!hooks.isRelayConnected()) return error(503, '中继尚未连接，请先检查连接设置');
            const offer = await hooks.createPairingOffer();
            const qr = await QRCode.toDataURL(offer.uri, { margin: 4, width: 360, errorCorrectionLevel: 'M' });
            return ok({ ...offer, qr, activeOffer: hooks.activeOffer() });
          }
          case '/api/relay': {
            const endpoint = z.object({ relayEndpoint: z.string().trim().max(256) }).parse(body).relayEndpoint || DEFAULT_RELAY_DOMAIN;
            normalizeRelayEndpoints(endpoint);
            await hooks.updateRelayEndpoint(endpoint);
            return ok();
          }
          case '/api/transport/probe': {
            const { customUrl } = z.object({ customUrl: z.string().trim().min(1).max(256) }).parse(body);
            const result = await hooks.probeCustomRelay(customUrl);
            return ok(result);
          }
          case '/api/transport': {
            const draft = transportDraftSchema.parse(body);
            const result = await hooks.configureTransport(draft);
            if (result.confirm) {
              return Response.json({ ok: false, confirm: true, pairedCount: result.pairedCount }, { headers, status: 409 });
            }
            return ok(result);
          }
          case '/api/revoke':
            hooks.revokeMobileDevice(z.object({ mobileId: transportIdSchema }).parse(body).mobileId);
            return ok();
          case '/api/agents': {
            const input = idSchema.extend({ enabled: z.boolean() }).parse(body);
            hooks.toggleAgent(input.id, input.enabled);
            return ok();
          }
          case '/api/sim-action':
            return ok({ action: hooks.onLocalSimAiAction(simAction.parse(body)) });
          case '/api/hook-event': {
            const input = sessionHook.parse(body);
            hooks.onLocalSessionHook(input.sessionId, input.status, input.approval);
            return ok();
          }
          default: return error(404, '接口不存在');
        }
      } catch (err) {
        if (err instanceof z.ZodError || err instanceof SyntaxError) return error(400, '请检查输入格式和长度');
        return error(400, err instanceof Error ? err.message : '请求失败');
      }
    },
  });
  const actualPort = server.port ?? port;
  const file = tokenFile(configDir, actualPort);
  atomicWriteJson(file, { token });
  return {
    port: actualPort,
    stop: async () => {
      try {
        if (readDashboardToken(configDir, actualPort) === token) unlinkSync(file);
      } catch { /* The file may already have been removed. */ }
      await Promise.all([server.stop(true), scripts.shutdown()]);
    },
  };
}
