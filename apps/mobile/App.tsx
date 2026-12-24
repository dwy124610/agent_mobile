import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  Keyboard,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { authenticateAsync } from 'expo-local-authentication';
import * as SystemUI from 'expo-system-ui';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  FadeIn,
  ReduceMotion,
  SlideInRight,
  ZoomIn,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';
import { classifyRelayEndpoint, type TerminalSessionSummary } from '@agent-mobile/protocol';
import { AgentSessionsScreen } from './src/components/AgentSessionsScreen';
import { AppIcon } from './src/components/AppIcons';
import { SessionAlertSurface } from './src/components/SessionAlerts';
import { ChoiceSheet } from './src/components/ChoiceSheet';
import type { SessionSectionKey } from './src/components/CollapsibleSessionSection';
import { DesktopObservationScreen } from './src/components/DesktopObservationScreen';
import { ConfigScreen } from './src/components/ConfigScreen';
import { ErrorBoundary } from './src/components/ErrorBoundary';
import {
  GitDiffReviewModal,
  HandoffModal,
  SkillExtractModal,
} from './src/components/HandoffAndSkillModals';
import { ModelRoutingScreen } from './src/components/ModelRoutingScreen';
import { PipelineScreen } from './src/components/PipelineScreen';
import { SnippetManagerScreen } from './src/components/SnippetManagerScreen';
import { PairingScreen } from './src/components/PairingScreen';
import { QuotaAccountsScreen } from './src/components/QuotaAccountsScreen';
import { ShellSessionsScreen } from './src/components/ShellSessionsScreen';
import { TerminalWorkspaceScreen } from './src/components/TerminalWorkspaceScreen';
import { PressableScale, PulseDot } from './src/components/motion';
import { useStableSafeAreaInsets } from './src/layoutHooks';
import { DURATION, EASE, enterUp, haptic } from './src/motion';
import type { SessionAlert } from './src/sessionAlerts';
import { ALL_AGENTS_ID, summarizeAttentionCounts } from './src/sessionStatus';
import { useAgentMobileStore } from './src/store';
import {
  RADIUS,
  SPACING,
  TYPOGRAPHY,
  ThemeProvider,
  cardElevation,
  useAppReducedMotion,
  useAppTheme,
  type UiColors,
} from './src/theme';

const tabs = [
  { kind: 'agent', icon: 'sessions', label: '会话' },
  { kind: 'shell', icon: 'terminal', label: '终端' },
  { kind: 'quota', icon: 'quota', label: '额度' },
  { kind: 'config', icon: 'settings', label: '设置' },
] as const;

type TabKind = (typeof tabs)[number]['kind'];

const TabButton = React.memo(function TabButton({
  tab,
  selected,
  waiting,
  badgeColor,
  ui,
  styles,
  onPress,
}: {
  tab: (typeof tabs)[number];
  selected: boolean;
  waiting: number;
  badgeColor?: string;
  ui: UiColors;
  styles: ReturnType<typeof createStyles>;
  onPress: () => void;
}) {
  const reduced = useAppReducedMotion();
  const progress = useSharedValue(selected ? 1 : 0);

  useEffect(() => {
    const target = selected ? 1 : 0;
    progress.value = reduced
      ? target
      : withTiming(target, { duration: DURATION.micro, easing: EASE.standard });
  }, [selected, reduced, progress]);

  const pillAnimStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      opacity: progress.value,
      transform: [{ scaleX: interpolate(progress.value, [0, 1], [0.92, 1]) }],
    };
  });

  const color = selected ? ui.accentText : ui.textMuted;

  return (
    <PressableScale
      accessibilityRole="tab"
      accessibilityState={{ selected }}
      accessibilityLabel={tab.label}
      testID={'tab-' + tab.kind}
      style={styles.tabItem}
      scaleTo={0.96}
      activeOpacity={0.86}
      onPress={onPress}
    >
      <View style={styles.tabContent}>
        <Animated.View
          pointerEvents="none"
          style={[
            styles.tabActivePill,
            { backgroundColor: ui.tabActiveBg, borderColor: ui.primaryBorder },
            pillAnimStyle,
          ]}
        />
        <View style={styles.tabIconWrap}>
          <AppIcon name={tab.icon} color={color} size={22} strokeWidth={selected ? 2.1 : 1.8} />
          {tab.kind === 'agent' && waiting > 0 && (
            <Animated.View
              entering={ZoomIn.duration(DURATION.fast)}
              style={[styles.waitingBadge, badgeColor ? { backgroundColor: badgeColor } : null]}
            >
              <Text style={styles.waitingBadgeText}>{waiting > 99 ? '99+' : waiting}</Text>
            </Animated.View>
          )}
        </View>
        <Text style={[styles.tabText, { color, fontWeight: selected ? '700' : '500' }]}>
          {tab.label}
        </Text>
      </View>
    </PressableScale>
  );
});

/**
 * Isolated host header subscribing directly to volatile connection/RTT fields
 * so heartbeat RTT pings never trigger screen-tree re-renders.
 */
const TopHostHeader = React.memo(function TopHostHeader({
  onOpenHostSwitcher,
}: {
  onOpenHostSwitcher: () => void;
}) {
  const { ui, isDark } = useAppTheme();
  const styles = useMemo(() => createStyles(ui), [ui]);
  const pairedHosts = useAgentMobileStore((s) => s.pairedHosts);
  const activeHostId = useAgentMobileStore((s) => s.activeHostId);
  const relayConnected = useAgentMobileStore((s) => s.relayConnected);
  const hostOnline = useAgentMobileStore((s) => s.hostOnline);
  const rttMs = useAgentMobileStore((s) => s.rttMs);
  const updateUiPrefs = useAgentMobileStore((s) => s.updateUiPrefs);

  const currentHost = pairedHosts.find((h) => h.hostId === activeHostId) ?? pairedHosts[0];
  if (!currentHost) return null;

  const statusTone =
    relayConnected && hostOnline
      ? { color: ui.success, bg: ui.successSoft, border: ui.successBorder }
      : relayConnected
        ? { color: ui.warning, bg: ui.warningSoft, border: ui.warningBorder }
        : { color: ui.danger, bg: ui.dangerSoft, border: ui.dangerBorder };
  const statusText =
    relayConnected && hostOnline
      ? rttMs
        ? `在线 ${rttMs}ms`
        : '在线'
      : relayConnected
        ? '等待主机'
        : '重连中';

  return (
    <View testID="scrolling-top-header" style={styles.topHeader}>
      <PressableScale
        accessibilityLabel="切换主机"
        style={styles.hostSelector}
        scaleTo={0.98}
        activeOpacity={0.8}
        onPress={() => {
          Keyboard.dismiss();
          onOpenHostSwitcher();
        }}
      >
        <PulseDot color={statusTone.color} size={7} active={relayConnected && hostOnline} />
        <Text style={styles.hostNameText} numberOfLines={1}>
          {currentHost.hostName}
        </Text>
        <AppIcon name="chevronDown" size={14} color={ui.textMuted} />
      </PressableScale>

      <View style={styles.headerRight}>
        <View
          style={[
            styles.statusBadge,
            { backgroundColor: statusTone.bg, borderColor: statusTone.border },
          ]}
        >
          <Text style={[styles.statusBadgeText, { color: statusTone.color }]}>{statusText}</Text>
        </View>
        <PressableScale
          style={styles.iconActionBtn}
          accessibilityLabel="切换主题"
          activeOpacity={0.78}
          haptic="light"
          onPress={() => {
            updateUiPrefs({ themeMode: isDark ? 'light' : 'dark' }).catch(() => {});
          }}
        >
          <AppIcon name={isDark ? 'sun' : 'moon'} size={17} color={ui.textSecondary} />
        </PressableScale>
      </View>
    </View>
  );
});

/**
 * Isolated bottom tab bar subscribing directly to attention counts so 5s background
 * history polls never re-render MainShell or active tab screens.
 */
const BottomTabBar = React.memo(function BottomTabBar({
  bottomInset,
  lastAgentRef,
}: {
  bottomInset: number;
  lastAgentRef: React.MutableRefObject<string>;
}) {
  const { ui } = useAppTheme();
  const styles = useMemo(() => createStyles(ui), [ui]);
  const activeTabKind = useAgentMobileStore((s) => s.activeTab.kind);
  const setActiveTab = useAgentMobileStore((s) => s.setActiveTab);
  const sessions = useAgentMobileStore((s) => s.snapshot?.sessions);
  const agents = useAgentMobileStore((s) => s.snapshot?.agents);
  const historyByAgent = useAgentMobileStore((s) => s.historyByAgent);
  const completedMobileSessions = useAgentMobileStore((s) => s.completedMobileSessions);
  const hostOnline = useAgentMobileStore((s) => s.hostOnline);

  const globalAttention = useMemo(
    () =>
      summarizeAttentionCounts(
        sessions ?? [],
        historyByAgent,
        completedMobileSessions,
        undefined,
        hostOnline,
      ),
    [sessions, historyByAgent, completedMobileSessions, hostOnline],
  );
  const waiting = globalAttention.total;
  const waitingBadgeColor =
    globalAttention.highest === 'interrupted'
      ? ui.danger
      : globalAttention.highest === 'waiting'
        ? ui.warning
        : globalAttention.highest === 'completed'
          ? ui.success
          : ui.warning;

  const bottomBarSafeStyle = useMemo(
    () => [
      styles.bottomBar,
      {
        paddingBottom:
          Platform.OS === 'ios'
            ? Math.max(8, bottomInset - 14)
            : Math.max(8, bottomInset),
      },
    ],
    [styles.bottomBar, bottomInset],
  );

  const handleTabPress = useCallback(
    (kind: TabKind) => {
      Keyboard.dismiss();
      if (activeTabKind !== kind) {
        haptic.selection();
      }
      if (kind !== 'agent') {
        setActiveTab({ kind });
        return;
      }
      const enabledAgents = (agents ?? [])
        .filter((a) => a.enabledInTabBar)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      const lastAgent = lastAgentRef.current;
      const nextId =
        lastAgent === ALL_AGENTS_ID || !lastAgent
          ? ALL_AGENTS_ID
          : enabledAgents.find((a) => a.id === lastAgent)?.id ?? ALL_AGENTS_ID;
      setActiveTab({ kind: 'agent', agentId: nextId });
    },
    [activeTabKind, setActiveTab, agents, lastAgentRef],
  );

  return (
    <View testID="main-bottom-tab-bar" style={bottomBarSafeStyle} accessibilityRole="tablist">
      {tabs.map((tab) => (
        <TabButton
          key={tab.kind}
          tab={tab}
          selected={activeTabKind === tab.kind}
          waiting={tab.kind === 'agent' ? waiting : 0}
          badgeColor={tab.kind === 'agent' ? waitingBadgeColor : undefined}
          ui={ui}
          styles={styles}
          onPress={() => handleTabPress(tab.kind)}
        />
      ))}
    </View>
  );
});

function MainShell() {
  const { ui, isDark } = useAppTheme();
  const insets = useStableSafeAreaInsets();
  const styles = useMemo(() => createStyles(ui), [ui]);
  const safeShellStyle = useMemo(
    () => [
      styles.root,
      {
        paddingTop: insets.top,
        paddingLeft: insets.left,
        paddingRight: insets.right,
      },
    ],
    [styles.root, insets.top, insets.left, insets.right],
  );
  const safeRootStyle = useMemo(
    () => [
      ...safeShellStyle,
      {
        paddingBottom: insets.bottom,
      },
    ],
    [safeShellStyle, insets.bottom],
  );

  const initialized = useAgentMobileStore((s) => s.initialized);
  const bootstrap = useAgentMobileStore((s) => s.bootstrapFromStorage);
  const pairedHosts = useAgentMobileStore((s) => s.pairedHosts);
  const activeHostId = useAgentMobileStore((s) => s.activeHostId);
  const switchActiveHost = useAgentMobileStore((s) => s.switchActiveHost);
  const retryConnection = useAgentMobileStore((s) => s.retryConnection);
  const handleAppForeground = useAgentMobileStore((s) => s.handleAppForeground);
  const relayConnected = useAgentMobileStore((s) => s.relayConnected);
  const lastConnectionError = useAgentMobileStore((s) => s.lastConnectionError);
  const hasSnapshot = useAgentMobileStore((s) => s.snapshot !== null);
  const snapshotAgents = useAgentMobileStore((s) => s.snapshot?.agents);
  const openedSession = useAgentMobileStore((s) =>
    s.openedSessionId ? s.snapshot?.sessions.find((item) => item.sessionId === s.openedSessionId) ?? null : null,
  );
  const activeTab = useAgentMobileStore((s) => s.activeTab);
  const setActiveTab = useAgentMobileStore((s) => s.setActiveTab);
  const openedSessionId = useAgentMobileStore((s) => s.openedSessionId);
  const openSessionWorkspace = useAgentMobileStore((s) => s.openSessionWorkspace);
  const lockEnabled = useAgentMobileStore((s) => s.appLockEnabled);

  const [unlocked, setUnlocked] = useState(false);
  const [authenticating, setAuthenticating] = useState(false);
  const lastAgentRef = useRef(ALL_AGENTS_ID);
  const [visitedTabs, setVisitedTabs] = useState<Record<TabKind, boolean>>({
    agent: true,
    shell: false,
    quota: false,
    config: false,
  });
  const [sessionSections, setSessionSections] = useState<Record<SessionSectionKey, boolean>>({
    phone: true,
    desktop: true,
    history: true,
  });
  const toggleSessionSection = useCallback((key: SessionSectionKey) => {
    setSessionSections((previous) => ({ ...previous, [key]: !previous[key] }));
  }, []);
  const [addingHost, setAddingHost] = useState(false);
  const [showHostSwitcher, setShowHostSwitcher] = useState(false);
  const openHostSwitcher = useCallback(() => setShowHostSwitcher(true), []);
  const openAddHost = useCallback(() => setAddingHost(true), []);
  const [observationTarget, setObservationTarget] = useState<{
    hostId: string;
    agentId: string;
    initialPane: string;
    paneIds: string[];
  } | null>(null);
  const closeObservation = useCallback(() => setObservationTarget(null), []);
  const observing = observationTarget !== null && observationTarget.hostId === activeHostId;
  const [editRoute, setEditRoute] = useState<
    | { hostId: string; kind: 'snippets' | 'modelRouting' }
    | { hostId: string; kind: 'pipeline'; cwd: string }
    | null
  >(null);
  const editing = editRoute?.hostId === activeHostId ? editRoute : null;
  const closeEdit = useCallback(() => setEditRoute(null), []);
  const openPipeline = useCallback(
    (cwd: string) => {
      if (activeHostId) setEditRoute({ hostId: activeHostId, kind: 'pipeline', cwd });
    },
    [activeHostId],
  );
  const openModelRouting = useCallback(() => {
    if (activeHostId) setEditRoute({ hostId: activeHostId, kind: 'modelRouting' });
  }, [activeHostId]);
  const manageSnippets = useCallback(() => {
    if (activeHostId) setEditRoute({ hostId: activeHostId, kind: 'snippets' });
  }, [activeHostId]);
  const [handoffTarget, setHandoffTarget] = useState<TerminalSessionSummary | null>(null);
  const [skillTarget, setSkillTarget] = useState<TerminalSessionSummary | null>(null);
  const [diffTarget, setDiffTarget] = useState<TerminalSessionSummary | null>(null);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    SystemUI.setBackgroundColorAsync(ui.bg).catch(() => {});
  }, [ui.bg]);

  useEffect(() => {
    let prev = AppState.currentState;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'background' && lockEnabled) {
        setUnlocked(false);
      }
      if (prev !== 'active' && next === 'active') {
        SystemUI.setBackgroundColorAsync(ui.bg).catch(() => {});
        handleAppForeground();
      }
      prev = next;
    });
    return () => subscription.remove();
  }, [lockEnabled, ui.bg, handleAppForeground]);

  useEffect(() => {
    if (activeTab.kind === 'agent') lastAgentRef.current = activeTab.agentId;
    setVisitedTabs((prev) => (prev[activeTab.kind] ? prev : { ...prev, [activeTab.kind]: true }));
  }, [activeTab]);

  useEffect(() => {
    setHandoffTarget(null);
    closeObservation();
    closeEdit();
    setSkillTarget(null);
    setDiffTarget(null);
    setVisitedTabs({ agent: true, shell: false, quota: false, config: false });
  }, [activeHostId, closeObservation, closeEdit]);

  useEffect(() => {
    if (Platform.OS !== 'android' || (lockEnabled && !unlocked)) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (addingHost && pairedHosts.length > 0) setAddingHost(false);
      else if (observing) closeObservation();
      else if (openedSessionId) openSessionWorkspace(null);
      else if (editing) closeEdit();
      else return false;
      return true;
    });
    return () => sub.remove();
  }, [
    addingHost,
    pairedHosts.length,
    lockEnabled,
    unlocked,
    observing,
    closeObservation,
    openedSessionId,
    openSessionWorkspace,
    editing,
    closeEdit,
  ]);

  const enabledAgents = useMemo(
    () => (snapshotAgents ?? []).filter((a) => a.enabledInTabBar).sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshotAgents],
  );

  const selectedAgentProfile = useMemo(
    () =>
      activeTab.kind === 'agent' && activeTab.agentId && activeTab.agentId !== ALL_AGENTS_ID
        ? enabledAgents.find((a) => a.id === activeTab.agentId) ?? null
        : null,
    [activeTab, enabledAgents],
  );

  const handleObserveExternal = useCallback(
    (agentId: string, initialPane: string, paneIds: string[]) => {
      if (activeHostId) setObservationTarget({ hostId: activeHostId, agentId, initialPane, paneIds });
    },
    [activeHostId],
  );

  const handleLocateAlert = useCallback(
    (alert: SessionAlert) => {
      Keyboard.dismiss();
      closeEdit();
      closeObservation();
      const targetAgentId = alert.agentId || enabledAgents[0]?.id || '';
      if (alert.source === 'mobile' && alert.sessionId) {
        if (targetAgentId) setActiveTab({ kind: 'agent', agentId: targetAgentId });
        setSessionSections((prev) => ({ ...prev, phone: true }));
        openSessionWorkspace(alert.sessionId);
        return;
      }
      if (targetAgentId) setActiveTab({ kind: 'agent', agentId: targetAgentId });
      setSessionSections((prev) => ({ ...prev, desktop: true }));
      if (alert.source === 'desktop' && alert.observationId && activeHostId) {
        const rows = useAgentMobileStore.getState().historyByAgent[targetAgentId] ?? [];
        const paneIds = rows.flatMap((row) => (row.externallyActive && row.observationId ? [row.observationId] : []));
        setObservationTarget({
          hostId: activeHostId,
          agentId: targetAgentId,
          initialPane: alert.observationId,
          paneIds: paneIds.includes(alert.observationId) ? paneIds : [alert.observationId],
        });
      }
    },
    [activeHostId, closeEdit, closeObservation, enabledAgents, openSessionWorkspace, setActiveTab],
  );

  /* Stable memoized element passed to screens so React.memo screens never re-render on RTT pings */
  const stableHeader = useMemo(
    () => <TopHostHeader onOpenHostSwitcher={openHostSwitcher} />,
    [openHostSwitcher],
  );

  if (!initialized) {
    return (
      <View style={[styles.root, styles.centered]}>
        <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
        <ActivityIndicator color={ui.primary} />
      </View>
    );
  }

  if (lockEnabled && !unlocked) {
    return (
      <View style={[safeRootStyle, styles.centered, { paddingHorizontal: SPACING.xl + insets.left }]}>
        <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
        <Animated.View entering={ZoomIn.duration(DURATION.modalEnter)} style={styles.lockCard}>
          <View style={styles.lockIconCircle}>
            <AppIcon name="lock" size={24} color={ui.primary} />
          </View>
          <Text style={[TYPOGRAPHY.pageTitle, { color: ui.text, marginTop: SPACING.md }]}>
            Agent Mobile
          </Text>
          <Text style={[TYPOGRAPHY.caption, { color: ui.textMuted, marginTop: SPACING.xs }]}>
            已启用系统安全验证
          </Text>
          <PressableScale
            style={styles.unlockBtn}
            disabled={authenticating}
            activeOpacity={0.86}
            onPress={async () => {
              setAuthenticating(true);
              try {
                const result = await authenticateAsync({
                  promptMessage: '解锁 Agent Mobile',
                  cancelLabel: '取消',
                });
                if (result.success) {
                  haptic.success();
                }
                setUnlocked(result.success);
              } catch {
                setUnlocked(false);
              } finally {
                setAuthenticating(false);
              }
            }}
          >
            <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.onPrimary }]}>
              {authenticating ? '验证中…' : '解锁进入'}
            </Text>
          </PressableScale>
        </Animated.View>
      </View>
    );
  }

  if (pairedHosts.length === 0 || addingHost) {
    return (
      <View style={safeRootStyle}>
        <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
        <PairingScreen
          onCancel={pairedHosts.length > 0 ? () => setAddingHost(false) : undefined}
        />
      </View>
    );
  }

  const currentHost = pairedHosts.find((h) => h.hostId === activeHostId) ?? pairedHosts[0]!;
  let currentTransport: ReturnType<typeof classifyRelayEndpoint> | null = null;
  try {
    currentTransport = classifyRelayEndpoint(currentHost.relayEndpoint);
  } catch {
    currentTransport = null;
  }

  const connectingView = (
    <ScrollView contentContainerStyle={{ flexGrow: 1 }} contentInsetAdjustmentBehavior="never">
      {stableHeader}
      <View style={styles.connectingWrap}>
        <Animated.View entering={enterUp(0)} style={styles.connectingCard}>
          <ActivityIndicator color={ui.primary} size="small" />
          <Text style={[TYPOGRAPHY.cardTitle, { color: ui.text, marginTop: SPACING.md }]}>
            {relayConnected
              ? '等待电脑主机响应'
              : currentTransport?.mode === 'lan'
                ? '正在连接局域网中继'
                : '正在连接中继'}
          </Text>
          <Text
            style={[
              TYPOGRAPHY.caption,
              { color: lastConnectionError ? ui.danger : ui.textMuted, marginTop: SPACING.xs, textAlign: 'center' },
            ]}
          >
            {lastConnectionError
              ? lastConnectionError
              : relayConnected
                ? '电脑上线后会自动继续连接'
                : currentTransport?.mode === 'lan'
                  ? '请确保手机与电脑在同一 Wi-Fi 并已允许本地网络访问'
                  : '若长时间未连接，请重试或切换主机'}
          </Text>
          <View style={styles.connectingActions}>
            <PressableScale
              style={styles.retryBtn}
              activeOpacity={0.85}
              haptic="light"
              onPress={retryConnection}
            >
              <AppIcon name="refresh" size={15} color={ui.onPrimary} />
              <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.onPrimary }]}>重试连接</Text>
            </PressableScale>
            <PressableScale
              style={styles.secondaryBtn}
              activeOpacity={0.85}
              onPress={openAddHost}
            >
              <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.text }]}>重新扫码</Text>
            </PressableScale>
          </View>
        </Animated.View>
      </View>
    </ScrollView>
  );

  return (
    <View style={openedSession || observing ? safeRootStyle : safeShellStyle}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      {observing ? (
        <DesktopObservationScreen
          initialPane={observationTarget!.initialPane}
          paneIds={observationTarget!.paneIds}
          agentId={observationTarget!.agentId}
          onClose={closeObservation}
        />
      ) : openedSession ? (
        <Animated.View
          style={{ flex: 1 }}
          entering={SlideInRight.duration(DURATION.modalEnter).easing(EASE.fluid)}
        >
          <ErrorBoundary
            ui={ui}
            fallbackTitle="终端视图异常"
            onReset={() => openSessionWorkspace(null)}
          >
            <TerminalWorkspaceScreen
              key={openedSession.sessionId}
              session={openedSession}
              onClose={() => openSessionWorkspace(null)}
              onOpenHandoff={setHandoffTarget}
              onOpenSkillExtract={setSkillTarget}
              onOpenGitDiff={setDiffTarget}
            />
          </ErrorBoundary>
        </Animated.View>
      ) : (
        <View
          style={{ flex: 1 }}
          pointerEvents={editing ? 'none' : 'auto'}
          accessibilityElementsHidden={Boolean(editing)}
          importantForAccessibility={editing ? 'no-hide-descendants' : 'auto'}
        >
          {/* Keep-Alive Tab Panels: lazy-mounted once per host, toggled via display for <2ms switching */}
          <View style={{ flex: 1 }} key={currentHost.hostId}>
            {visitedTabs.agent && (
              <View style={[styles.tabPanel, activeTab.kind !== 'agent' && styles.tabPanelHidden]}>
                <ErrorBoundary ui={ui}>
                  {!hasSnapshot ? (
                    connectingView
                  ) : enabledAgents.length > 0 ? (
                    <AgentSessionsScreen
                      agent={selectedAgentProfile}
                      pageHeader={stableHeader}
                      expandedSections={sessionSections}
                      onToggleSection={toggleSessionSection}
                      onObserveExternal={handleObserveExternal}
                      onRequestHandoff={setHandoffTarget}
                      onOpenPipeline={openPipeline}
                      onOpenModelRouting={openModelRouting}
                    />
                  ) : (
                    <View style={styles.root}>
                      {stableHeader}
                      <View style={styles.centered}>
                        <Text style={[TYPOGRAPHY.cardTitle, { color: ui.text }]}>暂未启用 Agent</Text>
                        <PressableScale
                          style={styles.textAction}
                          onPress={() => setActiveTab({ kind: 'config' })}
                        >
                          <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.accentText }]}>前往设置</Text>
                        </PressableScale>
                      </View>
                    </View>
                  )}
                </ErrorBoundary>
              </View>
            )}

            {visitedTabs.shell && (
              <View style={[styles.tabPanel, activeTab.kind !== 'shell' && styles.tabPanelHidden]}>
                <ErrorBoundary ui={ui}>
                  {!hasSnapshot ? (
                    connectingView
                  ) : (
                    <ShellSessionsScreen pageHeader={stableHeader} onManageSnippets={manageSnippets} />
                  )}
                </ErrorBoundary>
              </View>
            )}

            {visitedTabs.quota && (
              <View style={[styles.tabPanel, activeTab.kind !== 'quota' && styles.tabPanelHidden]}>
                <ErrorBoundary ui={ui}>
                  {!hasSnapshot ? (
                    connectingView
                  ) : (
                    <QuotaAccountsScreen
                      pageHeader={stableHeader}
                      isActive={activeTab.kind === 'quota'}
                    />
                  )}
                </ErrorBoundary>
              </View>
            )}

            {visitedTabs.config && (
              <View style={[styles.tabPanel, activeTab.kind !== 'config' && styles.tabPanelHidden]}>
                <ErrorBoundary ui={ui}>
                  <ConfigScreen
                    pageHeader={stableHeader}
                    onAddAnotherHost={openAddHost}
                    onOpenPipeline={openPipeline}
                    onLocateAlert={handleLocateAlert}
                  />
                </ErrorBoundary>
              </View>
            )}
          </View>

          <BottomTabBar bottomInset={insets.bottom} lastAgentRef={lastAgentRef} />
        </View>
      )}

      {editing && !openedSession && !observing && (
        <Animated.View
          key={editing.kind}
          entering={FadeIn.duration(DURATION.micro).reduceMotion(ReduceMotion.System)}
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: ui.bg,
              paddingTop: insets.top,
              paddingBottom: insets.bottom,
              paddingLeft: insets.left,
              paddingRight: insets.right,
            },
          ]}
          accessibilityViewIsModal
        >
          {editing.kind === 'pipeline' ? (
            <PipelineScreen initialCwd={editing.cwd} onClose={closeEdit} />
          ) : editing.kind === 'modelRouting' ? (
            <ModelRoutingScreen onClose={closeEdit} />
          ) : (
            <SnippetManagerScreen onClose={closeEdit} />
          )}
        </Animated.View>
      )}

      <SessionAlertSurface onLocateAlert={handleLocateAlert} />
      <HandoffModal sourceSession={handoffTarget} onClose={() => setHandoffTarget(null)} />
      <SkillExtractModal session={skillTarget} onClose={() => setSkillTarget(null)} />
      <GitDiffReviewModal session={diffTarget} onClose={() => setDiffTarget(null)} />

      <ChoiceSheet
        title="切换主机"
        testID="host-choice-sheet"
        visible={showHostSwitcher}
        onClose={() => setShowHostSwitcher(false)}
        choices={[
          ...pairedHosts.map((host) => {
            let transportLabel = '';
            try {
              transportLabel = classifyRelayEndpoint(host.relayEndpoint).label;
            } catch {
              transportLabel = host.relayEndpoint;
            }
            return {
              id: 'host-option-' + host.hostId,
              label: host.hostName,
              note: (host.hostId === currentHost.hostId ? '当前主机 · ' : '') + transportLabel,
              icon: 'terminal' as const,
              selected: host.hostId === currentHost.hostId,
              onPress: () => {
                switchActiveHost(host.hostId);
                setShowHostSwitcher(false);
              },
            };
          }),
          {
            id: 'add-host',
            label: '绑定新主机',
            icon: 'plus' as const,
            onPress: () => {
              setShowHostSwitcher(false);
              setAddingHost(true);
            },
          },
        ]}
      />
    </View>
  );
}

function ThemedRoot() {
  const themeMode = useAgentMobileStore((s) => s.themeMode);
  return (
    <ThemeProvider mode={themeMode}>
      <AppContent />
    </ThemeProvider>
  );
}

function AppContent() {
  const { ui } = useAppTheme();
  return (
    <ErrorBoundary ui={ui}>
      <MainShell />
    </ErrorBoundary>
  );
}

export default function App() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <ErrorBoundary>
          <ThemedRoot />
        </ErrorBoundary>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const createStyles = (ui: UiColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: ui.bg },
    centered: { alignItems: 'center', justifyContent: 'center' },
    tabPanel: { flex: 1 },
    tabPanelHidden: { display: 'none' },
    lockCard: {
      width: '100%',
      maxWidth: 328,
      backgroundColor: ui.surface,
      borderRadius: RADIUS.lg,
      padding: SPACING.xxl,
      alignItems: 'center',
      ...cardElevation(ui),
    },
    lockIconCircle: {
      width: 52,
      height: 52,
      borderRadius: 26,
      backgroundColor: ui.primarySoft,
      borderWidth: 1,
      borderColor: ui.primaryBorder,
      alignItems: 'center',
      justifyContent: 'center',
    },
    unlockBtn: {
      marginTop: SPACING.xl,
      width: '100%',
      height: 44,
      borderRadius: RADIUS.md,
      backgroundColor: ui.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    topHeader: {
      minHeight: 50,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: SPACING.lg,
      paddingBottom: 6,
      marginBottom: 4,
      backgroundColor: ui.bg,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: ui.borderDivider,
      gap: SPACING.sm,
    },
    hostSelector: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: SPACING.sm,
      paddingRight: SPACING.sm,
      minHeight: 42,
      borderRadius: RADIUS.pill,
      flexShrink: 1,
    },
    hostNameText: { color: ui.text, fontSize: 15, fontWeight: '600', flexShrink: 1 },
    headerRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    statusBadge: {
      paddingHorizontal: 9,
      minHeight: 26,
      borderRadius: RADIUS.pill,
      borderWidth: 1,
      justifyContent: 'center',
    },
    statusBadgeText: {
      fontSize: 12,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
    iconActionBtn: {
      width: 40,
      height: 40,
      borderRadius: RADIUS.pill,
      backgroundColor: ui.surfaceElevated,
      borderWidth: 1,
      borderColor: ui.borderDivider,
      alignItems: 'center',
      justifyContent: 'center',
    },
    connectingWrap: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: SPACING.xl,
    },
    connectingCard: {
      width: '100%',
      maxWidth: 340,
      backgroundColor: ui.surface,
      borderRadius: RADIUS.lg,
      padding: SPACING.xl,
      alignItems: 'center',
      ...cardElevation(ui),
    },
    connectingActions: {
      flexDirection: 'row',
      gap: SPACING.sm,
      marginTop: SPACING.lg,
      width: '100%',
    },
    retryBtn: {
      flex: 1,
      minHeight: 44,
      borderRadius: RADIUS.md,
      backgroundColor: ui.primary,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
    },
    secondaryBtn: {
      flex: 1,
      minHeight: 44,
      borderRadius: RADIUS.md,
      backgroundColor: ui.surface,
      borderColor: ui.borderStrong,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    textAction: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 16 },
    bottomBar: {
      backgroundColor: ui.tabBarBg,
      borderTopWidth: 1,
      borderTopColor: ui.borderDivider,
      flexDirection: 'row',
      paddingTop: 5,
      paddingHorizontal: 4,
    },
    tabItem: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
    tabContent: {
      position: 'relative',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 2,
      width: '88%',
      paddingHorizontal: 6,
      paddingVertical: 4,
      borderRadius: RADIUS.md,
    },
    tabIconWrap: {
      width: 24,
      height: 24,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      position: 'relative',
    },
    tabActivePill: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      borderRadius: RADIUS.md,
      borderWidth: 1,
    },
    tabText: { fontSize: 11.5 },
    waitingBadge: {
      position: 'absolute',
      top: -3,
      right: -7,
      backgroundColor: ui.warning,
      borderRadius: 8,
      minWidth: 16,
      height: 16,
      paddingHorizontal: 4,
      alignItems: 'center',
      justifyContent: 'center',
    },
    waitingBadgeText: {
      color: ui.onWarning,
      fontSize: 10,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
  });
