import { getRandomBytes } from 'expo-crypto';
import * as Device from 'expo-device';
import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';
import {
  createPairProof,
  decryptEnvelope,
  deriveSessionKey,
  encryptEnvelope,
  envelopeSchema,
  generateX25519KeyPair,
  normalizeRelayEndpoints,
  parsePairingUri,
  peerPayloadSchema,
  randomId,
  relayClaimTokenFromSecret,
  relayToPeerControlSchema,
  welcomePayloadSchema,
} from '@agent-mobile/protocol';
import type {
  AgentProfileConfig,
  HistoricalSessionEntry,
  HostSystemSnapshot,
  PipelineRunState,
  PtyStreamChunk,
  SimulatorAiActionOverlay,
  SimulatorFramePacket,
  UsageAnalyticsOverview,
  UsagePeriod,
} from '@agent-mobile/protocol';
import type { TerminalThemeId } from './theme';

const SECURE_HOSTS_KEY = 'agent_mobile_paired_hosts_v1';
const SECURE_PREFS_KEY = 'agent_mobile_ui_prefs_v1';

export interface PairedHostProfile {
  hostId: string;
  hostName: string;
  relayEndpoint: string;
  hostPubKey: string;
  mobileId: string;
  mobilePrivKey: string;
  mobilePubKey: string;
  relayAccessToken: string;
  pairedAt: string;
}

export type ActiveBottomTab =
  | { kind: 'agent'; agentId: string }
  | { kind: 'shell' }
  | { kind: 'quota' }
  | { kind: 'config' };

interface PendingRpc {
  resolve: (val: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

type PtyChunkListener = (chunk: PtyStreamChunk) => void;

export interface MobileAppState {
  initialized: boolean;
  pairedHosts: PairedHostProfile[];
  activeHostId: string | null;
  relayConnected: boolean;
  hostOnline: boolean;
  rttMs: number | null;
  snapshot: HostSystemSnapshot | null;
  historyByAgent: Record<string, HistoricalSessionEntry[]>;
  usageAnalytics: UsageAnalyticsOverview | null;

  activeTab: ActiveBottomTab;
  openedSessionId: string | null;
  sessionOffsets: Record<string, number>;
  queuedPrompts: Record<string, string[]>;
  pendingEchoText: string | null;

  // 终端内嵌远程手机模拟器状态（对标 Orca Mobile Emulator）
  simPaneOpen: boolean;
  simPaneLayout: 'split' | 'pip';
  simTouchEnabled: boolean;
  selectedSimDeviceId: string | null;
  latestSimFrame: SimulatorFramePacket | null;
  recentSimActions: SimulatorAiActionOverlay[];

  // UI 外观与安全设置
  terminalTheme: TerminalThemeId;
  defaultFontSize: number;
  predictiveEchoEnabled: boolean;
  appLockEnabled: boolean;

  bootstrapFromStorage: () => Promise<void>;
  pairWithUri: (rawUri: string) => Promise<void>;
  switchActiveHost: (hostId: string) => void;
  unbindCurrentHost: () => Promise<void>;
  setActiveTab: (tab: ActiveBottomTab) => void;
  openSessionWorkspace: (sessionId: string | null) => void;

  callRpc: <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>;
  subscribePtyListener: (sessionId: string, listener: PtyChunkListener) => () => void;
  enqueuePromptForSession: (sessionId: string, promptText: string) => void;
  removeQueuedPrompt: (sessionId: string, index: number) => void;

  setSimPaneOpen: (open: boolean) => void;
  setSimPaneLayout: (layout: 'split' | 'pip') => void;
  setSimTouchEnabled: (enabled: boolean) => void;
  selectSimDevice: (deviceId: string | null) => void;
  loadHistoryForAgent: (agentId: string) => Promise<void>;
  loadUsageAnalytics: (period: UsagePeriod, selectedDate?: string) => Promise<void>;
  updateUiPrefs: (patch: Partial<Pick<MobileAppState, 'terminalTheme' | 'defaultFontSize' | 'predictiveEchoEnabled' | 'appLockEnabled'>>) => Promise<void>;
}

let activeSocket: WebSocket | null = null;
let activeSessionKey: Uint8Array | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;
const pendingRpcs = new Map<string, PendingRpc>();
const ptyListeners = new Map<string, Set<PtyChunkListener>>();

export const useAgentMobileStore = create<MobileAppState>((set, get) => {
  let channel: { channelId: string; seq: number } | undefined;

  function clearConnectionTimers() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
  }

  function connectActiveHostSocket() {
    clearConnectionTimers();
    channel = undefined;
    set({ hostOnline: false, relayConnected: false });
    if (activeSocket) {
      try {
        activeSocket.close(1000, 'switch_host');
      } catch {
        // ignore
      }
      activeSocket = null;
    }

    const { pairedHosts, activeHostId } = get();
    const profile = pairedHosts.find((h) => h.hostId === activeHostId);
    if (!profile) {
      set({ relayConnected: false, hostOnline: false, snapshot: null });
      return;
    }

    activeSessionKey = deriveSessionKey(
      profile.mobilePrivKey,
      profile.hostPubKey,
      profile.hostId,
      profile.mobileId,
    );

    const ep = normalizeRelayEndpoints(profile.relayEndpoint);
    const ws = new WebSocket(`${ep.wsBase}/ws/mobile/${profile.hostId}`);
    activeSocket = ws;

    ws.onopen = () => {
      if (activeSocket !== ws) return;
      ws.send(
        JSON.stringify({
          type: 'mobile.auth',
          mobileId: profile.mobileId,
          accessToken: profile.relayAccessToken,
        }),
      );
    };

    ws.onmessage = (ev) => {
      if (activeSocket !== ws || typeof ev.data !== 'string') return;
      let raw: unknown;
      try {
        raw = JSON.parse(ev.data);
      } catch {
        return;
      }

      const envParsed = envelopeSchema.safeParse(raw);
      if (envParsed.success && activeSessionKey) {
        try {
          const opened = decryptEnvelope(
            activeSessionKey,
            envParsed.data,
            profile.hostId,
            profile.mobileId,
          );
          const frameParsed = peerPayloadSchema.safeParse(opened);
          if (!frameParsed.success) return;
          const frame = frameParsed.data;

          if (frame.kind === 'rpc.res') {
            const waiter = pendingRpcs.get(frame.id);
            if (waiter) {
              clearTimeout(waiter.timer);
              pendingRpcs.delete(frame.id);
              if (frame.ok) waiter.resolve(frame.result);
              else waiter.reject(new Error(frame.error?.message ?? 'RPC 调用失败'));
            }
            return;
          }

          if (frame.kind === 'rpc.evt') {
            handleHostPushEvent(frame);
          }
        } catch {
          // ignore malformed ciphertext
        }
        return;
      }

      const ctrlParsed = relayToPeerControlSchema.safeParse(raw);
      if (!ctrlParsed.success) return;
      const ctrl = ctrlParsed.data;
      if (ctrl.type === 'relay.authenticated') {
        set({ relayConnected: true });
        pingTimer = setInterval(() => {
          const t0 = Date.now();
          get()
            .callRpc('host.ping', { clientSentAt: t0 })
            .then(() => set({ rttMs: Date.now() - t0 }))
            .catch(() => {});
        }, 12_000);
      } else if (ctrl.type === 'host.presence') {
        if (!ctrl.online) {
          channel = undefined;
          set({ hostOnline: false });
        }
      } else if (ctrl.type === 'device.revoked') {
        const remaining = get().pairedHosts.filter((h) => h.hostId !== profile.hostId);
        SecureStore.setItemAsync(SECURE_HOSTS_KEY, JSON.stringify(remaining)).catch(() => {});
        set({
          pairedHosts: remaining,
          activeHostId: remaining[0]?.hostId ?? null,
          snapshot: null,
          openedSessionId: null,
        });
        connectActiveHostSocket();
      }
    };

    ws.onclose = () => {
      if (activeSocket !== ws) return;
      set({ relayConnected: false, hostOnline: false });
      for (const [, waiter] of pendingRpcs) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error('连接已断开'));
      }
      pendingRpcs.clear();
      reconnectTimer = setTimeout(() => connectActiveHostSocket(), 2200);
    };
  }

  function applySnapshot(snap: HostSystemSnapshot) {
    const curTab = get().activeTab;
    const enabledAgents = snap.agents.filter((a: AgentProfileConfig) => a.enabledInTabBar);
    let nextTab = curTab;
    if (
      curTab.kind === 'agent' &&
      !enabledAgents.some((a: AgentProfileConfig) => a.id === curTab.agentId)
    ) {
      nextTab = enabledAgents[0] ? { kind: 'agent', agentId: enabledAgents[0].id } : { kind: 'shell' };
    }
    const firstBootedSim =
      snap.simulators.find((s) => s.state === 'booted')?.deviceId ??
      snap.simulators[0]?.deviceId ??
      null;
    set({
      snapshot: snap,
      activeTab: nextTab,
      selectedSimDeviceId: get().selectedSimDeviceId ?? firstBootedSim,
    });
  }

  function dispatchPtyChunk(chunk: PtyStreamChunk) {
    if (!chunk) return;
    set((s) => ({
      sessionOffsets: { ...s.sessionOffsets, [chunk.sessionId]: chunk.endOffset },
      pendingEchoText: chunk.echoAckId ? null : s.pendingEchoText,
    }));
    const setForSession = ptyListeners.get(chunk.sessionId);
    if (setForSession) {
      for (const fn of setForSession) fn(chunk);
    }
  }

  function handleHostPushEvent(frame: Extract<ReturnType<typeof peerPayloadSchema.parse>, { kind: 'rpc.evt' }>) {
    if (frame.event === 'host.ready') {
      channel = { channelId: frame.data.channelId, seq: 0 };
      set({ hostOnline: true });
      if (get().simPaneOpen) get().setSimPaneOpen(true);
      const sessionId = get().openedSessionId;
      if (sessionId) {
        get().callRpc<{ replayChunk: PtyStreamChunk }>('pty.attach', {
          sessionId, lastKnownOffset: get().sessionOffsets[sessionId],
        }).then(({ replayChunk }) => dispatchPtyChunk(replayChunk)).catch(() => {});
      }
      return;
    }
    if (frame.event === 'host.snapshot') {
      applySnapshot(frame.data);
      return;
    }
    if (frame.event === 'pty.data') {
      dispatchPtyChunk(frame.data);
      return;
    }
    if (frame.event === 'session.statusChanged') {
      const { sessionId, status, pendingApproval, lastLinePreview, memoryRssMb } = frame.data;
      const snap = get().snapshot;
      if (snap) {
        const nextSessions = snap.sessions.map((s) =>
          s.sessionId === sessionId
            ? {
                ...s,
                status,
                pendingApproval,
                lastLinePreview,
                memoryRssMb: memoryRssMb ?? s.memoryRssMb,
              }
            : s,
        );
        set({ snapshot: { ...snap, sessions: nextSessions } });
      }
      // 当会话从 working 回到 idle 时，自动从待发队列取出下一条排队指令发出！
      if (status === 'idle') {
        const q = get().queuedPrompts[sessionId] ?? [];
        if (q.length > 0) {
          const [head, ...rest] = q;
          set((st) => ({ queuedPrompts: { ...st.queuedPrompts, [sessionId]: rest } }));
          if (head) {
            get()
              .callRpc('pty.input', {
                sessionId,
                text: head,
                submit: true,
                bracketedPaste: true,
              })
              .catch(() => {});
          }
        }
      }
      return;
    }
    if (frame.event === 'sim.frame') {
      if (get().simPaneOpen && get().selectedSimDeviceId === frame.data.deviceId) set({ latestSimFrame: frame.data });
      return;
    }
    if (frame.event === 'sim.aiAction') {
      set((s) => ({
        recentSimActions: [frame.data, ...s.recentSimActions].slice(0, 6),
      }));
      setTimeout(() => set((s) => ({
        recentSimActions: s.recentSimActions.filter((a) => a.actionId !== frame.data.actionId),
      })), 2200);
      return;
    }
    if (frame.event === 'pipeline.updated') {
      const snap = get().snapshot;
      if (snap) {
        const others = snap.activePipelines.filter((p: PipelineRunState) => p.runId !== frame.data.runId);
        set({ snapshot: { ...snap, activePipelines: [frame.data, ...others] } });
      }
    }
  }

  return {
    initialized: false,
    pairedHosts: [],
    activeHostId: null,
    relayConnected: false,
    hostOnline: false,
    rttMs: null,
    snapshot: null,
    historyByAgent: {},
    usageAnalytics: null,

    activeTab: { kind: 'agent', agentId: 'claude' },
    openedSessionId: null,
    sessionOffsets: {},
    queuedPrompts: {},
    pendingEchoText: null,

    simPaneOpen: false,
    simPaneLayout: 'split',
    simTouchEnabled: false,
    selectedSimDeviceId: null,
    latestSimFrame: null,
    recentSimActions: [],

    terminalTheme: 'ghostty_dark',
    defaultFontSize: 12.5,
    predictiveEchoEnabled: true,
    appLockEnabled: false,

    bootstrapFromStorage: async () => {
      try {
        const rawHosts = await SecureStore.getItemAsync(SECURE_HOSTS_KEY);
        const hosts = rawHosts ? (JSON.parse(rawHosts) as PairedHostProfile[]) : [];
        const rawPrefs = await SecureStore.getItemAsync(SECURE_PREFS_KEY);
        const prefs = rawPrefs ? JSON.parse(rawPrefs) : {};
        set({
          initialized: true,
          pairedHosts: hosts,
          activeHostId: hosts[0]?.hostId ?? null,
          terminalTheme: prefs.terminalTheme ?? 'ghostty_dark',
          defaultFontSize: prefs.defaultFontSize ?? 12.5,
          predictiveEchoEnabled: prefs.predictiveEchoEnabled ?? true,
          appLockEnabled: prefs.appLockEnabled ?? false,
        });
        if (hosts[0]) connectActiveHostSocket();
      } catch {
        set({ initialized: true });
      }
    },

    pairWithUri: async (rawUri: string) => {
      const parsed = parsePairingUri(rawUri);
      const kem = generateX25519KeyPair(getRandomBytes);
      const mobileId = `mob_${randomId(getRandomBytes).slice(0, 14)}`;
      const deviceName = Device.deviceName || Device.modelName || 'Agent Mobile Phone';
      const claimToken = relayClaimTokenFromSecret(parsed.secret);
      const proof = createPairProof(parsed.secret, parsed.hostId, {
        mobileId,
        mobilePubKey: kem.publicKey,
        deviceName,
      });

      const ep = normalizeRelayEndpoints(parsed.relay);
      const res = await fetch(`${ep.httpBase}/pair/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostId: parsed.hostId,
          otp: claimToken,
          mobileId,
          deviceName,
          mobilePubKey: kem.publicKey,
          proof,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        encryptedWelcome?: unknown;
      };
      if (!res.ok || !data.encryptedWelcome) {
        throw new Error(data.error ?? `配对失败 (HTTP ${res.status})`);
      }

      const env = envelopeSchema.parse(data.encryptedWelcome);
      const sessKey = deriveSessionKey(kem.privateKey, parsed.pub, parsed.hostId, mobileId);
      const welcome = welcomePayloadSchema.parse(
        decryptEnvelope(sessKey, env, parsed.hostId, mobileId),
      );

      const newProfile: PairedHostProfile = {
        hostId: parsed.hostId,
        hostName: welcome.hostName || parsed.name,
        relayEndpoint: parsed.relay,
        hostPubKey: parsed.pub,
        mobileId,
        mobilePrivKey: kem.privateKey,
        mobilePubKey: kem.publicKey,
        relayAccessToken: welcome.relayAccessToken,
        pairedAt: welcome.pairedAt,
      };

      const nextHosts = [
        newProfile,
        ...get().pairedHosts.filter((h) => h.hostId !== newProfile.hostId),
      ];
      await SecureStore.setItemAsync(SECURE_HOSTS_KEY, JSON.stringify(nextHosts));
      set({ pairedHosts: nextHosts, activeHostId: newProfile.hostId });
      connectActiveHostSocket();
    },

    switchActiveHost: (hostId: string) => {
      if (get().activeHostId === hostId) return;
      set({
        activeHostId: hostId,
        snapshot: null,
        openedSessionId: null,
        simPaneOpen: false,
        latestSimFrame: null,
      });
      connectActiveHostSocket();
    },

    unbindCurrentHost: async () => {
      const { activeHostId, pairedHosts } = get();
      const cur = pairedHosts.find((h) => h.hostId === activeHostId);
      if (!cur) return;
      try {
        await get().callRpc('device.unbindSelf', { mobileId: cur.mobileId });
      } catch {
        // ignore if host offline
      }
      const next = pairedHosts.filter((h) => h.hostId !== cur.hostId);
      await SecureStore.setItemAsync(SECURE_HOSTS_KEY, JSON.stringify(next));
      set({
        pairedHosts: next,
        activeHostId: next[0]?.hostId ?? null,
        snapshot: null,
        openedSessionId: null,
      });
      connectActiveHostSocket();
    },

    setActiveTab: (tab) => set({ activeTab: tab }),

    openSessionWorkspace: (sessionId) => {
      const prev = get().openedSessionId;
      if (prev && prev !== sessionId) {
        get().callRpc('pty.detach', { sessionId: prev }).catch(() => {});
      }
      if (!sessionId && get().simPaneOpen) {
        get().callRpc('sim.unsubscribe', {}).catch(() => {});
      }
      set({ openedSessionId: sessionId, pendingEchoText: null });
    },

    callRpc: <T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
      return new Promise<T>((resolve, reject) => {
        const { pairedHosts, activeHostId } = get();
        const profile = pairedHosts.find((h) => h.hostId === activeHostId);
        if (!profile || !activeSocket || activeSocket.readyState !== WebSocket.OPEN || !activeSessionKey || !channel) {
          reject(new Error('宿主机当前未连接'));
          return;
        }
        const id = `req_${randomId(getRandomBytes).slice(0, 12)}`;
        const timer = setTimeout(() => {
          pendingRpcs.delete(id);
          reject(new Error(`请求超时: ${method}`));
        }, method === 'usage.getAnalytics' || method === 'quota.refresh' ? 90_000 : 12_000);
        pendingRpcs.set(id, {
          resolve: (v) => resolve(v as T),
          reject,
          timer,
        });
        const inputTxt = params.text;
        if (method === 'pty.input' && get().predictiveEchoEnabled && typeof inputTxt === 'string') {
          const echoAckId = `echo_${id}`;
          params = { ...params, echoAckId };
          set({ pendingEchoText: inputTxt.slice(0, 48) });
        }
        try {
          const envelope = encryptEnvelope(
            activeSessionKey,
            profile.mobileId,
            profile.hostId,
            { kind: 'rpc.req', channelId: channel.channelId, seq: ++channel.seq, id, method, params },
            'high',
            getRandomBytes,
          );
          activeSocket.send(JSON.stringify(envelope));
        } catch {
          clearTimeout(timer);
          pendingRpcs.delete(id);
          reject(new Error('加密发送失败，请检查消息大小和网络'));
        }
      });
    },

    subscribePtyListener: (sessionId, listener) => {
      const setForSession = ptyListeners.get(sessionId) ?? new Set<PtyChunkListener>();
      setForSession.add(listener);
      ptyListeners.set(sessionId, setForSession);
      return () => {
        setForSession.delete(listener);
      };
    },

    enqueuePromptForSession: (sessionId, promptText) => {
      const trimmed = promptText.trim();
      if (!trimmed) return;
      set((s) => ({
        queuedPrompts: {
          ...s.queuedPrompts,
          [sessionId]: [...(s.queuedPrompts[sessionId] ?? []), trimmed],
        },
      }));
    },

    removeQueuedPrompt: (sessionId, index) => {
      set((s) => ({
        queuedPrompts: {
          ...s.queuedPrompts,
          [sessionId]: (s.queuedPrompts[sessionId] ?? []).filter((_, i) => i !== index),
        },
      }));
    },

    setSimPaneOpen: (open) => {
      set({ simPaneOpen: open });
      const devId = get().selectedSimDeviceId;
      const dev = get().snapshot?.simulators.find((d) => d.deviceId === devId);
      if (open && dev) {
        get()
          .callRpc('sim.subscribe', {
            deviceId: dev.deviceId,
            platform: dev.platform,
            maxFps: 8,
            maxWidth: 360,
          })
          .catch(() => {});
      } else if (!open) {
        get().callRpc('sim.unsubscribe', {}).catch(() => {});
      }
    },

    setSimPaneLayout: (layout) => set({ simPaneLayout: layout }),
    setSimTouchEnabled: (enabled) => set({ simTouchEnabled: enabled }),

    selectSimDevice: (deviceId) => {
      set({ selectedSimDeviceId: deviceId, latestSimFrame: null });
      if (deviceId && get().simPaneOpen) {
        const dev = get().snapshot?.simulators.find((d) => d.deviceId === deviceId);
        if (dev) {
          get()
            .callRpc('sim.subscribe', {
              deviceId: dev.deviceId,
              platform: dev.platform,
              maxFps: 8,
              maxWidth: 360,
            })
            .catch(() => {});
        }
      }
    },

    loadHistoryForAgent: async (agentId) => {
      try {
        const res = await get().callRpc<{ history: HistoricalSessionEntry[] }>('session.listByAgent', {
          agentId,
          includeHistory: true,
        });
        set((s) => ({
          historyByAgent: { ...s.historyByAgent, [agentId]: res.history },
        }));
      } catch {
        // ignore offline
      }
    },

    loadUsageAnalytics: async (period, selectedDate) => {
      try {
        const res = await get().callRpc<{ analytics: UsageAnalyticsOverview }>('usage.getAnalytics', {
          period,
          selectedDate,
        });
        set({ usageAnalytics: res.analytics });
      } catch {
        // ignore
      }
    },

    updateUiPrefs: async (patch) => {
      const st = { ...get(), ...patch };
      await SecureStore.setItemAsync(
        SECURE_PREFS_KEY,
        JSON.stringify({
          terminalTheme: st.terminalTheme,
          defaultFontSize: st.defaultFontSize,
          predictiveEchoEnabled: st.predictiveEchoEnabled,
          appLockEnabled: st.appLockEnabled,
        }),
      );
      set(patch);
    },
  };
});
