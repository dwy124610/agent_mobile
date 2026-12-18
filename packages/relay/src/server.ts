import { existsSync } from 'node:fs';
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

interface SocketState {
  hostId: string;
  role: 'host' | 'mobile';
  nonce: string;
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
  authorizationsReady: boolean;
  authorizedDevices: Map<string, string>; // mobileId -> authHash
  onlineMobiles: Map<string, RelaySocket>;
  pendingClaims: Map<string, PendingClaim>;
  activeOtp?: { hash: string; expiresAtMs: number };
}

const DROPPABLE_BACKPRESSURE_THRESHOLD = 131_072; // 128 KiB: 弱网积压超过此阈值时丢弃模拟器中间视频帧，优先保终端流畅

const jsonResponse = (body: object, status = 200) =>
  Response.json(body, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    },
  });

const errorResponse = (status: number, error: string) => jsonResponse({ ok: false, error }, status);

function sendPacket(socket: RelaySocket, packet: RelayToPeerControl | EncryptedEnvelope): void {
  if (socket.readyState !== 1) return;
  socket.send(JSON.stringify(packet));
}

export interface StartRelayOptions {
  hostname?: string;
  port?: number;
  siteDir?: string;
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
}: StartRelayOptions = {}) {
  const rooms = new Map<string, RelayRoom>();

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
      const room: RelayRoom = rooms.get(hostId) ?? {
        authorizationsReady: false,
        authorizedDevices: new Map(),
        onlineMobiles: new Map(),
        pendingClaims: new Map(),
      };
      const prevHost = room.host;
      room.host = socket;
      room.authorizationsReady = false;
      room.activeOtp = undefined;
      for (const pending of room.pendingClaims.values()) pending.finish();
      socket.data.room = room;
      rooms.set(hostId, room);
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
      return errorResponse(400, 'INVALID_JSON');
    }
    const parsed = pairClaimSchema.safeParse(body);
    if (!parsed.success) return errorResponse(400, 'INVALID_CLAIM_PAYLOAD');
    const { hostId, otp, mobileId, deviceName, mobilePubKey, proof } = parsed.data;

    const room = rooms.get(hostId);
    if (!room?.host || room.host.readyState !== 1) {
      return errorResponse(503, 'HOST_OFFLINE');
    }
    const activeOtp = room.activeOtp;
    if (
      !activeOtp ||
      activeOtp.expiresAtMs <= Date.now() ||
      !constantTimeEqual(activeOtp.hash, otpHashFromClaimToken(otp))
    ) {
      return errorResponse(409, 'INVALID_OTP');
    }
    if (room.authorizedDevices.size >= 64 && !room.authorizedDevices.has(mobileId)) {
      return errorResponse(409, 'TOO_MANY_DEVICES');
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

    if (!encryptedWelcome) return errorResponse(409, 'PAIR_REJECTED_OR_TIMEOUT');
    return jsonResponse({ ok: true, accepted: true, encryptedWelcome });
  }

  const server = Bun.serve<SocketState>({
    hostname,
    port,
    maxRequestBodySize: 16_384,
    fetch(request, srv) {
      if (request.method === 'OPTIONS') return jsonResponse({ ok: true });
      const pathname = new URL(request.url).pathname;
      if (pathname === '/health' && request.method === 'GET') {
        return jsonResponse({
          ok: true,
          service: 'agent-mobile-relay',
        });
      }
      if (pathname === '/pair/claim' && request.method === 'POST') {
        return handlePairClaim(request);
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
              },
            });
          }
        }
      }
      const wsMatch = /^\/ws\/(host|mobile)\/([A-Za-z0-9_-]+)$/.exec(pathname);
      if (wsMatch && request.method === 'GET' && transportIdSchema.safeParse(wsMatch[2]).success) {
        const upgraded = srv.upgrade(request, {
          data: {
            role: wsMatch[1] === 'host' ? 'host' : 'mobile',
            hostId: wsMatch[2]!,
            nonce: randomId(),
          },
        });
        if (upgraded) return undefined;
        return errorResponse(426, 'WEBSOCKET_UPGRADE_REQUIRED');
      }
      return errorResponse(404, 'NOT_FOUND');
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
            const nextDevices = new Map(ctrl.devices.map((d) => [d.mobileId, d.authHash]));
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
