import { AgentModelCatalog, noCatalog } from './modelRouting';
import { isBuiltinShellSnippet, pipelineTemplateSchema, sameShellSnippet } from '@agent-mobile/protocol';
import { mkdirSync, writeFileSync } from 'node:fs';
import { freemem, totalmem } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_RELAY_DOMAIN,
  constantTimeEqual,
  createPairProof,
  decryptEnvelope,
  deriveSessionKey,
  encryptEnvelope,
  envelopeSchema,
  normalizeRelayEndpoints,
  migrateRelayEndpoint,
  otpHashFromClaimToken,
  peerPayloadSchema,
  planModelArguments,
  randomId,
  randomSecret,
  relayAccessHashFromToken,
  relayClaimTokenFromSecret,
  relayToPeerControlSchema,
  rpcParamsSchemas,
  signRelayChallenge,
  buildPairingUri,
} from '@agent-mobile/protocol';
import type {
  EncryptedEnvelope,
  EnvelopeQos,
  HostRelayControl,
  HostSystemSnapshot,
  RpcEventFrame,
  RpcMethodName,
  RpcRequestFrame,
  RpcResponseFrame,
  TransportMode,
  WelcomePayload,
} from '@agent-mobile/protocol';
import { AccountAndQuotaManager } from './accounts';
import {
  buildDefaultAgentProfiles,
  buildDefaultPipelines,
  buildDefaultShellSnippets,
  refreshAgentInstallStatus,
  scanHistoricalSessionsAsync,
} from './agents';
import { OcOrchestrationEngine } from './handoffAndSkills';
import {
  atomicWriteJson,
  loadOrInitHostState,
  resolveHostDirectories,
} from './paths';
import type { HostDirectories, HostPersistedState } from './paths';
import { commandCatalog } from './commandCatalog';
import { editPolicy, DesktopObservation, desktopObservationAllowed, initializeDesktopObservationPolicy } from './desktopObservation';
import { PtySessionManager } from './ptyManager';
import { MobileSimulatorBridge } from './simulatorBridge';
import {
  DEFAULT_LAN_PORT,
  buildTransportConfig,
  deriveTransportConfigFromRelay,
  hostTransportConfigSchema,
  listLanIPv4Addresses,
  probeCustomRelay,
  resolveDirectOverrideRoute,
  resolveTransportRoute,
  startEmbeddedLanRelay,
} from './transport';
import type {
  EmbeddedLanRelayHandle,
  ResolvedTransportRoute,
  TransportDraft,
} from './transport';
import { startLocalWebDashboard } from './webDashboard';
import type { HostTransportStatus } from './webDashboard';

export interface HostDaemonOptions {
  customStateRootDir?: string;
  relayOverride?: string;
  dashboardPortOverride?: number;
  disableWebDashboard?: boolean;
  desktopObservation?: DesktopObservation;
}

export class AgentMobileHostDaemon {
  readonly dirs: HostDirectories;
  readonly state: HostPersistedState;
  readonly accountMgr: AccountAndQuotaManager;
  readonly ptyMgr: PtySessionManager;
  readonly ocEngine: OcOrchestrationEngine;
  readonly simBridge: MobileSimulatorBridge;
  private readonly desktopObservation: DesktopObservation;

  private ws?: WebSocket;
  private relayAuthed = false;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private relayPingTimer?: ReturnType<typeof setInterval>;
  private relayHandshakeTimer?: ReturnType<typeof setTimeout>;
  private relayPingToken?: number;
  private relayPongTimer?: ReturnType<typeof setTimeout>;
  private snapshotDebounceTimer?: ReturnType<typeof setTimeout>;
  private reconnectAttempts = 0;
  private stopped = false;
  private revision = 1;
  private readonly sessionKeys = new Map<string, Uint8Array>(); // mobileId -> 32B AES-GCM key
  // A relay can repeat a valid ciphertext. Bind RPCs to a fresh presence and
  // accept only increasing sequence numbers on that ordered WebSocket.
  private readonly channels = new Map<string, { channelId: string; seq: number }>();
  private readonly onlineMobileIds = new Set<string>();
  private activeQrOffer?: {
    qrSecret: string;
    otpHash: string;
    expiresAtMs: number;
  };
  private readonly pendingOtpRegistrations = new Map<
    string,
    { resolve: (expiresAt: string) => void; reject: (err: Error) => void }
  >();
  private readonly modelCatalog = new AgentModelCatalog();
  private webDashboard?: { port: number; stop: () => Promise<void> };
  private embeddedLanRelay?: EmbeddedLanRelayHandle;
  private activeRoute: ResolvedTransportRoute;
  private lastTransportIssue?: string;
  private customLatencyMs?: number;

  constructor(opts: HostDaemonOptions = {}) {
    this.dirs = resolveHostDirectories(opts.customStateRootDir);
    initializeDesktopObservationPolicy(this.dirs.configDir);
    this.desktopObservation = opts.desktopObservation ?? new DesktopObservation(() => desktopObservationAllowed(this.dirs.configDir));
    this.state = loadOrInitHostState(
      this.dirs,
      buildDefaultAgentProfiles,
      buildDefaultShellSnippets,
      buildDefaultPipelines,
    );
    this.state.relayEndpoint = migrateRelayEndpoint(opts.relayOverride || this.state.relayEndpoint);
    if (opts.dashboardPortOverride !== undefined) {
      this.state.dashboardPort = opts.dashboardPortOverride;
    }
    normalizeRelayEndpoints(this.state.relayEndpoint);
    if (opts.relayOverride) {
      this.activeRoute = resolveDirectOverrideRoute(opts.relayOverride);
      if (!this.state.transport) {
        this.state.transport = deriveTransportConfigFromRelay(this.state.relayEndpoint);
      }
    } else {
      const parsedTransport = this.state.transport
        ? hostTransportConfigSchema.safeParse(this.state.transport)
        : null;
      this.state.transport = parsedTransport?.success
        ? parsedTransport.data
        : deriveTransportConfigFromRelay(this.state.relayEndpoint);
      try {
        this.activeRoute = resolveTransportRoute(this.state.transport);
      } catch {
        this.state.transport = deriveTransportConfigFromRelay(DEFAULT_RELAY_DOMAIN);
        this.state.relayEndpoint = DEFAULT_RELAY_DOMAIN;
        this.activeRoute = resolveTransportRoute(this.state.transport);
      }
      this.state.relayEndpoint = this.activeRoute.pairRelay;
    }
    this.state.agents = refreshAgentInstallStatus(this.state.agents);
    this.persistState();

    // 预派生已配对移动设备的对称会话密钥
    for (const dev of this.state.pairedDevices) {
      this.sessionKeys.set(
        dev.mobileId,
        deriveSessionKey(this.state.kemKeys.privateKey, dev.mobilePubKey, this.state.hostId, dev.mobileId),
      );
    }

    this.accountMgr = new AccountAndQuotaManager(this.dirs, this.state, () => this.persistState());

    this.ptyMgr = new PtySessionManager(
      this.state.hostId,
      this.state.dashboardPort,
      this.accountMgr,
      {
        onPtyChunk: (mobileIds, chunk) => {
          this.sendEventToMobiles(mobileIds, { kind: 'rpc.evt', event: 'pty.data', data: chunk }, 'high');
        },
        onStatusChanged: (summary) => {
          this.broadcastEvent(
            {
              kind: 'rpc.evt',
              event: 'session.statusChanged',
              data: {
                sessionId: summary.sessionId,
                status: summary.status,
                pendingApproval: summary.pendingApproval,
                lastLinePreview: summary.lastLinePreview,
                memoryRssMb: summary.memoryRssMb,
                exitCode: summary.exitCode,
              },
            },
            'high',
          );
        },
        onAgentFailure: () => {
          const eventId = randomId();
          for (const mobileId of this.onlineMobileIds) {
            const channelId = this.channels.get(mobileId)?.channelId;
            if (channelId) this.sendEncryptedToMobile(mobileId, {
              kind: 'rpc.evt', event: 'session.agentFailure', data: { channelId, eventId },
            });
          }
        },
        onSessionListChanged: () => {
          this.scheduleBroadcastSnapshot();
        },
      },
    );

    this.ocEngine = new OcOrchestrationEngine(
      this.ptyMgr,
      () => this.state.agents,
      () => this.state.pipelines,
      (pipeState) => {
        this.broadcastEvent({ kind: 'rpc.evt', event: 'pipeline.updated', data: pipeState }, 'high');
      },
    );

    this.simBridge = new MobileSimulatorBridge(
      this.dirs.capturesDir,
      this.state.dashboardPort,
      (mobileIds, frame) => {
        // 模拟器画面流走 droppable 通道，弱网不挤占终端文字流
        this.sendEventToMobiles(mobileIds, { kind: 'rpc.evt', event: 'sim.frame', data: frame }, 'droppable');
      },
      (action) => {
        this.broadcastEvent({ kind: 'rpc.evt', event: 'sim.aiAction', data: action }, 'high');
      },
    );

    if (!opts.disableWebDashboard) {
      this.webDashboard = startLocalWebDashboard(this.state.dashboardPort, this.dirs.configDir, {
        isOnline: (id) => this.onlineMobileIds.has(id),
        activeOffer: () => this.activeQrOffer && this.activeQrOffer.expiresAtMs > Date.now()
          ? this.activeQrOffer.otpHash : null,
        toggleAgent: (id, enabled) => {
          const agent = this.state.agents.find((entry) => entry.id === id);
          if (!agent) throw new Error('Agent 不存在');
          agent.enabledInTabBar = enabled;
          this.persistState();
          this.broadcastSnapshot();
        },
        getState: () => this.state,
        getTransportStatus: () => this.getTransportStatus(),
        isRelayConnected: () => this.relayAuthed,
        createPairingOffer: () => this.createPairingOffer(),
        updateRelayEndpoint: (next) => this.updateRelayEndpoint(next),
        configureTransport: (draft) => this.configureTransport(draft),
        probeCustomRelay: (url) => probeCustomRelay(url),
        revokeMobileDevice: (mobId) => this.revokeMobileDevice(mobId),
        onLocalSimAiAction: (act) => this.simBridge.recordAndBroadcastAiAction(act),
        onLocalSessionHook: (sid, st, appr) => this.ptyMgr.applyHookEvent(sid, st, appr),
      });
      this.state.dashboardPort = this.webDashboard.port;
    }
  }

  get dashboardPort(): number {
    return this.webDashboard?.port ?? this.state.dashboardPort;
  }

  get isRelayAuthenticated(): boolean {
    return this.relayAuthed;
  }

  private persistState(): void {
    atomicWriteJson(this.dirs.stateFile, this.state, 0o600);
  }

  start(): void {
    this.stopped = false;
    if (this.activeRoute.embeddedLanPort !== undefined && !this.embeddedLanRelay) {
      try {
        this.embeddedLanRelay = startEmbeddedLanRelay(this.activeRoute.embeddedLanPort);
        this.lastTransportIssue = undefined;
      } catch (err) {
        this.lastTransportIssue = err instanceof Error ? err.message : '无法启动局域网中继';
        return;
      }
    }
    this.connectRelay();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.resetRelayState();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.simBridge.stopAll();
    await this.ptyMgr.shutdownAll();
    const prevWs = this.ws;
    this.ws = undefined;
    try {
      prevWs?.close(1000, 'daemon_shutdown');
    } catch {
      // ignore
    }
    if (this.embeddedLanRelay) {
      const lan = this.embeddedLanRelay;
      this.embeddedLanRelay = undefined;
      await lan.stop(true);
    }
    if (this.webDashboard) {
      await this.webDashboard.stop();
    }
  }

  getTransportStatus(): HostTransportStatus {
    const cfg = this.state.transport ?? deriveTransportConfigFromRelay(this.state.relayEndpoint);
    const lanHosts = listLanIPv4Addresses();
    const lanIpStale =
      this.activeRoute.mode === 'lan' &&
      this.activeRoute.embeddedLanPort !== undefined &&
      (!cfg.lanHost || !lanHosts.includes(cfg.lanHost));
    return {
      mode: this.activeRoute.mode,
      pairRelay: this.activeRoute.pairRelay,
      displayHost: this.activeRoute.displayHost,
      defaultRelay: DEFAULT_RELAY_DOMAIN,
      customUrl: cfg.customUrl ?? (this.activeRoute.mode === 'custom' ? this.activeRoute.pairRelay : undefined),
      customLatencyMs: this.activeRoute.mode === 'custom' ? this.customLatencyMs : undefined,
      lanHost: cfg.lanHost ?? lanHosts[0],
      lanPort: cfg.lanPort || DEFAULT_LAN_PORT,
      lanHosts,
      lanRunning: Boolean(this.embeddedLanRelay),
      issue: lanIpStale
        ? '当前局域网 IP 已变化，请重新选择电脑的局域网 IP 并保存'
        : this.lastTransportIssue,
    };
  }

  async configureTransport(draft: TransportDraft): Promise<
    | { confirm: true; pairedCount: number }
    | { confirm: false; switched: boolean; reconnected: boolean; latencyMs?: number; transport: HostTransportStatus }
  > {
    const currentCfg = this.state.transport ?? deriveTransportConfigFromRelay(this.state.relayEndpoint);
    const nextCfg = buildTransportConfig(currentCfg, draft);
    const nextRoute = resolveTransportRoute(nextCfg);
    const prevPair = normalizeRelayEndpoints(this.activeRoute.pairRelay).wsBase;
    const nextPair = normalizeRelayEndpoints(nextRoute.pairRelay).wsBase;
    const switched = this.activeRoute.mode !== nextRoute.mode || prevPair !== nextPair;

    if (switched && this.state.pairedDevices.length > 0 && !draft.confirmed) {
      return { confirm: true, pairedCount: this.state.pairedDevices.length };
    }

    let latencyMs: number | undefined;
    if (nextCfg.mode === 'custom') {
      const probe = await probeCustomRelay(nextCfg.customUrl!);
      latencyMs = probe.latencyMs;
    }

    let nextLanRelay: EmbeddedLanRelayHandle | undefined = this.embeddedLanRelay;
    let startedNewLanRelay = false;
    if (nextRoute.embeddedLanPort !== undefined) {
      if (!this.embeddedLanRelay || this.embeddedLanRelay.port !== nextRoute.embeddedLanPort) {
        nextLanRelay = startEmbeddedLanRelay(nextRoute.embeddedLanPort);
        startedNewLanRelay = true;
      }
    } else {
      nextLanRelay = undefined;
    }

    if (!switched) {
      this.state.transport = nextCfg;
      this.state.relayEndpoint = nextRoute.pairRelay;
      this.customLatencyMs = latencyMs;
      this.lastTransportIssue = undefined;
      this.persistState();
      if (!this.relayAuthed && !this.stopped) {
        this.connectRelay();
      }
      return { confirm: false, switched: false, reconnected: false, latencyMs, transport: this.getTransportStatus() };
    }

    if (this.onlineMobileIds.size > 0) {
      this.broadcastEvent({ kind: 'rpc.evt', event: 'transport.rebindRequired', data: { mode: nextRoute.mode } }, 'high');
      await Bun.sleep(40);
    }

    const oldLanRelay = this.embeddedLanRelay;
    const prevWs = this.ws;
    this.ws = undefined;
    this.resetRelayState();
    this.state.pairedDevices = [];
    this.sessionKeys.clear();
    try {
      prevWs?.close(1000, 'switch_transport');
    } catch {
      // ignore
    }
    if (oldLanRelay && (startedNewLanRelay || !nextLanRelay)) {
      await oldLanRelay.stop(true);
    }

    this.embeddedLanRelay = nextLanRelay;
    this.activeRoute = nextRoute;
    this.state.transport = nextCfg;
    this.state.relayEndpoint = nextRoute.pairRelay;
    this.customLatencyMs = latencyMs;
    this.lastTransportIssue = undefined;
    this.persistState();

    if (!this.stopped) {
      this.connectRelay();
      for (let i = 0; i < 30 && !this.relayAuthed; i++) {
        await Bun.sleep(50);
      }
    }

    return { confirm: false, switched: true, reconnected: true, latencyMs, transport: this.getTransportStatus() };
  }

  async updateRelayEndpoint(nextEndpoint: string): Promise<void> {
    const migrated = migrateRelayEndpoint(nextEndpoint);
    normalizeRelayEndpoints(migrated);
    const derived = deriveTransportConfigFromRelay(migrated);
    const prevWs = this.ws;
    this.ws = undefined;
    this.resetRelayState();
    try {
      prevWs?.close(1000, 'switch_relay');
    } catch {
      // ignore
    }
    if (this.embeddedLanRelay) {
      const oldLan = this.embeddedLanRelay;
      this.embeddedLanRelay = undefined;
      await oldLan.stop(true);
    }
    this.state.relayEndpoint = migrated;
    this.state.transport = derived;
    this.activeRoute = resolveDirectOverrideRoute(migrated);
    this.lastTransportIssue = undefined;
    this.persistState();
    if (!this.stopped) this.connectRelay();
  }

  private clearRelayKeepalive() {
    clearTimeout(this.relayHandshakeTimer);
    this.relayHandshakeTimer = undefined;
    this.relayPingToken = undefined;
    if (this.relayPingTimer) {
      clearInterval(this.relayPingTimer);
      this.relayPingTimer = undefined;
    }
    if (this.relayPongTimer) {
      clearTimeout(this.relayPongTimer);
      this.relayPongTimer = undefined;
    }
  }

  private startRelayKeepalive(ws: WebSocket) {
    this.clearRelayKeepalive();
    this.relayPingTimer = setInterval(() => {
      if (this.ws !== ws || ws.readyState !== WebSocket.OPEN) {
        this.clearRelayKeepalive();
        return;
      }
      if (this.relayPingToken !== undefined) return;
      const ts = Date.now();
      this.relayPingToken = ts;
      this.sendControlRaw({ type: 'relay.ping', ts });
      this.relayPongTimer = setTimeout(() => this.dropRelay(ws), 10_000);
    }, 20_000);
  }

  private resetRelayState() {
    this.desktopObservation.clearMobiles();
    this.relayAuthed = false;
    this.clearRelayKeepalive();
    if (this.snapshotDebounceTimer) {
      clearTimeout(this.snapshotDebounceTimer);
      this.snapshotDebounceTimer = undefined;
    }
    this.activeQrOffer = undefined;
    for (const pending of this.pendingOtpRegistrations.values()) pending.reject(new Error('中继连接已断开'));
    this.pendingOtpRegistrations.clear();
    for (const id of this.onlineMobileIds) {
      this.ptyMgr.detachMobile(id);
      this.simBridge.unsubscribeMobile(id);
    }
    this.channels.clear();
    this.onlineMobileIds.clear();
  }

  private dropRelay(ws: WebSocket): void {
    if (this.ws !== ws) return;
    this.ws = undefined;
    try { ws.close(4000, 'retry_transport'); } catch { /* already gone */ }
    this.resetRelayState();
    if (this.stopped) return;
    const delay = Math.min(4000, 500 * Math.pow(2, this.reconnectAttempts)) + Math.floor(Math.random() * 260);
    this.reconnectAttempts = Math.min(this.reconnectAttempts + 1, 4);
    this.reconnectTimer = setTimeout(() => this.connectRelay(), delay);
  }

  private connectRelay(): void {
    if (this.stopped) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.resetRelayState();

    const ep = normalizeRelayEndpoints(this.activeRoute.connectRelay);
    const wsUrl = `${ep.wsBase}/ws/host/${this.state.hostId}`;
    const ws = new WebSocket(wsUrl);
    this.ws = ws;
    this.relayHandshakeTimer = setTimeout(() => this.dropRelay(ws), 10_000);

    ws.onmessage = (ev) => {
      if (this.ws !== ws || this.stopped || typeof ev.data !== 'string') return;
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(ev.data);
      } catch {
        return;
      }

      const envCheck = envelopeSchema.safeParse(parsedJson);
      if (envCheck.success) {
        this.handleIncomingEncryptedEnvelope(envCheck.data);
        return;
      }

      const ctrlCheck = relayToPeerControlSchema.safeParse(parsedJson);
      if (!ctrlCheck.success) return;
      const ctrl = ctrlCheck.data;

      switch (ctrl.type) {
        case 'relay.challenge': {
          const signature = signRelayChallenge(
            this.state.signingKeys.privateKey,
            this.state.hostId,
            ctrl.nonce,
          );
          this.sendControlRaw({
            type: 'host.auth',
            publicKey: this.state.signingKeys.publicKey,
            signature,
          });
          break;
        }
        case 'relay.authenticated': {
          this.relayAuthed = true;
          this.reconnectAttempts = 0;
          this.lastTransportIssue = undefined;
          this.syncAuthorizedDevicesToRelay();
          this.startRelayKeepalive(ws);
          break;
        }
        case 'relay.pong': {
          if (ctrl.ts === this.relayPingToken) {
            clearTimeout(this.relayPongTimer);
            this.relayPongTimer = undefined;
            this.relayPingToken = undefined;
          }
          break;
        }
        case 'pair.otpRegistered': {
          const waiter = this.pendingOtpRegistrations.get(ctrl.requestId);
          if (waiter) {
            this.pendingOtpRegistrations.delete(ctrl.requestId);
            waiter.resolve(ctrl.expiresAt);
          }
          break;
        }
        case 'pair.request': {
          this.handlePairRequest(ctrl);
          break;
        }
        case 'mobile.presence': {
          this.desktopObservation.clearMobile(ctrl.mobileId);
          if (ctrl.online) {
            if (!this.sessionKeys.has(ctrl.mobileId)) return;
            const channelId = randomId();
            this.channels.set(ctrl.mobileId, { channelId, seq: 0 });
            this.sendEncryptedToMobile(ctrl.mobileId, { kind: 'rpc.evt', event: 'host.ready', data: { channelId } });
            this.onlineMobileIds.add(ctrl.mobileId);
            const rec = this.state.pairedDevices.find((d) => d.mobileId === ctrl.mobileId);
            if (rec) rec.lastSeenAt = new Date().toISOString();
            this.sendSnapshotToMobile(ctrl.mobileId);
          } else {
            this.channels.delete(ctrl.mobileId);
            this.onlineMobileIds.delete(ctrl.mobileId);
            this.ptyMgr.detachMobile(ctrl.mobileId);
            this.simBridge.unsubscribeMobile(ctrl.mobileId);
          }
          break;
        }
      }
    };

    ws.onclose = () => this.dropRelay(ws);

    ws.onerror = () => {
      // onclose handles reconnect
    };
  }

  private sendControlRaw(packet: HostRelayControl | { type: 'host.auth'; publicKey: string; signature: string }): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(packet));
    }
  }

  private syncAuthorizedDevicesToRelay(): void {
    this.sendControlRaw({
      type: 'mobile.authorizations',
      devices: this.state.pairedDevices.map((d) => ({
        mobileId: d.mobileId,
        authHash: d.accessTokenHash,
      })),
    });
  }

  async createPairingOffer(ttlSec = 300): Promise<{ uri: string; expiresAt: string; relayHost: string }> {
    if (!this.relayAuthed) {
      throw new Error(`尚未连接到中继服务器 (${this.activeRoute.displayHost})，请检查连接设置`);
    }
    if (
      this.activeRoute.mode === 'lan' &&
      this.activeRoute.embeddedLanPort !== undefined &&
      this.state.transport?.lanHost &&
      !listLanIPv4Addresses().includes(this.state.transport.lanHost)
    ) {
      throw new Error('当前局域网 IP 已变化，请在连接方式中重新选择电脑的局域网 IP 并保存');
    }
    if (this.pendingOtpRegistrations.size) throw new Error('配对码生成中，请稍候');
    const qrSecret = randomSecret();
    const claimToken = relayClaimTokenFromSecret(qrSecret);
    const hash = otpHashFromClaimToken(claimToken);
    const requestId = `otp_${randomId().slice(0, 10)}`;

    this.activeQrOffer = {
      qrSecret,
      otpHash: hash,
      expiresAtMs: Date.now() + ttlSec * 1000,
    };

    const expiresAt = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingOtpRegistrations.delete(requestId);
        reject(new Error('向中继注册一次性配对码超时'));
      }, 5000);
      this.pendingOtpRegistrations.set(requestId, {
        resolve: (exp) => {
          clearTimeout(timer);
          resolve(exp);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      this.sendControlRaw({
        type: 'pair.registerOtp',
        requestId,
        otpHash: hash,
        ttlSec,
      });
    });

    const ep = normalizeRelayEndpoints(this.activeRoute.pairRelay);
    const uri = buildPairingUri({
      v: 1,
      relay: this.activeRoute.pairRelay,
      hostId: this.state.hostId,
      secret: qrSecret,
      pub: this.state.kemKeys.publicKey,
      name: this.state.hostName,
    });
    return { uri, expiresAt, relayHost: ep.displayHost };
  }

  private handlePairRequest(req: {
    claimId: string;
    otpHash: string;
    mobileId: string;
    deviceName: string;
    mobilePubKey: string;
    proof: string;
  }): void {
    const offer = this.activeQrOffer;
    if (
      !offer ||
      offer.expiresAtMs <= Date.now() ||
      !constantTimeEqual(offer.otpHash, req.otpHash)
    ) {
      this.sendControlRaw({ type: 'pair.reject', claimId: req.claimId, reason: 'OTP_EXPIRED' });
      return;
    }

    const expectedProof = createPairProof(offer.qrSecret, this.state.hostId, {
      mobileId: req.mobileId,
      mobilePubKey: req.mobilePubKey,
      deviceName: req.deviceName,
    });
    if (!constantTimeEqual(expectedProof, req.proof)) {
      this.sendControlRaw({ type: 'pair.reject', claimId: req.claimId, reason: 'INVALID_PROOF' });
      return;
    }

    // 核销一次性二维码密钥
    this.activeQrOffer = undefined;

    const relayAccessToken = randomSecret();
    const accessTokenHash = relayAccessHashFromToken(relayAccessToken);
    let sessionKey: Uint8Array;
    try {
      sessionKey = deriveSessionKey(this.state.kemKeys.privateKey, req.mobilePubKey, this.state.hostId, req.mobileId);
    } catch {
      this.sendControlRaw({ type: 'pair.reject', claimId: req.claimId, reason: 'INVALID_KEY' });
      return;
    }
    this.sessionKeys.set(req.mobileId, sessionKey);

    const nowIso = new Date().toISOString();
    this.state.pairedDevices = this.state.pairedDevices.filter((d) => d.mobileId !== req.mobileId);
    this.state.pairedDevices.push({
      mobileId: req.mobileId,
      deviceName: req.deviceName,
      mobilePubKey: req.mobilePubKey,
      accessTokenHash,
      pairedAt: nowIso,
      lastSeenAt: nowIso,
    });
    this.persistState();

    const welcome: WelcomePayload = {
      hostId: this.state.hostId,
      hostName: this.state.hostName,
      platform:
        process.platform === 'darwin' || process.platform === 'linux' || process.platform === 'win32'
          ? process.platform
          : 'darwin',
      relayAccessToken,
      pairedAt: nowIso,
    };
    const encryptedWelcome = encryptEnvelope(
      sessionKey,
      this.state.hostId,
      req.mobileId,
      welcome,
      'high',
    );

    this.sendControlRaw({
      type: 'pair.accept',
      claimId: req.claimId,
      mobileId: req.mobileId,
      authHash: accessTokenHash,
      encryptedWelcome,
    });
  }

  revokeMobileDevice(mobileId: string): void {
    this.desktopObservation.clearMobile(mobileId);
    this.state.pairedDevices = this.state.pairedDevices.filter((d) => d.mobileId !== mobileId);
    this.channels.delete(mobileId);
    this.sessionKeys.delete(mobileId);
    this.onlineMobileIds.delete(mobileId);
    this.ptyMgr.detachMobile(mobileId);
    this.simBridge.unsubscribeMobile(mobileId);
    this.persistState();
    this.sendControlRaw({ type: 'mobile.revoke', mobileId });
  }

  buildSnapshot(): HostSystemSnapshot {
    this.revision += 1;
    const sessions = this.ptyMgr.listSummaries();
    // 同步统计每个账号当前被多少活跃会话绑定
    const countMap = new Map<string, number>();
    for (const s of sessions) {
      if (s.status !== 'exited' && s.pinnedAccountSlotId) {
        countMap.set(s.pinnedAccountSlotId, (countMap.get(s.pinnedAccountSlotId) ?? 0) + 1);
      }
    }
    for (const acc of this.state.accounts) {
      acc.pinnedSessionCount = countMap.get(acc.slotId) ?? 0;
    }

    return {
      schemaVersion: 1,
      revision: this.revision,
      capturedAt: new Date().toISOString(),
      hostInfo: {
        hostId: this.state.hostId,
        hostname: this.state.hostName,
        platform:
          process.platform === 'darwin' || process.platform === 'linux' || process.platform === 'win32'
            ? process.platform
            : 'darwin',
        arch: process.arch,
        relayDomain: normalizeRelayEndpoints(this.activeRoute.pairRelay).displayHost,
        tmuxAvailable: this.ptyMgr.isTmuxAvailable,
        iosSimctlAvailable: this.simBridge.isIosSimctlAvailable,
        androidAdbAvailable: this.simBridge.isAndroidAdbAvailable,
        totalMemMb: Math.round(totalmem() / (1024 * 1024)),
        freeMemMb: Math.round(freemem() / (1024 * 1024)),
      },
      agents: this.state.agents,
      shellSnippets: this.state.shellSnippets,
      sessions,
      accounts: this.state.accounts,
      poolPolicies: this.state.poolPolicies,
      simulators: this.simBridge.listDevices(),
      pipelines: this.state.pipelines,
      activePipelines: this.ocEngine.listActivePipelines(),
      recentDirs: this.state.recentDirs,
    };
  }

  private sendEncryptedToMobile(mobileId: string, payload: RpcResponseFrame | RpcEventFrame, qos: EnvelopeQos = 'high'): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (qos === 'droppable' && this.ws.bufferedAmount > 131_072) return;
    const key = this.sessionKeys.get(mobileId);
    if (!key) return;
    try {
      this.ws.send(JSON.stringify(encryptEnvelope(key, this.state.hostId, mobileId, payload, qos)));
    } catch {
      if (payload.kind === 'rpc.res' && payload.ok) {
        this.sendEncryptedToMobile(mobileId, {
          kind: 'rpc.res', id: payload.id, ok: false,
          error: { code: 'FRAME_TOO_LARGE', message: '响应超出单帧限制，请缩小内容' },
        });
      }
    }
  }

  private sendEventToMobiles(mobileIds: string[], event: RpcEventFrame, qos: EnvelopeQos = 'high'): void {
    for (const id of mobileIds) {
      if (this.onlineMobileIds.has(id)) {
        this.sendEncryptedToMobile(id, event, qos);
      }
    }
  }

  private broadcastEvent(event: RpcEventFrame, qos: EnvelopeQos = 'high'): void {
    this.sendEventToMobiles(Array.from(this.onlineMobileIds), event, qos);
  }

  private sendSnapshotToMobile(mobileId: string): void {
    this.sendEncryptedToMobile(mobileId, {
      kind: 'rpc.evt',
      event: 'host.snapshot',
      data: this.buildSnapshot(),
    });
  }

  private broadcastSnapshot(): void {
    if (this.onlineMobileIds.size === 0) return;
    this.broadcastEvent({
      kind: 'rpc.evt',
      event: 'host.snapshot',
      data: this.buildSnapshot(),
    });
  }

  private scheduleBroadcastSnapshot(): void {
    if (this.onlineMobileIds.size === 0) return;
    if (this.snapshotDebounceTimer) return;
    this.snapshotDebounceTimer = setTimeout(() => {
      this.snapshotDebounceTimer = undefined;
      this.broadcastSnapshot();
    }, 16);
  }

  private handleIncomingEncryptedEnvelope(envelope: EncryptedEnvelope): void {
    const mobileId = envelope.senderId;
    const key = this.sessionKeys.get(mobileId);
    if (!key || envelope.targetId !== this.state.hostId) return;

    let plain: unknown;
    try {
      plain = decryptEnvelope(key, envelope, mobileId, this.state.hostId);
    } catch {
      return;
    }

    const parsed = peerPayloadSchema.safeParse(plain);
    if (!parsed.success || parsed.data.kind !== 'rpc.req') return;

    const channel = this.channels.get(mobileId);
    if (!channel || parsed.data.channelId !== channel.channelId || parsed.data.seq <= channel.seq) return;
    channel.seq = parsed.data.seq;
    this.dispatchRpcRequest(mobileId, parsed.data).then((resFrame) => {
      if (this.channels.get(mobileId) !== channel) return;
      this.sendEncryptedToMobile(mobileId, resFrame, 'high');
    });
  }

  private rememberRecentDir(cwd: string): void {
    this.state.recentDirs = [cwd, ...this.state.recentDirs.filter((d) => d !== cwd)].slice(0, 16);
    this.persistState();
  }

  private async dispatchRpcRequest(mobileId: string, req: RpcRequestFrame): Promise<RpcResponseFrame> {
    const method = req.method as RpcMethodName;
    const schema = rpcParamsSchemas[method];
    if (!Object.hasOwn(rpcParamsSchemas, method) || !schema) {
      return {
        kind: 'rpc.res',
        id: req.id,
        ok: false,
        error: { code: 'UNKNOWN_METHOD', message: `不支持的 RPC 方法: ${req.method}` },
      };
    }

    const parsedParams = schema.safeParse(req.params);
    if (!parsedParams.success) {
      return {
        kind: 'rpc.res',
        id: req.id,
        ok: false,
        error: { code: 'INVALID_PARAMS', message: parsedParams.error.message },
      };
    }

    try {
      const p = parsedParams.data as never;
      let result: unknown;

      switch (method) {
        case 'observe.acquireControl':
        case 'observe.releaseControl':
        case 'observe.input': {
          const channel = this.channels.get(mobileId);
          const allowed = () => Boolean(channel && this.channels.get(mobileId) === channel &&
            this.sessionKeys.has(mobileId) && editPolicy(this.dirs.configDir));
          const req = p as Parameters<DesktopObservation['input']>[1];
          if (method === 'observe.releaseControl') {
            this.desktopObservation.release(mobileId,req.id,req.token);
            result = {status:'ok'};
          } else result = method === 'observe.input' ? await this.desktopObservation.input(mobileId,req,allowed)
            : await this.desktopObservation.acquire(mobileId,req.id,allowed);
          break;
        }
        case 'observe.list':
          result = await this.desktopObservation.listForMobile(mobileId);
          break;

        case 'observe.refresh': {
          const { agentId, ids } = p as { agentId: 'claude' | 'codex' | 'agy'; ids: string[] };
          const scope = this.channels.get(mobileId);
          const authorized = () => Boolean(scope && scope === this.channels.get(mobileId) && this.sessionKeys.has(mobileId));
          if (!this.desktopObservation.enabled) {
            result = await this.desktopObservation.listForMobile(mobileId);
            break;
          }
          const baseline = await this.ptyMgr.getActiveSessionRefs(agentId);
          const pids = new Map<string, Set<number>>();
          const history = await scanHistoricalSessionsAsync(agentId, {
            limit: 25, excludeResumeIds: baseline.resumeIds, excludePids: baseline.pids, observationPids: pids,
          });
          const requested = new Set(ids);
          const bound = await this.desktopObservation.bindHistory(history, pids, mobileId, agentId, authorized, requested);
          if (!authorized()) {
            result = { status: 'unavailable', panes: [] };
            break;
          }
          const listing = await this.desktopObservation.listForMobile(mobileId);
          result = listing.status === 'ready' && bound.some(row => row.observationBlock === 'unavailable') &&
            listing.panes.length === 0 ? { status: 'unavailable', panes: [] } :
            { ...listing, panes: listing.panes.filter(pane => requested.has(pane.id)) };
          break;
        }

        case 'observe.frame': {
          const { id, knownRevision } = p as { id: string; knownRevision?: string };
          result = await this.desktopObservation.frameForMobile(mobileId, id, knownRevision);
          break;
        }

        case 'host.getSnapshot':
          result = this.buildSnapshot();
          break;

        case 'host.modelRoutes':
          result = await this.ptyMgr.listModelRoutes();
          break;

        case 'agent.commandCatalog': {
          const args = p as {sessionId?:string; agentId?:string};
          const session = this.ptyMgr.listSummaries().find(s=>s.sessionId===args.sessionId && s.status!=='exited');
          result = commandCatalog(session?.agentId ?? args.agentId ?? '', session?.cwd);
          break;
        }
        case 'agent.modelCatalog': {
          const { agentId, accountSlotId, refresh } = p as { agentId: string; accountSlotId?: string; refresh?: boolean };
          const agent = this.state.agents.find(a => a.id === agentId);
          const { slot, env } = this.accountMgr.resolveSlotForSession(agentId, accountSlotId);
          result = agent?.isBuiltin && agent.command === agentId && agent.resolvedBinaryPath
            ? await this.modelCatalog.get(agent.resolvedBinaryPath, agentId, slot?.slotId, env, refresh) : noCatalog;
          break;
        }

        case 'host.ping': {
          const { clientSentAt } = p as { clientSentAt: number };
          result = { clientSentAt, hostTime: Date.now() };
          break;
        }

        case 'config.saveAgents': {
          const { agents } = p as { agents: HostPersistedState['agents'] };
          this.state.agents = refreshAgentInstallStatus(agents);
          this.persistState();
          this.broadcastSnapshot();
          result = { agents: this.state.agents };
          break;
        }

        case 'config.saveSnippets': {
          const { snippets } = p as { snippets: HostPersistedState['shellSnippets'] };
          this.state.shellSnippets = snippets;
          this.persistState();
          this.broadcastSnapshot();
          result = { snippets: this.state.shellSnippets };
          break;
        }

        case 'config.manageSnippets': {
          const { previous, snippets } = p as {
            previous: HostPersistedState['shellSnippets']; snippets: HostPersistedState['shellSnippets'];
          };
          const current = this.state.shellSnippets;
          if (previous.length !== current.length ||
              current.some((value, i) => !sameShellSnippet(value, previous[i]!))) {
            throw new Error('快捷命令已在别处变更，请返回后重新打开管理。');
          }
          const currentById = new Map(current.map(item => [item.id, item]));
          const nextById = new Map(snippets.map(item => [item.id, item]));
          if (nextById.size !== snippets.length || currentById.size !== current.length) {
            throw new Error('快捷命令的编号重复，未保存。');
          }
          if (current.some(item => isBuiltinShellSnippet(item.id) && !nextById.has(item.id)) ||
              snippets.some(item => {
                const old = currentById.get(item.id);
                return old ? !sameShellSnippet(old, item) : isBuiltinShellSnippet(item.id);
              })) {
            throw new Error('只能新增、排序或删除自定义快捷命令，未保存。');
          }
          this.state.shellSnippets = snippets;
          try { this.persistState(); }
          catch (error) { this.state.shellSnippets = current; throw error; }
          this.broadcastSnapshot();
          result = { snippets: this.state.shellSnippets };
          break;
        }

        case 'config.savePipelines': {
          const { pipelines, previous } = p as {
            pipelines: HostPersistedState['pipelines']; previous?: HostPersistedState['pipelines'];
          };
          const current = this.state.pipelines;
          if (previous && JSON.stringify(current.map(item => pipelineTemplateSchema.parse(item))) !== JSON.stringify(previous)) {
            throw new Error('模板已在别处变更，请重新打开编排。');
          }
          this.state.pipelines = pipelines;
          try { this.persistState(); }
          catch (error) { this.state.pipelines = current; throw error; }
          this.broadcastSnapshot();
          result = { pipelines: this.state.pipelines };
          break;
        }

        case 'session.listByAgent': {
          const { agentId, includeHistory } = p as { agentId: string; includeHistory: boolean };
          const active = this.ptyMgr.listSummaries(agentId);
          let history: Awaited<ReturnType<typeof scanHistoricalSessionsAsync>> = [];
          if (includeHistory && agentId !== 'shell') {
            const channel = this.channels.get(mobileId);
            const { resumeIds, pids } = await this.ptyMgr.getActiveSessionRefs(agentId);
            const observationPids = this.desktopObservation.enabled ? new Map<string, Set<number>>() : undefined;
            history = await scanHistoricalSessionsAsync(agentId, {
              limit: 30,
              excludeResumeIds: resumeIds,
              excludePids: pids,
              includeIdle: true,
              observationPids,
            });
            history = await this.desktopObservation.bindHistory(history, observationPids ?? new Map(), mobileId, agentId,
              () => Boolean(channel && channel === this.channels.get(mobileId) && this.sessionKeys.has(mobileId)));
          }
          result = { active, history };
          break;
        }

        case 'session.create': {
          const args = p as {
            agentId: string;
            cwd: string;
            title?: string;
            customCommand?: string;
            launchArgs?: string[];
            model?: string;
            accountSlotId?: string;
            worktreeBranch?: string;
            initialPrompt?: string;
            cols: number;
            rows: number;
          };
          const profile = this.state.agents.find((a) => a.id === args.agentId);
          if (args.agentId === 'agy' && !args.customCommand && profile?.isBuiltin && profile.command === 'agy') {
            const plan = planModelArguments(args.agentId, args.launchArgs ?? profile.defaultArgs, args.model, profile.defaultModel);
            if (plan.invalid) throw new Error('模型编号无效，请重新选择模型。');
            if (plan.model.configured) {
              const { slot, env } = this.accountMgr.resolveSlotForSession(args.agentId, args.accountSlotId);
              const catalog = profile.resolvedBinaryPath
                ? await this.modelCatalog.get(profile.resolvedBinaryPath, args.agentId, slot?.slotId, env) : noCatalog;
              if (catalog.status !== 'available') throw new Error('暂时无法获取 Antigravity 模型列表，请重试或清除额外设置后跟随默认。');
              if (!catalog.choices.some(item => item.id === plan.model.configured)) {
                throw new Error('Antigravity 当前不提供所选模型。请选择本机列表中的模型。');
              }
            }
          }
          const created = this.ptyMgr.createSession({
            agentProfile: profile,
            ...args,
          });
          this.rememberRecentDir(created.cwd);
          result = { session: created };
          break;
        }

        case 'session.resume': {
          const args = p as {
            agentId: string;
            cwd: string;
            resumeId: string;
            title?: string;
            resumeArgs?: string[];
            accountSlotId?: string;
            cols: number;
            rows: number;
          };
          const profile = this.state.agents.find((a) => a.id === args.agentId);
          const extraArgs =
            args.resumeArgs ??
            (args.agentId === 'codex'
              ? ['resume', args.resumeId]
              : args.agentId === 'opencode'
                ? ['--session', args.resumeId]
                : ['--resume', args.resumeId]);
          const resumed = this.ptyMgr.createSession({
            agentProfile: profile,
            agentId: args.agentId,
            cwd: args.cwd,
            title: args.title,
            extraArgs,
            accountSlotId: args.accountSlotId,
            cols: args.cols,
            rows: args.rows,
            resumeToken: args.resumeId,
          });
          result = { session: resumed };
          break;
        }

        case 'session.adoptTmux': {
          const { tmuxSessionName, agentId } = p as { tmuxSessionName: string; agentId: string };
          const adopted = this.ptyMgr.createSession({
            agentId,
            cwd: this.state.recentDirs[0] ?? process.cwd(),
            title: `tmux · ${tmuxSessionName}`,
            customCommand: `tmux attach-session -t ${tmuxSessionName}`,
            cols: 72,
            rows: 30,
          });
          result = { session: adopted };
          break;
        }

        case 'session.kill': {
          const { sessionId, hibernateForResume } = p as {
            sessionId: string;
            hibernateForResume: boolean;
          };
          this.ptyMgr.killSession(sessionId, hibernateForResume);
          result = { ok: true };
          break;
        }

        case 'session.rename': {
          const { sessionId, title } = p as { sessionId: string; title: string };
          result = { session: this.ptyMgr.renameSession(sessionId, title) };
          break;
        }

        case 'pty.attach': {
          const { sessionId, lastKnownOffset, cols, rows } = p as {
            sessionId: string;
            lastKnownOffset?: number;
            cols?: number;
            rows?: number;
          };
          result = this.ptyMgr.attachMobile(mobileId, sessionId, lastKnownOffset, cols, rows);
          break;
        }

        case 'pty.detach': {
          const { sessionId } = p as { sessionId: string };
          this.ptyMgr.detachMobile(mobileId, sessionId);
          result = { ok: true };
          break;
        }

        case 'pty.input': {
          const args = p as {
            sessionId: string;
            text: string;
            submit: boolean;
            bracketedPaste: boolean;
            echoAckId?: string;
          };
          this.ptyMgr.sendInput(args.sessionId, args);
          result = { ok: true, echoAckId: args.echoAckId };
          break;
        }

        case 'pty.key': {
          const { sessionId, sequence } = p as { sessionId: string; sequence: string };
          this.ptyMgr.sendRawKey(sessionId, sequence);
          result = { ok: true };
          break;
        }

        case 'pty.resize': {
          const { sessionId, cols, rows } = p as { sessionId: string; cols: number; rows: number };
          this.ptyMgr.resizeSession(sessionId, cols, rows);
          result = { ok: true };
          break;
        }

        case 'pty.ack': {
          const { sessionId, ackOffset } = p as { sessionId: string; ackOffset: number };
          this.ptyMgr.ackMobileOffset(mobileId, sessionId, ackOffset);
          result = { ok: true };
          break;
        }

        case 'fs.listDirs': {
          const { basePath } = p as { basePath?: string };
          result = await this.ptyMgr.listDirectoriesAsync(basePath);
          break;
        }

        case 'git.diff': {
          const { sessionId } = p as { sessionId: string };
          result = { files: this.ptyMgr.getGitDiff(sessionId) };
          break;
        }

        case 'file.upload': {
          const { sessionId, fileName, dataBase64 } = p as {
            sessionId: string;
            fileName: string;
            dataBase64: string;
          };
          const safeName = `${Date.now()}_${fileName.replace(/[^A-Za-z0-9._-]/g, '_')}`;
          const dir = join(this.dirs.uploadsDir, sessionId.replace(/[^A-Za-z0-9_-]/g, ''));
          mkdirSync(dir, { recursive: true });
          const savedPath = join(dir, safeName);
          writeFileSync(savedPath, Buffer.from(dataBase64, 'base64'), { mode: 0o600, flag: 'wx' });
          result = { savedPath, promptRef: `@${savedPath}` };
          break;
        }

        case 'handoff.prepare': {
          const { sourceSessionId, nextGoal } = p as { sourceSessionId: string; nextGoal?: string };
          result = { draft: this.ocEngine.prepareHandoff(sourceSessionId, nextGoal) };
          break;
        }

        case 'handoff.execute': {
          const args = p as Parameters<OcOrchestrationEngine['executeHandoff']>[0];
          result = this.ocEngine.executeHandoff(args);
          break;
        }

        case 'skill.extract': {
          const { sessionId, hintName } = p as { sessionId: string; hintName?: string };
          result = { draft: this.ocEngine.extractSkillFromSession(sessionId, hintName) };
          break;
        }

        case 'skill.install': {
          const { draft } = p as { draft: Parameters<OcOrchestrationEngine['installSkill']>[0] };
          result = this.ocEngine.installSkill(draft);
          break;
        }

        case 'pipeline.start': {
          const { pipelineId, cwd, initialGoal } = p as {
            pipelineId: string;
            cwd: string;
            initialGoal: string;
          };
          result = { pipelineRun: this.ocEngine.startPipeline(pipelineId, cwd, initialGoal) };
          break;
        }

        case 'pipeline.advance': {
          const { runId } = p as { runId: string };
          result = { pipelineRun: this.ocEngine.advancePipeline(runId) };
          break;
        }

        case 'account.importCurrent': {
          const { agentId, label } = p as { agentId: string; label: string };
          const slot = this.accountMgr.importCurrentSystemAuth(agentId, label);
          this.broadcastSnapshot();
          result = { slot };
          break;
        }

        case 'account.addApiKeySlot': {
          const { agentId, label, apiKey, baseUrl } = p as {
            agentId: string;
            label: string;
            apiKey: string;
            baseUrl?: string;
          };
          const slot = this.accountMgr.addApiKeySlot(agentId, label, apiKey, baseUrl);
          this.broadcastSnapshot();
          result = { slot };
          break;
        }

        case 'account.removeSlot': {
          const { slotId } = p as { slotId: string };
          this.accountMgr.removeSlot(slotId);
          this.broadcastSnapshot();
          result = { ok: true };
          break;
        }

        case 'account.hotSwapDefault': {
          const { agentId, slotId } = p as { agentId: string; slotId: string };
          const slot = this.accountMgr.hotSwapDefault(agentId, slotId);
          this.broadcastSnapshot();
          result = { slot };
          break;
        }

        case 'account.switchSessionAccount': {
          const { sessionId, targetSlotId } = p as { sessionId: string; targetSlotId: string };
          const source = this.ptyMgr.getSession(sessionId);
          if (!source) throw new Error('源会话已不存在');
          const draft = this.ocEngine.prepareHandoff(
            sessionId,
            '已无缝热切至新账号槽位，请继续刚才的任务推进。',
          );
          const switched = this.ocEngine.executeHandoff({
            draft,
            targetAgentId: source.summary.agentId,
            targetAccountSlotId: targetSlotId,
            hibernateSource: true,
            cols: source.summary.cols,
            rows: source.summary.rows,
          });
          result = switched;
          break;
        }

        case 'account.setPoolPolicy': {
          const { agentId, autoFallbackOnLimit, orderedSlotIds } = p as {
            agentId: string;
            autoFallbackOnLimit: boolean;
            orderedSlotIds: string[];
          };
          const policy = this.accountMgr.setPoolPolicy(agentId, autoFallbackOnLimit, orderedSlotIds);
          this.broadcastSnapshot();
          result = { policy };
          break;
        }

        case 'account.probe': {
          const { slotId } = p as { slotId: string };
          const probeRes = this.accountMgr.probeSlot(slotId);
          this.broadcastSnapshot();
          result = probeRes;
          break;
        }

        case 'quota.refresh': {
          const analytics = await this.accountMgr.computeUsageAnalytics('today', undefined, true);
          this.broadcastSnapshot();
          result = { accounts: this.state.accounts, todayTotals: analytics.totals };
          break;
        }

        case 'usage.query': {
          result = { analytics: await this.accountMgr.queryUsage(p as import('@agent-mobile/protocol').UsageQuery) };
          break;
        }

        case 'usage.getAnalytics': {
          const { period, selectedDate } = p as {
            period: 'today' | '7d' | '30d';
            selectedDate?: string;
          };
          result = { analytics: await this.accountMgr.computeUsageAnalytics(period, selectedDate) };
          break;
        }

        case 'sim.listDevices': {
          result = { simulators: await this.simBridge.refreshDevicesAsync(true) };
          break;
        }

        case 'sim.bootDevice': {
          const { deviceId, platform } = p as { deviceId: string; platform: 'ios' | 'android' };
          const simulators = await this.simBridge.bootDeviceAsync(deviceId, platform);
          this.broadcastSnapshot();
          result = { simulators };
          break;
        }

        case 'sim.subscribe': {
          const { deviceId, platform, maxFps, maxWidth } = p as {
            deviceId: string;
            platform: 'ios' | 'android';
            maxFps: number;
            maxWidth: number;
          };
          this.simBridge.subscribeStream(mobileId, deviceId, platform, maxFps, maxWidth);
          result = { ok: true };
          break;
        }

        case 'sim.unsubscribe': {
          const { deviceId } = p as { deviceId?: string };
          this.simBridge.unsubscribeMobile(mobileId, deviceId);
          result = { ok: true };
          break;
        }

        case 'sim.interact': {
          const args = p as Parameters<MobileSimulatorBridge['interactFromMobile']>[0];
          this.simBridge.interactFromMobile(args);
          result = { ok: true };
          break;
        }

        case 'sim.captureToSession': {
          const args = p as {
            deviceId: string;
            platform: 'ios' | 'android';
            sessionId: string;
            note?: string;
            highlightNormRect?: { x: number; y: number; w: number; h: number };
          };
          result = this.simBridge.captureHighResForSession(args);
          break;
        }

        case 'device.unbindSelf': {
          const { mobileId: targetMob } = p as { mobileId: string };
          if (targetMob === mobileId) {
            setTimeout(() => this.revokeMobileDevice(mobileId), 50);
          }
          result = { ok: true };
          break;
        }
      }

      return { kind: 'rpc.res', id: req.id, ok: true, result };
    } catch (err) {
      return {
        kind: 'rpc.res',
        id: req.id,
        ok: false,
        error: {
          code: 'EXECUTION_ERROR',
          message: err instanceof Error ? err.message : String(err),
        },
      };
    }
  }
}
