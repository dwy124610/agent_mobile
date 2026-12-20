import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
  useReducedMotion,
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
import { enterFade, enterUp, haptic } from './src/motion';
import type { SessionAlert } from './src/sessionAlerts';
import { ALL_AGENTS_ID, summarizeAttentionCounts } from './src/sessionStatus';
import { useAgentMobileStore } from './src/store';
import {
  RADIUS,
  SPACING,
  TYPOGRAPHY,
  ThemeProvider,
  cardElevation,
  useAppTheme,
  type UiColors,
} from './src/theme';

const tabs = [
  { kind: 'agent', icon: 'sessions', label: '会话' },
  { kind: 'shell', icon: 'terminal', label: '终端' },
  { kind: 'quota', icon: 'quota', label: '额度' },
  { kind: 'config', icon: 'settings', label: '设置' },
] as const;

function TabButton({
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
  const reduced = useReducedMotion();
  const progress = useSharedValue(selected ? 1 : 0);

  useEffect(() => {
    const target = selected ? 1 : 0;
    progress.value = reduced ? target : withTiming(target, { duration: 145 });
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
      scaleTo={0.94}
      activeOpacity={0.85}
      onPress={onPress}
    >
      <View style={styles.tabContent}>
        <Animated.View
          pointerEvents="none"
          style={[
            styles.tabActivePill,
            { backgroundColor: ui.tabActiveBg },
            pillAnimStyle,
          ]}
        />
        <View style={styles.tabIconWrap}>
          <AppIcon name={tab.icon} color={color} size={24} strokeWidth={selected ? 2.1 : 1.8} />
          {tab.kind === 'agent' && waiting > 0 && (
            <Animated.View
              entering={ZoomIn.springify()}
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
}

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
  const bottomBarSafeStyle = useMemo(
    () => [
      styles.bottomBar,
      {
        paddingBottom:
          Platform.OS === 'ios'
            ? Math.max(8, insets.bottom - 14)
            : Math.max(8, insets.bottom),
      },
    ],
    [styles.bottomBar, insets.bottom],
  );

  const initialized = useAgentMobileStore((s) => s.initialized);
  const bootstrap = useAgentMobileStore((s) => s.bootstrapFromStorage);
  const pairedHosts = useAgentMobileStore((s) => s.pairedHosts);
  const activeHostId = useAgentMobileStore((s) => s.activeHostId);
  const switchActiveHost = useAgentMobileStore((s) => s.switchActiveHost);
  const retryConnection = useAgentMobileStore((s) => s.retryConnection);
  const handleAppForeground = useAgentMobileStore((s) => s.handleAppForeground);
  const relayConnected = useAgentMobileStore((s) => s.relayConnected);
  const hostOnline = useAgentMobileStore((s) => s.hostOnline);
  const rttMs = useAgentMobileStore((s) => s.rttMs);
  const lastConnectionError = useAgentMobileStore((s) => s.lastConnectionError);
  const snapshot = useAgentMobileStore((s) => s.snapshot);
  const historyByAgent = useAgentMobileStore((s) => s.historyByAgent);
  const completedMobileSessions = useAgentMobileStore((s) => s.completedMobileSessions);
  const activeTab = useAgentMobileStore((s) => s.activeTab);
  const setActiveTab = useAgentMobileStore((s) => s.setActiveTab);
  const openedSessionId = useAgentMobileStore((s) => s.openedSessionId);
  const openSessionWorkspace = useAgentMobileStore((s) => s.openSessionWorkspace);
  const updateUiPrefs = useAgentMobileStore((s) => s.updateUiPrefs);
  const lockEnabled = useAgentMobileStore((s) => s.appLockEnabled);

  const [unlocked, setUnlocked] = useState(false);
  const [authenticating, setAuthenticating] = useState(false);
  const [lastAgent, setLastAgent] = useState(ALL_AGENTS_ID);
  const [sessionSections, setSessionSections] = useState<Record<SessionSectionKey, boolean>>({
    phone: true, desktop: true, history: true,
  });
  const toggleSessionSection = useCallback((key: SessionSectionKey) => {
    setSessionSections(previous => ({ ...previous, [key]: !previous[key] }));
  }, []);
  const [addingHost, setAddingHost] = useState(false);
  const [showHostSwitcher, setShowHostSwitcher] = useState(false);
  const [observationTarget, setObservationTarget] = useState<{
    hostId: string; agentId: string; initialPane: string; paneIds: string[];
  } | null>(null);
  const closeObservation = useCallback(() => setObservationTarget(null), []);
  const observing = observationTarget !== null && observationTarget.hostId === activeHostId;
  const [editRoute, setEditRoute] = useState<{
    hostId: string; kind: 'snippets' | 'modelRouting';
  } | {
    hostId: string; kind: 'pipeline'; cwd: string;
  } | null>(null);
  const editing = editRoute?.hostId === activeHostId ? editRoute : null;
  const closeEdit = useCallback(() => setEditRoute(null), []);
  const openPipeline = useCallback((cwd: string) => {
    if (activeHostId) setEditRoute({ hostId: activeHostId, kind: 'pipeline', cwd });
  }, [activeHostId]);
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
    if (activeTab.kind === 'agent') setLastAgent(activeTab.agentId);
  }, [activeTab]);
  useEffect(() => {
    setHandoffTarget(null);
    closeObservation();
    closeEdit();
    setSkillTarget(null);
    setDiffTarget(null);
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
  }, [addingHost, pairedHosts.length, lockEnabled, unlocked, observing, closeObservation, openedSessionId,
    openSessionWorkspace, editing, closeEdit]);

  const toggleQuickTheme = () => {
    updateUiPrefs({ themeMode: isDark ? 'light' : 'dark' }).catch(() => {});
  };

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
        <Animated.View entering={ZoomIn.springify().damping(18)} style={styles.lockCard}>
          <View style={styles.lockIconCircle}>
            <AppIcon name="lock" size={26} color={ui.primary} />
          </View>
          <Text style={[TYPOGRAPHY.pageTitle, { color: ui.text, marginTop: SPACING.md }]}>
            Agent Mobile
          </Text>
          <PressableScale
            style={styles.unlockBtn}
            disabled={authenticating}
            activeOpacity={0.85}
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
  const openedSession = snapshot?.sessions.find((s) => s.sessionId === openedSessionId) ?? null;
  const enabledAgents = (snapshot?.agents ?? []).filter(a => a.enabledInTabBar).sort((a, b) => a.sortOrder - b.sortOrder);
  const globalAttention = summarizeAttentionCounts(
    snapshot?.sessions ?? [],
    historyByAgent,
    completedMobileSessions,
    undefined,
    hostOnline,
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
  const selectedAgentProfile =
    activeTab.kind === 'agent' && activeTab.agentId && activeTab.agentId !== ALL_AGENTS_ID
      ? enabledAgents.find((a) => a.id === activeTab.agentId) ?? null
      : null;

  const handleLocateAlert = (alert: SessionAlert) => {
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
      const rows = historyByAgent[targetAgentId] ?? [];
      const paneIds = rows.flatMap((row) => (row.externallyActive && row.observationId ? [row.observationId] : []));
      setObservationTarget({
        hostId: activeHostId,
        agentId: targetAgentId,
        initialPane: alert.observationId,
        paneIds: paneIds.includes(alert.observationId) ? paneIds : [alert.observationId],
      });
    }
  };

  const statusColor =
    relayConnected && hostOnline ? ui.success : relayConnected ? ui.warning : ui.danger;
  const statusText =
    relayConnected && hostOnline
      ? rttMs
        ? `在线 ${rttMs}ms`
        : '在线'
      : relayConnected
        ? '等待主机'
        : '重连中';

  const scrollingHeader = (
          <View testID="scrolling-top-header" style={styles.topHeader}>
            <PressableScale
              accessibilityLabel="切换主机"
              style={styles.hostSelector}
              activeOpacity={0.78}
              onPress={() => { Keyboard.dismiss(); setShowHostSwitcher(true); }}
            >
              <PulseDot color={statusColor} active={relayConnected && hostOnline} />
              <Text style={styles.hostNameText} numberOfLines={1}>
                {currentHost.hostName}
              </Text>
              <AppIcon name="chevronDown" size={14} color={ui.textMuted} />
            </PressableScale>

            <View style={styles.headerRight}>
              <View style={[styles.statusBadge, { backgroundColor: ui.surfaceElevated }]}>
                <Text style={[styles.statusBadgeText, { color: statusColor }]}>{statusText}</Text>
              </View>
              <PressableScale
                style={styles.iconActionBtn}
                accessibilityLabel="切换主题"
                activeOpacity={0.75}
                haptic="light"
                onPress={toggleQuickTheme}
              >
                <AppIcon name={isDark ? 'sun' : 'moon'} size={18} color={ui.textSecondary} />
              </PressableScale>
            </View>
          </View>
  );

  const renderMainBody = () => {
    if (activeTab.kind === 'config') {
      return <ConfigScreen pageHeader={scrollingHeader} onAddAnotherHost={() => setAddingHost(true)} onOpenPipeline={openPipeline} onLocateAlert={handleLocateAlert} />;
    }
    if (!snapshot) {
      return (
        <ScrollView contentContainerStyle={{ flexGrow: 1 }} contentInsetAdjustmentBehavior="never">
          {scrollingHeader}
          <View style={styles.connectingWrap}>
          <Animated.View entering={enterUp(0)} style={styles.connectingCard}>
            <ActivityIndicator color={ui.primary} size="small" />
            <Text style={[TYPOGRAPHY.cardTitle, { color: ui.text, marginTop: SPACING.md }]}>
              {relayConnected ? '等待电脑主机响应' : currentTransport?.mode === 'lan' ? '正在连接局域网中继' : '正在连接中继'}
            </Text>
            <Text style={[TYPOGRAPHY.caption, { color: lastConnectionError ? ui.danger : ui.textMuted, marginTop: SPACING.xs, textAlign: 'center' }]}>
              {lastConnectionError
                ? lastConnectionError
                : relayConnected
                  ? '电脑上线后会自动继续连接'
                  : currentTransport?.mode === 'lan'
                    ? '请确保手机与电脑在同一 Wi-Fi 并已允许本地网络访问'
                    : '若长时间未连接，请重试或切换主机'}
            </Text>
            <PressableScale style={styles.textAction} testID="agent-open-model-routing" onPress={openModelRouting}>
              <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.accentText }]}>模型路由</Text>
            </PressableScale>
            <View style={styles.connectingActions}>
              <PressableScale
                style={styles.retryBtn}
                activeOpacity={0.82}
                haptic="light"
                onPress={retryConnection}
              >
                <AppIcon name="refresh" size={15} color={ui.onPrimary} />
                <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.onPrimary }]}>重试连接</Text>
              </PressableScale>
              <PressableScale
                style={styles.secondaryBtn}
                activeOpacity={0.82}
                onPress={() => setAddingHost(true)}
              >
                <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.text }]}>重新扫码</Text>
              </PressableScale>
            </View>
          </Animated.View>
          </View>
        </ScrollView>
      );
    }

    if (activeTab.kind === 'agent' && enabledAgents.length > 0) {
      return (
        <AgentSessionsScreen
          key={selectedAgentProfile?.id ?? ALL_AGENTS_ID}
          agent={selectedAgentProfile}
          pageHeader={scrollingHeader}
          expandedSections={sessionSections}
          onToggleSection={toggleSessionSection}
          onObserveExternal={(agentId, initialPane, paneIds) => {
            if (activeHostId) setObservationTarget({ hostId: activeHostId, agentId, initialPane, paneIds });
          }}
          onRequestHandoff={(s) => setHandoffTarget(s)}
          onOpenPipeline={openPipeline}
          onOpenModelRouting={openModelRouting}
        />
      );
    }
    if (activeTab.kind === 'shell') {
      return <ShellSessionsScreen pageHeader={scrollingHeader} onManageSnippets={manageSnippets} />;
    }
    if (activeTab.kind === 'quota') {
      return <QuotaAccountsScreen pageHeader={scrollingHeader} />;
    }
    return (
      <View style={styles.root}>
        {scrollingHeader}
        <View style={styles.centered}>
        <Text style={[TYPOGRAPHY.cardTitle, { color: ui.text }]}>暂未启用 Agent</Text>
        <PressableScale style={styles.textAction} onPress={() => setActiveTab({ kind: 'config' })}>
          <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.accentText }]}>前往设置</Text>
        </PressableScale>
        </View>
      </View>
    );
  };

  return (
    <View style={openedSession || observing ? safeRootStyle : safeShellStyle}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      {observing ? (
        <DesktopObservationScreen
          initialPane={observationTarget!.initialPane} paneIds={observationTarget!.paneIds} agentId={observationTarget!.agentId}
          onClose={closeObservation}
        />
      ) : openedSession ? (
        <Animated.View
          style={{ flex: 1 }}
          entering={SlideInRight.springify().damping(26).stiffness(240)}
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
              onOpenHandoff={(s) => setHandoffTarget(s)}
              onOpenSkillExtract={(s) => setSkillTarget(s)}
              onOpenGitDiff={(s) => setDiffTarget(s)}
            />
          </ErrorBoundary>
        </Animated.View>
      ) : (
        <Animated.View style={{ flex: 1 }} entering={FadeIn.duration(220)}
          pointerEvents={editing ? 'none' : 'auto'} accessibilityElementsHidden={Boolean(editing)}
          importantForAccessibility={editing ? 'no-hide-descendants' : 'auto'}>
          <Animated.View
            key={currentHost.hostId + activeTab.kind}
            entering={enterFade}
            style={{ flex: 1 }}
          >
            <ErrorBoundary key={currentHost.hostId + activeTab.kind} ui={ui}>{renderMainBody()}</ErrorBoundary>
          </Animated.View>
          <View testID="main-bottom-tab-bar" style={bottomBarSafeStyle} accessibilityRole="tablist">
            {tabs.map(tab => {
              const selected = activeTab.kind === tab.kind;
              return (
                <TabButton
                  key={tab.kind}
                  tab={tab}
                  selected={selected}
                  waiting={tab.kind === 'agent' ? waiting : 0}
                  badgeColor={tab.kind === 'agent' ? waitingBadgeColor : undefined}
                  ui={ui}
                  styles={styles}
                  onPress={() => {
                    Keyboard.dismiss();
                    if (activeTab.kind !== tab.kind) {
                      haptic.selection();
                    }
                    if (tab.kind !== 'agent') return setActiveTab({ kind: tab.kind });
                    const nextId =
                      lastAgent === ALL_AGENTS_ID || !lastAgent
                        ? ALL_AGENTS_ID
                        : enabledAgents.find(a => a.id === lastAgent)?.id ?? ALL_AGENTS_ID;
                    setActiveTab({ kind: 'agent', agentId: nextId });
                  }}
                />
              );
            })}
          </View>
        </Animated.View>
      )}

      {editing && !openedSession && !observing && (
        <Animated.View
          key={editing.kind}
          entering={FadeIn.duration(145).reduceMotion(ReduceMotion.System)}
          style={[StyleSheet.absoluteFill, {
            backgroundColor: ui.bg,
            paddingTop: insets.top, paddingBottom: insets.bottom,
            paddingLeft: insets.left, paddingRight: insets.right,
          }]}
          accessibilityViewIsModal
        >
          {editing.kind === 'pipeline' ?
            <PipelineScreen initialCwd={editing.cwd} onClose={closeEdit} /> :
            editing.kind === 'modelRouting' ? <ModelRoutingScreen onClose={closeEdit} /> :
            <SnippetManagerScreen onClose={closeEdit} />}
        </Animated.View>
      )}

      <SessionAlertSurface onLocateAlert={handleLocateAlert} />
      <HandoffModal sourceSession={handoffTarget} onClose={() => setHandoffTarget(null)} />
      <SkillExtractModal session={skillTarget} onClose={() => setSkillTarget(null)} />
      <GitDiffReviewModal session={diffTarget} onClose={() => setDiffTarget(null)} />

      <ChoiceSheet title="切换主机" testID="host-choice-sheet" visible={showHostSwitcher}
        onClose={() => setShowHostSwitcher(false)}
        choices={[
          ...pairedHosts.map(host => {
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
            id: 'add-host', label: '绑定新主机', icon: 'plus' as const,
            onPress: () => { setShowHostSwitcher(false); setAddingHost(true); },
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
  return <ErrorBoundary ui={ui}><MainShell /></ErrorBoundary>;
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
    lockCard: {
      width: '100%',
      maxWidth: 320,
      backgroundColor: ui.surface,
      borderRadius: RADIUS.xl,
      padding: SPACING.xxl,
      alignItems: 'center',
      ...cardElevation(ui),
    },
    lockIconCircle: {
      width: 56,
      height: 56,
      borderRadius: 28,
      backgroundColor: ui.primarySoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    unlockBtn: {
      marginTop: SPACING.xl,
      width: '100%',
      height: 46,
      borderRadius: RADIUS.md,
      backgroundColor: ui.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    topHeader: {
      minHeight: 54,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: SPACING.lg,
      backgroundColor: ui.bg,
      gap: SPACING.sm,
    },
    hostSelector: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: SPACING.sm,
      paddingRight: SPACING.sm,
      minHeight: 44,
      borderRadius: RADIUS.pill,
      flexShrink: 1,
    },
    hostNameText: { color: ui.text, fontSize: 15, fontWeight: '600', flexShrink: 1 },
    headerRight: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm },
    statusBadge: {
      paddingHorizontal: 10,
      minHeight: 28,
      borderRadius: RADIUS.pill,
      justifyContent: 'center',
    },
    statusBadgeText: { fontSize: 13, fontWeight: '600' },
    iconActionBtn: {
      width: 44,
      height: 44,
      borderRadius: RADIUS.pill,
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
      minHeight: 46,
      borderRadius: RADIUS.md,
      backgroundColor: ui.primary,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
    },
    secondaryBtn: {
      flex: 1,
      minHeight: 46,
      borderRadius: RADIUS.md,
      backgroundColor: ui.surfaceElevated,
      borderColor: ui.border,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    textAction: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 16 },
    bottomBar: {
      backgroundColor: ui.tabBarBg,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: ui.borderStrong,
      flexDirection: 'row',
      paddingTop: 5,
    },
    tabItem: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
    tabContent: {
      position: 'relative',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 1,
      width: '88%',
      paddingHorizontal: 6,
      paddingVertical: 3,
      borderRadius: 16,
    },
    tabIconWrap: {
      width: 26,
      height: 26,
      borderRadius: 13,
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
      borderRadius: 16,
    },
    tabText: { fontSize: 12 },
    waitingBadge: {
      position: 'absolute',
      top: -2,
      right: -5,
      backgroundColor: ui.warning,
      borderRadius: 8,
      minWidth: 16,
      height: 16,
      paddingHorizontal: 4,
      alignItems: 'center',
      justifyContent: 'center',
    },
    waitingBadgeText: { color: ui.onWarning, fontSize: 10, fontWeight: '800' },
  });
