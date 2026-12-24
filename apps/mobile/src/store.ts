import { getRandomBytes } from 'expo-crypto';
import * as Device from 'expo-device';
import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';
import { AppState, Platform } from 'react-native';
import { SessionAlertGate, evaluateMobileSessionAlert, type SessionAlert } from './sessionAlerts';
import { ALL_AGENTS_ID } from './sessionStatus';
import {
  classifyRelayEndpoint,
  decryptEnvelope,
  deriveSessionKey,
  encryptEnvelope,
  envelopeSchema,
  historicalSessionEntrySchema,
  migrateRelayEndpoint,
  normalizeRelayEndpoints,
  peerPayloadSchema,
  randomId,
  relayToPeerControlSchema,
} from '@agent-mobile/protocol';
import type {
  AgentProfileConfig,
  HistoricalSessionEntry,
  HostSystemSnapshot,
  PipelineRunState,
  PtyStreamChunk,
  SimulatorAiActionOverlay,
  SimulatorFramePacket,
  TerminalSessionSummary,
  UsageAnalyticsOverview,
  UsageQuery,
} from '@agent-mobile/protocol';
import { assertMobileRelayTransport, authenticateMobileSocket, claimHost, openMobileSocket, preparePairingSocket, readPairingCode } from './pairing';
import type { AppThemeMode, TerminalPreference } from './palettes';
import { fetchUsageAnalytics, formatUsageQueryError, normalizeUsageQuery, rpcTimeoutMs } from './usageQuery';

const SECURE_HOSTS_KEY = 'agent_mobile_paired_hosts_v1';
const SECURE_PREFS_KEY = 'agent_mobile_ui_prefs_v1';

export const EMPTY_HISTORY_LIST: HistoricalSessionEntry[] = [];
export const EMPTY_PROMPT_QUEUE: string[] = [];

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
  hostEpoch: number;
  rttMs: number | null;
  lastConnectionError: string | null;
  snapshot: HostSystemSnapshot | null;
  historyByAgent: Record<string, HistoricalSessionEntry[]>;
  historyLoadingByAgent: Record<string, boolean>;
  historyLoadedByAgent: Record<string, boolean>;
  usageAnalytics: UsageAnalyticsOverview | null;
  usageAnalyticsCache: Record<string, UsageAnalyticsOverview>;
  usageAnalyticsLoading: boolean;
  usageError?: string;

  activeTab: ActiveBottomTab;
  openedSessionId: string | null;
  queuedPrompts: Record<string, string[]>;
  pendingEchoText: string | null;

  simPaneOpen: boolean;
  simPaneLayout: 'split' | 'pip';
  simTouchEnabled: boolean;
  selectedSimDeviceId: string | null;
  latestSimFrame: SimulatorFramePacket | null;
  recentSimActions: SimulatorAiActionOverlay[];

  themeMode: AppThemeMode;
  terminalTheme: TerminalPreference;
  agentChatView: boolean;
  defaultFontSize: number;
  predictiveEchoEnabled: boolean;
  appLockEnabled: boolean;
  sessionAlertsEnabled: boolean;
  nativeSessionAlerts: boolean;
  nativeSessionAlertsConfigured: boolean;
  sessionAlerts: SessionAlert[];
  completedMobileSessions: Record<string, boolean>;
  resetSessionAlertBaseline: () => void;
  clearSessionAlerts: () => void;
  markMobileSessionSeen: (sessionId: string) => void;

  bootstrapFromStorage: () => Promise<void>;
  pairWithUri: (rawUri: string) => Promise<void>;
  switchActiveHost: (hostId: string) => void;
  retryConnection: () => void;
  handleAppForeground: () => void;
  upsertSessionSummary: (session: TerminalSessionSummary) => void;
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
  loadHistoryForAgent: (agentId: string, force?: boolean) => Promise<void>;
  loadUsageAnalytics: (query: UsageQuery, force?: boolean) => Promise<void>;
  updateUiPrefs: (
    patch: Partial<
      Pick<
        MobileAppState,
        'themeMode' | 'terminalTheme' | 'agentChatView' | 'defaultFontSize' | 'predictiveEchoEnabled' | 'appLockEnabled' | 'sessionAlertsEnabled' | 'nativeSessionAlerts'
      >
    >,
  ) => Promise<void>;
}

let activeSocket: WebSocket | null = null;
let activeSessionKey: Uint8Array | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;
const pendingRpcs = new Map<string, PendingRpc>();
const ptyListeners = new Map<string, Set<PtyChunkListener>>();
const inflightHistory = new Map<string, Promise<void>>();
const lastHistoryFetchAt = new Map<string, number>();
const lastUsageFetchAt = new Map<string, number>();
type UsageFetchOutcome =
  | { ok: true; analytics: UsageAnalyticsOverview }
  | { ok: false; error: string };
const inflightUsage = new Map<string, Promise<UsageFetchOutcome>>();
let usageRequestSeq = 0;
let reconnectAttempts = 0;


function sameHistoryEntry(a: HistoricalSessionEntry, b: HistoricalSessionEntry): boolean {
  return (
    a.agentId === b.agentId &&
    a.resumeId === b.resumeId &&
    a.title === b.title &&
    a.cwd === b.cwd &&
    a.updatedAt === b.updatedAt &&
    a.externallyActive === b.externallyActive &&
    a.observationId === b.observationId &&
    a.observationBlock === b.observationBlock &&
    a.agentActivity?.state === b.agentActivity?.state &&
    a.agentActivity?.observedAt === b.agentActivity?.observedAt
  );
}

function sameHistoryList(
  prev: readonly HistoricalSessionEntry[] | undefined,
  next: readonly HistoricalSessionEntry[],
): boolean {
  if (!prev || prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i++) {
    if (!sameHistoryEntry(prev[i]!, next[i]!)) return false;
  }
  return true;
}

function isValidThemeMode(value: unknown): value is AppThemeMode {
  return value === 'system' || value === 'light' || value === 'dark';
}

function isValidTerminalTheme(value: unknown): value is TerminalPreference {
  return (
    value === 'auto' ||
    value === 'ghostty_dark' ||
    value === 'tokyo_night' ||
    value === 'catppuccin' ||
    value === 'clean_light' ||
    value === 'solarized_light'
  );
}

export const useAgentMobileStore = create<MobileAppState>((set, get) => {
  let claiming = false;
  let channel: { channelId: string; seq: number } | undefined;
  const alertGate = new SessionAlertGate();
  const agentAlertGates = new Map<string, SessionAlertGate>();
  const getAgentAlertGate = (agentId: string) => {
    let gate = agentAlertGates.get(agentId);
    if (!gate) {
      gate = new SessionAlertGate();
      agentAlertGates.set(agentId, gate);
    }
    return gate;
  };
  let pendingFailureTimer: ReturnType<typeof setTimeout> | undefined;
  let handshakeTimer: ReturnType<typeof setTimeout> | undefined;
  let pongTimer: ReturnType<typeof setTimeout> | undefined;
  let pingNonce = 0;
  let outstandingPing: number | undefined;
  let authDenials = 0;
  let retryPaused = false;
  function probeRelay(ws: WebSocket) {
    if (activeSocket !== ws || ws.readyState !== WebSocket.OPEN || !get().relayConnected ||
        AppState.currentState !== 'active') return;
    if (outstandingPing !== undefined) return;
    const ts = ++pingNonce;
    outstandingPing = ts;
    pongTimer = setTimeout(() => {
      if (activeSocket !== ws || outstandingPing !== ts) return;
      if (AppState.currentState !== 'active') { outstandingPing = undefined; return; }
      connectActiveHostSocket();
    }, 5000);
    try { ws.send(JSON.stringify({ type: 'relay.ping', ts })); }
    catch { connectActiveHostSocket(); }
  }
  let hostProbe: { socket: WebSocket; scope: object } | undefined;
  let missedHostProbes = 0;
  let probeTick = 0;
  function probeHost(ws: WebSocket, foreground = false) {
    const scope = channel;
    if (!scope || !get().hostOnline || AppState.currentState !== 'active') return;
    if (hostProbe?.socket === ws && hostProbe.scope === scope) return;
    const probe = { socket: ws, scope };
    hostProbe = probe;
    const t0 = Date.now();
    get().callRpc('host.ping', { clientSentAt: t0 }).then(() => {
      if (activeSocket !== ws || channel !== scope) return;
      missedHostProbes = 0;
      const nextRtt = Date.now() - t0;
      set(s => (s.rttMs === nextRtt && !foreground ? s : { rttMs: nextRtt, hostEpoch: s.hostEpoch + (foreground ? 1 : 0) }));
    }).catch(() => {
      if (activeSocket !== ws || channel !== scope || AppState.currentState !== 'active') return;
      if (++missedHostProbes >= 2 || foreground) connectActiveHostSocket();
    }).finally(() => { if (hostProbe === probe) hostProbe = undefined; });
  }
  function retryProfile() {
    retryPaused = false;
    authDenials = 0;
    reconnectAttempts = 0;
  }

  let readyAt = 0;
  function addSessionAlerts(alerts: SessionAlert[]) {
    if (!get().sessionAlertsEnabled || !alerts.length) return;
    set(s => ({ sessionAlerts: [...alerts].reverse().concat(s.sessionAlerts).slice(0, 20) }));
  }

  function resetHostView() {
    retryProfile();
    clearTimeout(pendingFailureTimer);
    pendingFailureTimer = undefined;
    alertGate.reset();
    for (const gate of agentAlertGates.values()) gate.reset();
    inflightHistory.clear();
    lastHistoryFetchAt.clear();
    lastUsageFetchAt.clear();
    inflightUsage.clear();
    return {
      snapshot: null, openedSessionId: null, lastConnectionError: null,
      historyByAgent: {}, historyLoadingByAgent: {}, historyLoadedByAgent: {},
      queuedPrompts: {}, pendingEchoText: null, completedMobileSessions: {},
      simPaneOpen: false, selectedSimDeviceId: null, latestSimFrame: null, recentSimActions: [],
      usageAnalytics: null, usageError: undefined, usageAnalyticsCache: {}, usageAnalyticsLoading: false,
      activeTab: { kind: 'agent', agentId: ALL_AGENTS_ID } as const,
    };
  }

  function clearConnectionTimers() {
    clearTimeout(handshakeTimer);
    clearTimeout(pongTimer);
    outstandingPing = undefined;
    missedHostProbes = 0;
    probeTick = 0;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
  }

  function rejectAllPendingRpcs(reason: string) {
    for (const [, waiter] of pendingRpcs) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error(reason));
    }
    pendingRpcs.clear();
  }

  function connectActiveHostSocket(prepared?: WebSocket) {
    clearConnectionTimers();
    rejectAllPendingRpcs('连接已切换');
    channel = undefined;
    set({ hostOnline: false, relayConnected: false, rttMs: null });

    if (activeSocket) {
      const oldSocket = activeSocket;
      activeSocket = null;
      try {
        oldSocket.close(1000, 'switch_host');
      } catch {
        // ignore close error
      }
    }

    const { pairedHosts, activeHostId } = get();
    const profile = pairedHosts.find((h) => h.hostId === activeHostId);
    if (!profile) {
      activeSessionKey = null;
      set({ relayConnected: false, hostOnline: false, snapshot: null });
      return;
    }

    let ep: ReturnType<typeof normalizeRelayEndpoints>;
    try {
      activeSessionKey = deriveSessionKey(
        profile.mobilePrivKey,
        profile.hostPubKey,
        profile.hostId,
        profile.mobileId,
      );
      ep = normalizeRelayEndpoints(profile.relayEndpoint);
      assertMobileRelayTransport(ep, Platform.OS);
    } catch (err) {
      set({
        lastConnectionError: err instanceof Error ? err.message : '连接配置异常',
        relayConnected: false,
        hostOnline: false,
      });
      return;
    }

    let ws: WebSocket;
    try {
      ws = openMobileSocket(`${ep.wsBase}/ws/mobile/${profile.hostId}`, prepared);
    } catch (err) {
      set({
        lastConnectionError: err instanceof Error ? err.message : '无法建立连接',
      });
      reconnectTimer = setTimeout(() => connectActiveHostSocket(), 2500);
      return;
    }
    activeSocket = ws;
    handshakeTimer = setTimeout(() => {
      if (activeSocket !== ws || get().relayConnected) return;
      if (AppState.currentState === 'active') connectActiveHostSocket();
    }, 10_000);

    ws.onerror = () => {
      if (activeSocket !== ws) return;
      const mode = classifyRelayEndpoint(profile.relayEndpoint).mode;
      set({
        lastConnectionError:
          mode === 'lan'
            ? '无法连接局域网中继，请确认手机与电脑在同一 Wi-Fi 并允许本地网络访问。'
            : '连接暂时不可用，请检查网络。',
      });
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
              else waiter.reject(Object.assign(new Error(frame.error?.message ?? 'RPC 调用失败'), { code: frame.error?.code }));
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
        clearConnectionTimers();
        retryProfile();
        set({ relayConnected: true, lastConnectionError: null });
        pingTimer = setInterval(() => {
          probeRelay(ws);
          if (++probeTick % 2 === 0) probeHost(ws);
        }, 8000);
        probeRelay(ws);
      } else if (ctrl.type === 'relay.pong') {
        if (ctrl.ts === outstandingPing) {
          clearTimeout(pongTimer);
          outstandingPing = undefined;
        }
        return;
      } else if (ctrl.type === 'host.presence') {
        if (!ctrl.online) {
          channel = undefined;
          rejectAllPendingRpcs('电脑暂时未连接');
          set({ hostOnline: false, rttMs: null, pendingEchoText: null });
        }
      } else if (ctrl.type === 'device.revoked') {
        clearConnectionTimers();
        const remaining = get().pairedHosts.filter((h) => h.hostId !== profile.hostId);
        SecureStore.setItemAsync(SECURE_HOSTS_KEY, JSON.stringify(remaining)).catch(() => {});
        set({
          pairedHosts: remaining,
          activeHostId: remaining[0]?.hostId ?? null,
          ...resetHostView(),
        });
        connectActiveHostSocket();
      }
    };

    ws.onclose = (event) => {
      if (activeSocket !== ws) return;
      activeSocket = null;
      channel = undefined;
      clearConnectionTimers();
      set({ relayConnected: false, hostOnline: false, rttMs: null, pendingEchoText: null });
      rejectAllPendingRpcs('连接已断开');
      if (event.code === 1013 && event.reason === 'host_not_ready') {
        set({ lastConnectionError: '电脑尚未连接到中继，请检查电脑上的宿主是否在线，手机会自动重试。' });
      }
      const denied = event.code === 1008 && event.reason === 'mobile_unauthorized';
      authDenials = denied ? authDenials + 1 : 0;
      if (authDenials >= 2) {
        retryPaused = true;
        set({ lastConnectionError: '电脑不再授权此配对。确认授权后可手动重试。' });
        return;
      }
      if (retryPaused) return;
      if (AppState.currentState !== 'active') return;
      const delayMs = Math.min(4500, 600 * Math.pow(2, reconnectAttempts)) + Math.floor(Math.random() * 260);
      reconnectAttempts = Math.min(reconnectAttempts + 1, 3);
      reconnectTimer = setTimeout(() => connectActiveHostSocket(), delayMs);
    };
    authenticateMobileSocket(ws, profile, () => activeSocket === ws);
  }

  function applySnapshot(snap: HostSystemSnapshot) {
    const curTab = get().activeTab;
    const enabledAgents = snap.agents.filter((a: AgentProfileConfig) => a.enabledInTabBar);
    let nextTab = curTab;
    if (
      curTab.kind === 'agent' &&
      curTab.agentId !== ALL_AGENTS_ID &&
      !enabledAgents.some((a: AgentProfileConfig) => a.id === curTab.agentId)
    ) {
      nextTab = { kind: 'agent', agentId: ALL_AGENTS_ID };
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
    if (chunk.echoAckId && get().pendingEchoText !== null) {
      set({ pendingEchoText: null });
    }
    const setForSession = ptyListeners.get(chunk.sessionId);
    if (setForSession) {
      for (const fn of setForSession) fn(chunk);
    }
  }

  function handleHostPushEvent(frame: Extract<ReturnType<typeof peerPayloadSchema.parse>, { kind: 'rpc.evt' }>) {
    if (frame.event === 'host.ready') {
      channel = { channelId: frame.data.channelId, seq: 0 };
      readyAt = Date.now();
      alertGate.reset();
      for (const gate of agentAlertGates.values()) gate.reset();
      rejectAllPendingRpcs('电脑连接已更新');
      set(s => ({ hostOnline: true, hostEpoch: s.hostEpoch + 1, lastConnectionError: null }));
      const pingT0 = Date.now();
      get()
        .callRpc('host.ping', { clientSentAt: pingT0 })
        .then(() => set({ rttMs: Date.now() - pingT0 }))
        .catch(() => {});
      if (get().simPaneOpen) get().setSimPaneOpen(true);
      const curTab = get().activeTab;
      if (!get().openedSessionId && curTab.kind === 'agent' && curTab.agentId) {
        if (curTab.agentId === ALL_AGENTS_ID) {
          const snapAgents = get().snapshot?.agents ?? [];
          for (const a of snapAgents) {
            if (a.enabledInTabBar && a.supportsResumeHistory) void get().loadHistoryForAgent(a.id, true);
          }
        } else {
          void get().loadHistoryForAgent(curTab.agentId, true);
        }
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
    if (frame.event === 'session.agentFailure') {
      const host = get().activeHostId;
      if (host && get().hostOnline && frame.data.channelId === channel?.channelId && Date.now() - readyAt > 1500) {
        const alert: SessionAlert = {
          id: host + ':' + frame.data.eventId,
          kind: 'interrupted',
          source: 'mobile',
          createdAt: Date.now(),
        };
        // Give the paired session.statusChanged (with exact sessionId + exitCode) 350ms to emit a located alert first.
        clearTimeout(pendingFailureTimer);
        pendingFailureTimer = setTimeout(() => {
          pendingFailureTimer = undefined;
          if (alertGate.accept(alert)) addSessionAlerts([alert]);
        }, 350);
      }
      return;
    }
    if (frame.event === 'session.statusChanged') {
      const { sessionId, status, pendingApproval, lastLinePreview, memoryRssMb, exitCode } = frame.data;
      const snap = get().snapshot;
      const prevSession = snap?.sessions.find((s) => s.sessionId === sessionId);
      if (snap && prevSession) {
        const nextExit = exitCode !== undefined ? exitCode : prevSession.exitCode;
        const nextRss = memoryRssMb ?? prevSession.memoryRssMb;
        const unchanged =
          prevSession.status === status &&
          prevSession.lastLinePreview === lastLinePreview &&
          prevSession.memoryRssMb === nextRss &&
          prevSession.exitCode === nextExit &&
          prevSession.pendingApproval?.summary === pendingApproval?.summary &&
          (prevSession.pendingApproval?.quickActions.length ?? 0) === (pendingApproval?.quickActions.length ?? 0);
        if (!unchanged) {
          const nextSessions = snap.sessions.map((s) =>
            s.sessionId === sessionId
              ? {
                  ...s,
                  status,
                  pendingApproval,
                  lastLinePreview,
                  memoryRssMb: nextRss,
                  ...(exitCode !== undefined ? { exitCode } : {}),
                }
              : s,
          );
          set({ snapshot: { ...snap, sessions: nextSessions } });
        }
      }
      const host = get().activeHostId;
      if (prevSession && host && get().hostOnline && Date.now() - readyAt > 1500) {
        const alert = evaluateMobileSessionAlert({
          hostId: host,
          agentId: prevSession.agentId,
          sessionId,
          title: prevSession.title,
          prevStatus: prevSession.status,
          nextStatus: status,
          hasPendingApproval: Boolean(pendingApproval),
          exitCode: exitCode ?? prevSession.exitCode,
        });
        if (alert) {
          if (alert.kind === 'interrupted') {
            clearTimeout(pendingFailureTimer);
            pendingFailureTimer = undefined;
          }
          if (alert.kind === 'completed' && get().openedSessionId !== sessionId) {
            set((st) => ({ completedMobileSessions: { ...st.completedMobileSessions, [sessionId]: true } }));
          }
          if (alertGate.accept(alert)) addSessionAlerts([alert]);
        }
      }
      if (status === 'working' && get().completedMobileSessions[sessionId]) {
        set((st) => {
          const next = { ...st.completedMobileSessions };
          delete next[sessionId];
          return { completedMobileSessions: next };
        });
      }
      if (status === 'idle') {
        const q = get().queuedPrompts[sessionId] ?? EMPTY_PROMPT_QUEUE;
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
      if (get().simPaneOpen && get().selectedSimDeviceId === frame.data.deviceId) {
        set({ latestSimFrame: frame.data });
      }
      return;
    }
    if (frame.event === 'sim.aiAction') {
      set((s) => ({
        recentSimActions: [frame.data, ...s.recentSimActions].slice(0, 6),
      }));
      setTimeout(
        () =>
          set((s) => ({
            recentSimActions: s.recentSimActions.filter((a) => a.actionId !== frame.data.actionId),
          })),
        2200,
      );
      return;
    }
    if (frame.event === 'pipeline.updated') {
      const snap = get().snapshot;
      if (snap) {
        const others = snap.activePipelines.filter((p: PipelineRunState) => p.runId !== frame.data.runId);
        set({ snapshot: { ...snap, activePipelines: [frame.data, ...others] } });
      }
      return;
    }
    if (frame.event === 'transport.rebindRequired') {
      retryPaused = true;
      clearConnectionTimers();
      const old = activeSocket;
      activeSocket = null;
      channel = undefined;
      try { old?.close(1000, 'rebind_required'); } catch { /* ignore */ }
      rejectAllPendingRpcs('电脑已更换连接方式');
      set({
        relayConnected: false,
        hostOnline: false,
        rttMs: null,
        snapshot: null,
        lastConnectionError: '电脑已更换连接方式，请重新扫描电脑上的新二维码。',
      });
    }
  }

  return {
    initialized: false,
    pairedHosts: [],
    activeHostId: null,
    relayConnected: false,
    hostOnline: false,
    hostEpoch: 0,
    rttMs: null,
    lastConnectionError: null,
    snapshot: null,
    historyByAgent: {},
    historyLoadingByAgent: {},
    historyLoadedByAgent: {},
    usageAnalytics: null,
    usageAnalyticsCache: {},
    usageAnalyticsLoading: false,

    activeTab: { kind: 'agent', agentId: ALL_AGENTS_ID },
    openedSessionId: null,
    queuedPrompts: {},
    pendingEchoText: null,

    simPaneOpen: false,
    simPaneLayout: 'split',
    simTouchEnabled: false,
    selectedSimDeviceId: null,
    latestSimFrame: null,
    recentSimActions: [],

    themeMode: 'system',
    terminalTheme: 'auto',
    agentChatView: false,
    defaultFontSize: 12.5,
    predictiveEchoEnabled: true,
    appLockEnabled: false,
    sessionAlertsEnabled: true,
    nativeSessionAlerts: false,
    nativeSessionAlertsConfigured: false,
    sessionAlerts: [],
    completedMobileSessions: {},
    resetSessionAlertBaseline: () => {
      alertGate.reset();
      for (const gate of agentAlertGates.values()) gate.reset();
    },
    clearSessionAlerts: () => set({ sessionAlerts: [] }),
    markMobileSessionSeen: (sessionId: string) => {
      if (!get().completedMobileSessions[sessionId]) return;
      set((st) => {
        const next = { ...st.completedMobileSessions };
        delete next[sessionId];
        return { completedMobileSessions: next };
      });
    },

    bootstrapFromStorage: async () => {
      try {
        const rawHosts = await SecureStore.getItemAsync(SECURE_HOSTS_KEY);
        const saved = rawHosts ? JSON.parse(rawHosts) : [];
        const hosts: PairedHostProfile[] = Array.isArray(saved)
          ? saved.filter(h => typeof h?.relayEndpoint === 'string' && typeof h?.hostId === 'string')
            .map(h => ({ ...h, relayEndpoint: migrateRelayEndpoint(h.relayEndpoint) }))
          : [];
        if (hosts.some((h, i) => h.relayEndpoint !== saved[i]?.relayEndpoint) && hosts.length === saved.length) {
          await SecureStore.setItemAsync(SECURE_HOSTS_KEY, JSON.stringify(hosts)).catch(() => {});
        }
        const rawPrefs = await SecureStore.getItemAsync(SECURE_PREFS_KEY);
        const prefs = rawPrefs ? (JSON.parse(rawPrefs) as Record<string, unknown>) : {};
        set({
          initialized: true,
          pairedHosts: hosts,
          activeHostId: hosts[0]?.hostId ?? null,
          themeMode: isValidThemeMode(prefs.themeMode) ? prefs.themeMode : 'system',
          agentChatView: prefs.agentChatView === true,
          terminalTheme: isValidTerminalTheme(prefs.terminalTheme) ? prefs.terminalTheme : 'auto',
          defaultFontSize: typeof prefs.defaultFontSize === 'number' ? prefs.defaultFontSize : 12.5,
          predictiveEchoEnabled:
            typeof prefs.predictiveEchoEnabled === 'boolean' ? prefs.predictiveEchoEnabled : true,
          appLockEnabled: typeof prefs.appLockEnabled === 'boolean' ? prefs.appLockEnabled : false,
          sessionAlertsEnabled: prefs.sessionAlertsEnabled !== false,
          nativeSessionAlerts: prefs.nativeSessionAlerts === true,
          nativeSessionAlertsConfigured: typeof prefs.nativeSessionAlerts === 'boolean',
        });
        if (hosts[0]) connectActiveHostSocket();
      } catch {
        set({ initialized: true });
      }
    },

    pairWithUri: async (rawUri: string) => {
      if (claiming) throw new Error('正在配对');
      claiming = true;
      let prepared: WebSocket | undefined;
      try {
        // Check keychain access before consuming a single-use code on the host.
        try {
          await SecureStore.getItemAsync(SECURE_HOSTS_KEY);
        } catch {
          throw new Error('无法访问设备密钥，请解锁手机后重试');
        }
        const name = Device.deviceName || Device.modelName || 'Agent Mobile';
        assertMobileRelayTransport(readPairingCode(rawUri).endpoint, Platform.OS);
        prepared = preparePairingSocket(rawUri);
        const profile = await claimHost(rawUri, name, getRandomBytes);
        const hosts = [profile, ...get().pairedHosts.filter(h => h.hostId !== profile.hostId)];
        try {
          await SecureStore.setItemAsync(SECURE_HOSTS_KEY, JSON.stringify(hosts));
        } catch {
          throw new Error('未能保存设备，请解锁手机后重新配对');
        }
        set({ pairedHosts: hosts, activeHostId: profile.hostId, ...resetHostView() });
        connectActiveHostSocket(prepared);
      } finally {
        if (prepared && prepared !== activeSocket) {
          try { prepared.close(); } catch { /* already disconnected */ }
        }
        claiming = false;
      }
    },

    switchActiveHost: (hostId: string) => {
      if (get().activeHostId === hostId || !get().pairedHosts.some(h => h.hostId === hostId)) return;
      set({ activeHostId: hostId, ...resetHostView() });
      connectActiveHostSocket();
    },

    retryConnection: () => {
      retryProfile();
      connectActiveHostSocket();
    },

    upsertSessionSummary: (session) => {
      set((st) => {
        if (!st.snapshot) return st;
        const others = st.snapshot.sessions.filter((s) => s.sessionId !== session.sessionId);
        return {
          snapshot: {
            ...st.snapshot,
            sessions: [session, ...others],
          },
        };
      });
    },

    handleAppForeground: () => {
      const { activeHostId, pairedHosts, relayConnected } = get();
      if (retryPaused || !activeHostId || !pairedHosts.some(h => h.hostId === activeHostId)) return;
      const ws = activeSocket;
      if (!ws || ws.readyState !== WebSocket.OPEN || !relayConnected) {
        connectActiveHostSocket();
        return;
      }
      // A suspended phone may retain an OPEN flag after losing the path.
      clearTimeout(pongTimer);
      outstandingPing = undefined;
      probeRelay(ws);
      probeHost(ws, true);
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
        ...resetHostView(),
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
      if (sessionId && get().completedMobileSessions[sessionId]) {
        const next = { ...get().completedMobileSessions };
        delete next[sessionId];
        set({ openedSessionId: sessionId, pendingEchoText: null, completedMobileSessions: next });
        return;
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
        const timer = setTimeout(
          () => {
            pendingRpcs.delete(id);
            reject(new Error(`请求超时: ${method}`));
          },
          rpcTimeoutMs(method),
        );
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
          reject(new Error('发送失败，请检查网络或内容大小'));
        }
      });
    },

    subscribePtyListener: (sessionId, listener) => {
      const setForSession = ptyListeners.get(sessionId) ?? new Set<PtyChunkListener>();
      setForSession.add(listener);
      ptyListeners.set(sessionId, setForSession);
      return () => {
        setForSession.delete(listener);
        if (!setForSession.size) ptyListeners.delete(sessionId);
      };
    },

    enqueuePromptForSession: (sessionId, promptText) => {
      const trimmed = promptText.trim();
      if (!trimmed) return;
      set((s) => ({
        queuedPrompts: {
          ...s.queuedPrompts,
          [sessionId]: [...(s.queuedPrompts[sessionId] ?? EMPTY_PROMPT_QUEUE), trimmed],
        },
      }));
    },

    removeQueuedPrompt: (sessionId, index) => {
      set((s) => ({
        queuedPrompts: {
          ...s.queuedPrompts,
          [sessionId]: (s.queuedPrompts[sessionId] ?? EMPTY_PROMPT_QUEUE).filter((_, i) => i !== index),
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

    loadHistoryForAgent: async (agentId, force = false) => {
      if (!agentId || agentId === ALL_AGENTS_ID) return;
      const existing = inflightHistory.get(agentId);
      if (existing) return existing;
      const lastAt = lastHistoryFetchAt.get(agentId) ?? 0;
      if (!force && get().historyLoadedByAgent[agentId] && Date.now() - lastAt < 3000) {
        return;
      }

      const pollingHost = get().activeHostId;
      const pollingChannel = channel;
      const showLoading = !get().historyLoadedByAgent[agentId];
      const task = (async () => {
        if (showLoading) {
          set((s) => (s.historyLoadingByAgent[agentId] ? s : {
            historyLoadingByAgent: { ...s.historyLoadingByAgent, [agentId]: true },
          }));
        }
        try {
          const res = await get().callRpc<{ history: HistoricalSessionEntry[] }>('session.listByAgent', {
            agentId,
            includeHistory: true,
          });
          if (pollingHost !== get().activeHostId || pollingChannel !== channel) return;
          lastHistoryFetchAt.set(agentId, Date.now());
          const nextList = Array.isArray(res.history) ? res.history.flatMap(row => {
            const parsed = historicalSessionEntrySchema.safeParse(row);
            return parsed.success ? [parsed.data] : [];
          }) : EMPTY_HISTORY_LIST;
          if ((agentId === 'claude' || agentId === 'codex' || agentId === 'agy') && pollingHost && pollingChannel) {
            addSessionAlerts(
              getAgentAlertGate(agentId).ingest(`${pollingHost}/${pollingChannel.channelId}/${agentId}`, nextList),
            );
          }
          const state = get();
          const alreadyLoaded = Boolean(state.historyLoadedByAgent[agentId]);
          const listUnchanged = sameHistoryList(state.historyByAgent[agentId], nextList);
          if (!listUnchanged || !alreadyLoaded) {
            set((s) => ({
              historyByAgent: listUnchanged ? s.historyByAgent : { ...s.historyByAgent, [agentId]: nextList },
              historyLoadedByAgent: alreadyLoaded ? s.historyLoadedByAgent : { ...s.historyLoadedByAgent, [agentId]: true },
            }));
          }
        } catch {
          // Preserve resumable history, but never keep stale AGY observation grants.
          if (agentId === 'agy' && pollingHost === get().activeHostId && pollingChannel === channel) {
            const currentAgy = get().historyByAgent.agy ?? EMPTY_HISTORY_LIST;
            if (currentAgy.some(h => h.externallyActive)) {
              set(s => ({
                historyByAgent: { ...s.historyByAgent, agy: (s.historyByAgent.agy ?? []).filter(h => !h.externallyActive) },
              }));
            }
          }
        } finally {
          inflightHistory.delete(agentId);
          if (get().historyLoadingByAgent[agentId]) {
            set((s) => ({
              historyLoadingByAgent: { ...s.historyLoadingByAgent, [agentId]: false },
            }));
          }
        }
      })();
      inflightHistory.set(agentId, task);
      return task;
    },

    loadUsageAnalytics: async (rawQuery, force = false) => {
      const host = get().activeHostId;
      const query = normalizeUsageQuery(rawQuery);
      const key = JSON.stringify([host, query]);
      const seq = ++usageRequestSeq;
      const cached = get().usageAnalyticsCache[key];
      const fresh = cached && Date.now() - (lastUsageFetchAt.get(key) ?? 0) < 15_000;
      set({ usageAnalytics: cached ?? null, usageError: undefined, usageAnalyticsLoading: !fresh || force });
      if (fresh && !force) return;
      let request = force ? undefined : inflightUsage.get(key);
      if (!request) {
        request = fetchUsageAnalytics(query, get().callRpc)
          .then<UsageFetchOutcome, UsageFetchOutcome>(
            (analytics) => ({ ok: true, analytics }),
            (err) => ({ ok: false, error: formatUsageQueryError(err, query) }),
          )
          .finally(() => {
            if (inflightUsage.get(key) === request) inflightUsage.delete(key);
          });
        inflightUsage.set(key, request);
      }
      const outcome = await request;
      if (seq !== usageRequestSeq || get().activeHostId !== host) return;
      if (!outcome.ok) {
        set({ usageError: outcome.error, usageAnalyticsLoading: false });
        return;
      }
      const cache = { ...get().usageAnalyticsCache, [key]: outcome.analytics };
      lastUsageFetchAt.set(key, Date.now());
      for (const old of Object.keys(cache).slice(0, -12)) {
        delete cache[old];
        lastUsageFetchAt.delete(old);
      }
      set({ usageAnalyticsCache: cache, usageAnalytics: outcome.analytics, usageError: undefined, usageAnalyticsLoading: false });
    },

    updateUiPrefs: async (patch) => {
      const nextPatch =
        'nativeSessionAlerts' in patch
          ? { ...patch, nativeSessionAlertsConfigured: true }
          : patch;
      const st = { ...get(), ...nextPatch };
      set(nextPatch);
      try {
        await SecureStore.setItemAsync(
          SECURE_PREFS_KEY,
          JSON.stringify({
            themeMode: st.themeMode,
            agentChatView: st.agentChatView,
            terminalTheme: st.terminalTheme,
            defaultFontSize: st.defaultFontSize,
            predictiveEchoEnabled: st.predictiveEchoEnabled,
            appLockEnabled: st.appLockEnabled,
            sessionAlertsEnabled: st.sessionAlertsEnabled,
            nativeSessionAlerts: st.nativeSessionAlerts,
          }),
        );
      } catch {
        // keep in-memory state if keychain temporarily unavailable
      }
    },
  };
});
