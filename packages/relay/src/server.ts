import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ServerWebSocket } from 'bun';
import {
  MAX_ENVELOPE_BYTES,
  constantTimeEqual,
  envelopeSchema,
  hostAuthSchema,
  hostRelayControlSchema,
  mobileAuthSchema,
  otpHashFromClaimToken,
  pairClaimSchema,
  randomId,
  relayAccessHashFromToken,
  transportIdSchema,
  verifyRelayChallenge,
} from '@agent-mobile/protocol';
import type { EncryptedEnvelope, RelayToPeerControl } from '@agent-mobile/protocol';
import { readRelayPlan, relayDeviceLimit } from './entitlements';
import type { RelayPlan } from './entitlements';
import type { ApplePurchaseRequest, ApplePurchaseVerifier } from './applePurchase';

interface SocketState {
  hostId: string;
  role: 'host' | 'mobile';
  nonce: string;
  clientKey: string;
  authTimer?: ReturnType<typeof setTimeout>;
  room?: RelayRoom;
  mobileId?: string;
}

type RelaySocket = ServerWebSocket<SocketState>;

interface PendingClaim {
  mobileId: string;
  finish: (welcome?: EncryptedEnvelope) => void;
}

interface RelayRoom {
  host?: RelaySocket;
  deviceLimit: number;
  authorizationsReady: boolean;
  authorizedDevices: Map<string, string>; // mobileId -> authHash
  onlineMobiles: Map<string, RelaySocket>;
  pendingClaims: Map<string, PendingClaim>;
  activeOtp?: { hash: string; expiresAtMs: number };
}

const DROPPABLE_BACKPRESSURE_THRESHOLD = 131_072; // 128 KiB: 弱网积压超过此阈值时丢弃模拟器中间视频帧，优先保终端流畅

function sendPacket(socket: RelaySocket, packet: RelayToPeerControl | EncryptedEnvelope): void {
  if (socket.readyState !== 1) return;
  socket.send(JSON.stringify(packet));
}

export interface StartRelayOptions {
  hostname?: string;
  port?: number;
  siteDir?: string;
  /** Exact browser origins allowed to call HTTP endpoints. Native clients do not send Origin. */
  allowedOrigins?: string[];
  /** Enable only behind a trusted reverse proxy that overwrites client address headers. */
  trustProxy?: boolean;
  maxRooms?: number;
  maxSocketsPerClient?: number;
  pairClaimsPerMinute?: number;
  websocketHandshakesPerMinute?: number;
  maxPendingClaimsPerRoom?: number;
  entitlementsFile?: string;
  defaultPlan?: RelayPlan;
  freeDeviceLimit?: number;
  paidDeviceLimit?: number;
  tls?: { certFile: string; keyFile: string };
  applePurchaseVerifier?: ApplePurchaseVerifier;
  applePurchaseVerificationsPerMinute?: number;
}

const STATIC_SITE_FILES: Record<string, string> = {
  '/': 'index.html',
  '/style.css': 'style.css',
  '/site.js': 'site.js',
};

const RELEASE_FILE_RE = /^\/releases\/(agent-mobile-host-[0-9]+\.[0-9]+\.[0-9]+\.tgz(?:\.sha256)?)$/;

export function startAgentMobileRelay({
  hostname = '127.0.0.1',
  port = 8790,
  siteDir,
  allowedOrigins = [],
  trustProxy = false,
  maxRooms = 4_096,
  maxSocketsPerClient = 64,
  pairClaimsPerMinute = 12,
  websocketHandshakesPerMinute = 120,
  maxPendingClaimsPerRoom = 4,
  entitlementsFile,
  defaultPlan = 'free',
  freeDeviceLimit = 1,
  paidDeviceLimit = 3,
  tls,
  applePurchaseVerifier,
  applePurchaseVerificationsPerMinute = 10,
}: StartRelayOptions = {}) {
  const rooms = new Map<string, RelayRoom>();
  const socketsByClient = new Map<string, number>();

  class FixedWindowLimiter {
    private readonly buckets = new Map<string, { startedAt: number; count: number }>();

    allow(key: string, limit: number, now = Date.now()): boolean {
      const current = this.buckets.get(key);
      if (!current || now - current.startedAt >= 60_000) {
        this.buckets.set(key, { startedAt: now, count: 1 });
        this.prune(now);
        return true;
      }
      if (current.count >= limit) return false;
      current.count += 1;
      return true;
    }

    private prune(now: number): void {
      if (this.buckets.size < 4_096) return;
      for (const [key, bucket] of this.buckets) {
        if (now - bucket.startedAt >= 60_000) this.buckets.delete(key);
      }
      while (this.buckets.size > 8_192) this.buckets.delete(this.buckets.keys().next().value!);
    }
  }

  const pairLimiter = new FixedWindowLimiter();
  const websocketLimiter = new FixedWindowLimiter();
  const applePurchaseLimiter = new FixedWindowLimiter();

  const getClientKey = (request: Request): string => {
    if (trustProxy) {
      const real = request.headers.get('x-real-ip')?.trim();
      const forwarded = request.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim();
      const cf = request.headers.get('cf-connecting-ip')?.trim();
      if (real || forwarded || cf) return real || forwarded || cf!;
    }
    // Bun does not expose the peer address on Request. Never trust spoofable headers by default.
    return 'direct';
  };

  const normalizeOrigin = (origin: string): string | undefined => {
    try {
      const parsed = new URL(origin);
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password ||
          (parsed.pathname !== '/' && parsed.pathname !== '')) return undefined;
      return `${parsed.protocol}//${parsed.host}`;
    } catch {
      return undefined;
    }
  };

  const originAllowed = (request: Request): boolean => {
    const origin = request.headers.get('origin');
    if (!origin) return true;
    const normalized = normalizeOrigin(origin);
    if (!normalized) return false;
    const configured = new Set(allowedOrigins.map(normalizeOrigin).filter((value): value is string => Boolean(value)));
    if (configured.has(normalized)) return true;
    // Same-host browser requests remain usable behind a TLS-terminating proxy.
    return normalized.endsWith(`://${request.headers.get('host') ?? ''}`);
  };

  const responseHeaders = (request: Request, extra: Record<string, string> = {}): Record<string, string> => {
    const headers: Record<string, string> = {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'same-origin',
      Vary: 'Origin',
      ...extra,
    };
    const origin = request.headers.get('origin');
    if (origin && originAllowed(request)) headers['Access-Control-Allow-Origin'] = origin;
    return headers;
  };

  const jsonResponse = (request: Request, body: object, status = 200, extra: Record<string, string> = {}) =>
    Response.json(body, {
      status,
      headers: responseHeaders(request, {
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        ...extra,
      }),
    });

  const errorResponse = (request: Request, status: number, error: string, extra: Record<string, string> = {}) =>
    jsonResponse(request, { ok: false, error }, status, extra);

  const deviceLimitFor = (hostId: string): number => relayDeviceLimit(
    readRelayPlan(entitlementsFile, hostId, defaultPlan),
    freeDeviceLimit,
    paidDeviceLimit,
  );

  const trimRoomToDeviceLimit = (room: RelayRoom, limit: number): void => {
    room.deviceLimit = limit;
    for (const mobileId of [...room.authorizedDevices.keys()].slice(limit)) revokeMobile(room, mobileId);
  };

  function forwardEncryptedFrame(target: RelaySocket, envelope: EncryptedEnvelope): void {
    if (target.readyState !== 1) return;
    if (envelope.qos === 'droppable' && target.getBufferedAmount() > DROPPABLE_BACKPRESSURE_THRESHOLD) {
      // 零阻塞策略：当移动蜂窝网抖动出现发送缓冲积压时，自动丢弃旧的模拟器画面帧，确保 TUI 文字流与按键零延迟
      return;
    }
    target.send(JSON.stringify(envelope));
  }

  function revokeMobile(room: RelayRoom, mobileId: string): void {
    room.authorizedDevices.delete(mobileId);
    const sock = room.onlineMobiles.get(mobileId);
    if (!sock) return;
    room.onlineMobiles.delete(mobileId);
    sendPacket(sock, { type: 'device.revoked' });
    if (room.host) sendPacket(room.host, { type: 'mobile.presence', mobileId, online: false });
    sock.close(1000, 'device_unbound');
  }

  function authenticatePeer(socket: RelaySocket, rawMsg: unknown): void {
    const { hostId, role, nonce } = socket.data;
    if (role === 'host') {
      const parsed = hostAuthSchema.safeParse(rawMsg);
      if (
        !parsed.success ||
        !verifyRelayChallenge(parsed.data.publicKey, hostId, nonce, parsed.data.signature)
      ) {
        socket.close(1008, 'host_auth_failed');
        return;
      }
      let room = rooms.get(hostId);
      if (!room) {
        if (rooms.size >= maxRooms) {
          socket.close(1013, 'relay_at_capacity');
          return;
        }
        room = {
          deviceLimit: deviceLimitFor(hostId),
          authorizationsReady: false,
          authorizedDevices: new Map(),
          onlineMobiles: new Map(),
          pendingClaims: new Map(),
        };
        rooms.set(hostId, room);
      }
      trimRoomToDeviceLimit(room, deviceLimitFor(hostId));
      const prevHost = room.host;
      room.host = socket;
      room.authorizationsReady = false;
      room.activeOtp = undefined;
      for (const pending of room.pendingClaims.values()) pending.finish();
      socket.data.room = room;
      clearTimeout(socket.data.authTimer);
      prevHost?.close(1000, 'host_replaced');
      sendPacket(socket, { type: 'relay.authenticated' });
      for (const mobile of room.onlineMobiles.values()) sendPacket(mobile, { type: 'host.presence', online: false });
      return;
    }

    const parsed = mobileAuthSchema.safeParse(rawMsg);
    const room = rooms.get(hostId);
    if (!parsed.success) {
      socket.close(1008, 'mobile_auth_failed');
      return;
    }
    if (!room || !room.authorizationsReady) {
      socket.close(1013, 'host_not_ready');
      return;
    }
    const { mobileId, accessToken } = parsed.data;
    const expectedHash = room.authorizedDevices.get(mobileId);
    if (!expectedHash || !constantTimeEqual(expectedHash, relayAccessHashFromToken(accessToken))) {
      socket.close(1008, 'mobile_unauthorized');
      return;
    }
    const prevMob = room.onlineMobiles.get(mobileId);
    room.onlineMobiles.set(mobileId, socket);
    socket.data.room = room;
    socket.data.mobileId = mobileId;
    clearTimeout(socket.data.authTimer);
    prevMob?.close(1000, 'mobile_replaced');
    sendPacket(socket, { type: 'relay.authenticated' });
    sendPacket(socket, { type: 'host.presence', online: Boolean(room.host) });
    if (room.host) {
      sendPacket(room.host, { type: 'mobile.presence', mobileId, online: true });
    }
  }

  async function handlePairClaim(request: Request): Promise<Response> {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return errorResponse(request, 400, 'INVALID_JSON');
    }
    const parsed = pairClaimSchema.safeParse(body);
    if (!parsed.success) return errorResponse(request, 400, 'INVALID_CLAIM_PAYLOAD');
    const { hostId, otp, mobileId, deviceName, mobilePubKey, proof } = parsed.data;

    const room = rooms.get(hostId);
    if (!room?.host || room.host.readyState !== 1) {
      return errorResponse(request, 503, 'HOST_OFFLINE');
    }
    trimRoomToDeviceLimit(room, deviceLimitFor(hostId));
    const activeOtp = room.activeOtp;
    if (
      !activeOtp ||
      activeOtp.expiresAtMs <= Date.now() ||
      !constantTimeEqual(activeOtp.hash, otpHashFromClaimToken(otp))
    ) {
      return errorResponse(request, 409, 'INVALID_OTP');
    }
    if (room.authorizedDevices.size >= room.deviceLimit && !room.authorizedDevices.has(mobileId)) {
      return errorResponse(request, 409, 'TOO_MANY_DEVICES');
    }
    if (room.pendingClaims.size >= maxPendingClaimsPerRoom) {
      return errorResponse(request, 429, 'PAIR_QUEUE_FULL', { 'Retry-After': '8' });
    }
    // 一次性核销 OTP，杜绝二次重放
    room.activeOtp = undefined;
    const claimId = randomId();
    const hostSock = room.host;

    const encryptedWelcome = await new Promise<EncryptedEnvelope | undefined>((resolve) => {
      const finish = (welcome?: EncryptedEnvelope) => {
        clearTimeout(timer);
        room.pendingClaims.delete(claimId);
        resolve(welcome);
      };
      const timer = setTimeout(() => finish(undefined), 8_000);
      room.pendingClaims.set(claimId, { mobileId, finish });
      sendPacket(hostSock, {
        type: 'pair.request',
        claimId,
        otpHash: activeOtp.hash,
        mobileId,
        deviceName,
        mobilePubKey,
        proof,
      });
    });

    if (!encryptedWelcome) return errorResponse(request, 409, 'PAIR_REJECTED_OR_TIMEOUT');
    return jsonResponse(request, { ok: true, accepted: true, encryptedWelcome });
  }

  async function handleApplePurchase(request: Request): Promise<Response> {
    if (!applePurchaseVerifier) return errorResponse(request, 503, 'APPLE_VERIFICATION_NOT_CONFIGURED');
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return errorResponse(request, 400, 'INVALID_JSON');
    }
    if (!body || typeof body !== 'object') return errorResponse(request, 400, 'INVALID_APPLE_PURCHASE');
    const raw = body as Partial<ApplePurchaseRequest>;
    if (typeof raw.hostId !== 'string' || typeof raw.productId !== 'string' ||
        typeof raw.transactionId !== 'string' || (raw.purchaseToken !== undefined && typeof raw.purchaseToken !== 'string')) {
      return errorResponse(request, 400, 'INVALID_APPLE_PURCHASE');
    }
    try {
      const result = await applePurchaseVerifier({
        hostId: raw.hostId,
        productId: raw.productId,
        transactionId: raw.transactionId,
        purchaseToken: raw.purchaseToken,
      });
      return jsonResponse(request, { ok: true, ...result });
    } catch (error) {
      return errorResponse(request, 403, error instanceof Error ? error.message : 'APPLE_TRANSACTION_INVALID');
    }
  }

  async function handleAppleNotification(request: Request): Promise<Response> {
    if (!applePurchaseVerifier) return errorResponse(request, 503, 'APPLE_VERIFICATION_NOT_CONFIGURED');
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return errorResponse(request, 400, 'INVALID_JSON');
    }
    const signedPayload = body && typeof body === 'object' && typeof (body as { signedPayload?: unknown }).signedPayload === 'string'
      ? (body as { signedPayload: string }).signedPayload
      : undefined;
    if (!signedPayload) return errorResponse(request, 400, 'INVALID_APPLE_NOTIFICATION');
    try {
      const result = await applePurchaseVerifier.verifyNotification(signedPayload);
      return jsonResponse(request, { ok: true, ...result });
    } catch {
      return errorResponse(request, 403, 'APPLE_NOTIFICATION_INVALID');
    }
  }

  const server = Bun.serve<SocketState>({
    hostname,
    port,
    ...(tls ? {
      tls: {
        cert: readFileSync(tls.certFile),
        key: readFileSync(tls.keyFile),
      },
    } : {}),
    maxRequestBodySize: 16_384,
    fetch(request, srv) {
      if (!originAllowed(request)) return errorResponse(request, 403, 'ORIGIN_NOT_ALLOWED');
      if (request.method === 'OPTIONS') return jsonResponse(request, { ok: true });
      const pathname = new URL(request.url).pathname;
      if (pathname === '/health' && request.method === 'GET') {
        return jsonResponse(request, {
          ok: true,
          service: 'agent-mobile-relay',
        });
      }
      if (pathname === '/pair/claim' && request.method === 'POST') {
        const clientKey = getClientKey(request);
        if (!pairLimiter.allow(`${clientKey}:${new URL(request.url).hostname}`, pairClaimsPerMinute)) {
          return errorResponse(request, 429, 'RATE_LIMITED', { 'Retry-After': '60' });
        }
        return handlePairClaim(request);
      }
      if (pathname === '/v1/apple/verify' && request.method === 'POST') {
        const clientKey = getClientKey(request);
        if (!applePurchaseLimiter.allow(`${clientKey}:${new URL(request.url).hostname}`, applePurchaseVerificationsPerMinute)) {
          return errorResponse(request, 429, 'RATE_LIMITED', { 'Retry-After': '60' });
        }
        return handleApplePurchase(request);
      }
      if (pathname === '/v1/apple/notifications' && request.method === 'POST') {
        const clientKey = getClientKey(request);
        if (!applePurchaseLimiter.allow(`${clientKey}:notifications`, applePurchaseVerificationsPerMinute)) {
          return errorResponse(request, 429, 'RATE_LIMITED', { 'Retry-After': '60' });
        }
        return handleAppleNotification(request);
      }
      if (siteDir && request.method === 'GET') {
        const staticName = STATIC_SITE_FILES[pathname];
        if (staticName) {
          const full = join(siteDir, staticName);
          if (existsSync(full)) {
            const type = staticName.endsWith('.html')
              ? 'text/html; charset=utf-8'
              : staticName.endsWith('.css')
                ? 'text/css; charset=utf-8'
                : 'text/javascript; charset=utf-8';
            return new Response(Bun.file(full), {
              headers: {
                'Content-Type': type,
                'Cache-Control': 'no-store',
                'X-Content-Type-Options': 'nosniff',
                'Referrer-Policy': 'no-referrer',
                'Content-Security-Policy': "default-src 'none'; connect-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",
              },
            });
          }
        }
        const relMatch = RELEASE_FILE_RE.exec(pathname);
        if (relMatch) {
          const full = join(siteDir, 'releases', relMatch[1]!);
          if (existsSync(full)) {
            return new Response(Bun.file(full), {
              headers: {
                'Content-Type': relMatch[1]!.endsWith('.sha256') ? 'text/plain; charset=utf-8' : 'application/octet-stream',
                'Cache-Control': 'public, max-age=300',
                'X-Content-Type-Options': 'nosniff',
                'Content-Disposition': 'attachment',
              },
            });
          }
        }
      }
      const wsMatch = /^\/ws\/(host|mobile)\/([A-Za-z0-9_-]+)$/.exec(pathname);
      if (wsMatch && request.method === 'GET' && transportIdSchema.safeParse(wsMatch[2]).success) {
        const clientKey = getClientKey(request);
        if (!websocketLimiter.allow(clientKey, websocketHandshakesPerMinute)) {
          return errorResponse(request, 429, 'RATE_LIMITED', { 'Retry-After': '60' });
        }
        const socketCount = socketsByClient.get(clientKey) ?? 0;
        if (socketCount >= maxSocketsPerClient) {
          return errorResponse(request, 429, 'TOO_MANY_CONNECTIONS', { 'Retry-After': '60' });
        }
        const upgraded = srv.upgrade(request, {
          data: {
            role: wsMatch[1] === 'host' ? 'host' : 'mobile',
            hostId: wsMatch[2]!,
            nonce: randomId(),
            clientKey,
          },
        });
        if (upgraded) {
          socketsByClient.set(clientKey, socketCount + 1);
          return undefined;
        }
        return errorResponse(request, 426, 'WEBSOCKET_UPGRADE_REQUIRED');
      }
      return errorResponse(request, 404, 'NOT_FOUND');
    },
    websocket: {
      maxPayloadLength: MAX_ENVELOPE_BYTES + 4096,
      backpressureLimit: MAX_ENVELOPE_BYTES * 3,
      closeOnBackpressureLimit: true,
      idleTimeout: 120,
      sendPings: true,
      open(socket) {
        socket.data.authTimer = setTimeout(() => socket.close(1008, 'auth_timeout'), 8_000);
        if (socket.data.role === 'host') {
          sendPacket(socket, { type: 'relay.challenge', nonce: socket.data.nonce });
        }
      },
      message(socket, raw) {
        if (typeof raw !== 'string') {
          socket.close(1003, 'text_frames_only');
          return;
        }
        if (Buffer.byteLength(raw, 'utf8') > MAX_ENVELOPE_BYTES + 4_096) {
          socket.close(1009, 'message_too_large');
          return;
        }
        let msg: unknown;
        try {
          msg = JSON.parse(raw);
        } catch {
          socket.close(1003, 'invalid_json');
          return;
        }
        const { hostId, role, room, mobileId } = socket.data;
        if (!room) {
          authenticatePeer(socket, msg);
          return;
        }
        if (role === 'host' ? room.host !== socket : room.onlineMobiles.get(mobileId!) !== socket) {
          return;
        }

        if (typeof msg === 'object' && msg !== null && (msg as { type?: unknown }).type === 'relay.ping') {
          const ts = typeof (msg as { ts?: unknown }).ts === 'number' ? (msg as { ts: number }).ts : undefined;
          sendPacket(socket, ts !== undefined ? { type: 'relay.pong', ts } : { type: 'relay.pong' });
          return;
        }

        // 纯内存转发严格校验结构的端到端密文帧（中继不持有任何会话密钥）
        const envParsed = envelopeSchema.safeParse(msg);
        if (envParsed.success) {
          const env = envParsed.data;
          if (role === 'host' && room.authorizationsReady && env.senderId === hostId) {
            const targetMob = room.onlineMobiles.get(env.targetId);
            if (targetMob) forwardEncryptedFrame(targetMob, env);
          } else if (role === 'mobile' && room.authorizationsReady && env.senderId === mobileId && env.targetId === hostId && room.host) {
            forwardEncryptedFrame(room.host, env);
          }
          return;
        }

        if (role !== 'host') return;
        const ctrlParsed = hostRelayControlSchema.safeParse(msg);
        if (!ctrlParsed.success) return;
        const ctrl = ctrlParsed.data;
        switch (ctrl.type) {
          case 'mobile.authorizations': {
            trimRoomToDeviceLimit(room, deviceLimitFor(hostId));
            const nextDevices = new Map(ctrl.devices.slice(0, room.deviceLimit).map((d) => [d.mobileId, d.authHash]));
            for (const [id, oldHash] of room.authorizedDevices) {
              if (nextDevices.get(id) !== oldHash) revokeMobile(room, id);
            }
            room.authorizedDevices = nextDevices;
            const becameReady = !room.authorizationsReady;
            room.authorizationsReady = true;
            if (becameReady) for (const [mobileId, mobSock] of room.onlineMobiles) {
              if (!nextDevices.has(mobileId)) continue;
              sendPacket(mobSock, { type: 'host.presence', online: true });
              sendPacket(socket, { type: 'mobile.presence', mobileId, online: true });
            }
            break;
          }
          case 'mobile.revoke':
            revokeMobile(room, ctrl.mobileId);
            break;
          case 'pair.registerOtp': {
            const expiresAtMs = Date.now() + ctrl.ttlSec * 1000;
            room.activeOtp = { hash: ctrl.otpHash, expiresAtMs };
            sendPacket(socket, {
              type: 'pair.otpRegistered',
              requestId: ctrl.requestId,
              expiresAt: new Date(expiresAtMs).toISOString(),
            });
            break;
          }
          case 'pair.reject':
            room.pendingClaims.get(ctrl.claimId)?.finish(undefined);
            break;
          case 'pair.accept': {
            const pending = room.pendingClaims.get(ctrl.claimId);
            if (
              !pending ||
              pending.mobileId !== ctrl.mobileId ||
              ctrl.encryptedWelcome.senderId !== hostId ||
              ctrl.encryptedWelcome.targetId !== ctrl.mobileId
            ) {
              return;
            }
            if (!room.authorizedDevices.has(ctrl.mobileId) && room.authorizedDevices.size >= room.deviceLimit) {
              pending.finish(undefined);
              return;
            }
            if (room.authorizedDevices.has(ctrl.mobileId)) revokeMobile(room, ctrl.mobileId);
            room.authorizedDevices.set(ctrl.mobileId, ctrl.authHash);
            pending.finish(ctrl.encryptedWelcome);
            break;
          }
        }
      },
      close(socket) {
        const { hostId, role, room, mobileId } = socket.data;
        clearTimeout(socket.data.authTimer);
        const remainingSockets = (socketsByClient.get(socket.data.clientKey) ?? 1) - 1;
        if (remainingSockets > 0) socketsByClient.set(socket.data.clientKey, remainingSockets);
        else socketsByClient.delete(socket.data.clientKey);
        if (!room) return;
        if (role === 'host' && room.host === socket) {
          room.host = undefined;
          room.activeOtp = undefined;
          for (const pending of room.pendingClaims.values()) pending.finish(undefined);
          for (const mob of room.onlineMobiles.values()) {
            sendPacket(mob, { type: 'host.presence', online: false });
          }
        } else if (role === 'mobile' && mobileId && room.onlineMobiles.get(mobileId) === socket) {
          room.onlineMobiles.delete(mobileId);
          if (room.host) {
            sendPacket(room.host, { type: 'mobile.presence', mobileId, online: false });
          }
        }
        // The host resends authorizations on every connection. Discard inactive rooms,
        // including their token hashes, as soon as the final socket goes away.
        if (!room.host && room.onlineMobiles.size === 0 && rooms.get(hostId) === room) {
          rooms.delete(hostId);
        }
      },
    },
  });

  return {
    hostname: server.hostname ?? hostname,
    port: server.port ?? port,
    stop: async (closeActive = true) => {
      await server.stop(closeActive);
    },
  };
}
