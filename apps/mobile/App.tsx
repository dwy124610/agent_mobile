import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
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
  SlideInRight,
  ZoomIn,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
} from 'react-native-reanimated';
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';
import type { TerminalSessionSummary } from '@agent-mobile/protocol';
import { AgentSessionsScreen } from './src/components/AgentSessionsScreen';
import { AppIcon } from './src/components/AppIcons';
import { DesktopObservationScreen } from './src/components/DesktopObservationScreen';
import { ConfigScreen } from './src/components/ConfigScreen';
import { ErrorBoundary } from './src/components/ErrorBoundary';
import {
  GitDiffReviewModal,
  HandoffModal,
  SkillExtractModal,
} from './src/components/HandoffAndSkillModals';
import { PairingScreen } from './src/components/PairingScreen';
import { QuotaAccountsScreen } from './src/components/QuotaAccountsScreen';
import { ShellSessionsScreen } from './src/components/ShellSessionsScreen';
import { TerminalWorkspaceScreen } from './src/components/TerminalWorkspaceScreen';
import { PressableScale, PulseDot, Sheet } from './src/components/motion';
import { useStableSafeAreaInsets } from './src/layoutHooks';
import { SPRING, enterFade, enterUp, haptic } from './src/motion';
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
  ui,
  styles,
  onPress,
}: {
  tab: (typeof tabs)[number];
  selected: boolean;
  waiting: number;
  ui: UiColors;
  styles: ReturnType<typeof createStyles>;
  onPress: () => void;
}) {
  const reduced = useReducedMotion();
  const progress = useSharedValue(selected ? 1 : 0);
  const iconScale = useSharedValue(1);
  const prevSelected = useRef(selected);

  useEffect(() => {
    if (reduced) {
      progress.value = selected ? 1 : 0;
      iconScale.value = 1;
    } else {
      progress.value = withSpring(selected ? 1 : 0, SPRING.snappy);
      if (selected && !prevSelected.current) {
        iconScale.value = withSequence(
          withSpring(1.14, SPRING.bouncy),
          withSpring(1, SPRING.snappy),
        );
      }
    }
    prevSelected.current = selected;
  }, [selected, reduced, progress, iconScale]);

  const pillAnimStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      opacity: progress.value,
      transform: [{ scaleX: interpolate(progress.value, [0, 1], [0.6, 1]) }],
    };
  });

  const iconAnimStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      transform: [{ scale: iconScale.value }],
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
          <Animated.View style={iconAnimStyle}>
            <AppIcon name={tab.icon} color={color} size={24} strokeWidth={selected ? 2.1 : 1.8} />
          </Animated.View>
          {tab.kind === 'agent' && waiting > 0 && (
            <Animated.View entering={ZoomIn.springify()} style={styles.waitingBadge}>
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
  const activeTab = useAgentMobileStore((s) => s.activeTab);
  const setActiveTab = useAgentMobileStore((s) => s.setActiveTab);
  const openedSessionId = useAgentMobileStore((s) => s.openedSessionId);
  const openSessionWorkspace = useAgentMobileStore((s) => s.openSessionWorkspace);
  const updateUiPrefs = useAgentMobileStore((s) => s.updateUiPrefs);
  const lockEnabled = useAgentMobileStore((s) => s.appLockEnabled);

  const [unlocked, setUnlocked] = useState(false);
  const [authenticating, setAuthenticating] = useState(false);
  const [lastAgent, setLastAgent] = useState('');
  const [addingHost, setAddingHost] = useState(false);
  const [showHostSwitcher, setShowHostSwitcher] = useState(false);
  const [observationHostId, setObservationHostId] = useState<string | null>(null);
  const closeObservation = useCallback(() => setObservationHostId(null), []);
  const observing = observationHostId !== null && observationHostId === activeHostId;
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
    setSkillTarget(null);
    setDiffTarget(null);
  }, [activeHostId, closeObservation]);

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
  const openedSession = snapshot?.sessions.find((s) => s.sessionId === openedSessionId) ?? null;
  const enabledAgents = (snapshot?.agents ?? []).filter(a => a.enabledInTabBar).sort((a, b) => a.sortOrder - b.sortOrder);
  const waiting = (snapshot?.sessions ?? []).filter(s => s.status === 'waiting_input').length;
  const activeAgentProfile =
    activeTab.kind === 'agent'
      ? enabledAgents.find((a) => a.id === activeTab.agentId) ?? enabledAgents[0]
      : undefined;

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

  const renderMainBody = () => {
    if (activeTab.kind === 'config') {
      return <ConfigScreen onAddAnotherHost={() => setAddingHost(true)} />;
    }
    if (!snapshot) {
      return (
        <View style={styles.connectingWrap}>
          <Animated.View entering={enterUp(0)} style={styles.connectingCard}>
            <ActivityIndicator color={ui.primary} size="small" />
            <Text style={[TYPOGRAPHY.cardTitle, { color: ui.text, marginTop: SPACING.md }]}>
              {relayConnected ? '等待电脑主机响应' : '正在连接中继'}
            </Text>
            <Text style={[TYPOGRAPHY.caption, { color: ui.textMuted, marginTop: SPACING.xs }]}>
              {lastConnectionError ?? currentHost.relayEndpoint}
            </Text>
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
      );
    }

    if (activeTab.kind === 'agent' && activeAgentProfile) {
      return (
        <AgentSessionsScreen
          key={activeAgentProfile.id}
          agent={activeAgentProfile}
          onRequestHandoff={(s) => setHandoffTarget(s)}
        />
      );
    }
    if (activeTab.kind === 'shell') {
      return <ShellSessionsScreen />;
    }
    if (activeTab.kind === 'quota') {
      return <QuotaAccountsScreen />;
    }
    return (
      <View style={[styles.root, styles.centered]}>
        <Text style={[TYPOGRAPHY.cardTitle, { color: ui.text }]}>暂未启用 Agent</Text>
        <PressableScale style={styles.textAction} onPress={() => setActiveTab({ kind: 'config' })}>
          <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.accentText }]}>前往设置</Text>
        </PressableScale>
      </View>
    );
  };

  return (
    <View style={openedSession || observing ? safeRootStyle : safeShellStyle}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      {observing ? (
        <DesktopObservationScreen onClose={closeObservation} />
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
        <Animated.View style={{ flex: 1 }} entering={FadeIn.duration(220)}>
          <View style={styles.topHeader}>
            <PressableScale
              accessibilityLabel="切换主机"
              style={styles.hostSelector}
              activeOpacity={0.78}
              onPress={() => setShowHostSwitcher(true)}
            >
              <PulseDot color={statusColor} active={relayConnected && hostOnline} />
              <Text style={styles.hostNameText} numberOfLines={1}>
                {currentHost.hostName}
              </Text>
              <AppIcon name="chevronDown" size={14} color={ui.textMuted} />
            </PressableScale>

            <View style={styles.headerRight}>
              <PressableScale
                testID="observe-open"
                accessibilityLabel="观察电脑终端"
                accessibilityRole="button"
                style={[styles.iconActionBtn, { flexDirection: 'row', width: 61, gap: 3 }]}
                onPress={() => {
                  Keyboard.dismiss();
                  setObservationHostId(activeHostId);
                }}
              >
                <AppIcon name="terminal" size={16} color={ui.textSecondary} />
                <Text style={{ color: ui.textSecondary, fontSize: 12 }}>观察</Text>
              </PressableScale>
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

          <Animated.View
            key={currentHost.hostId + activeTab.kind}
            entering={enterFade}
            style={{ flex: 1 }}
          >
            <ErrorBoundary key={currentHost.hostId + activeTab.kind} ui={ui}>{renderMainBody()}</ErrorBoundary>
          </Animated.View>

          <View style={bottomBarSafeStyle} accessibilityRole="tablist">
            {tabs.map(tab => {
              const selected = activeTab.kind === tab.kind;
              return (
                <TabButton
                  key={tab.kind}
                  tab={tab}
                  selected={selected}
                  waiting={tab.kind === 'agent' ? waiting : 0}
                  ui={ui}
                  styles={styles}
                  onPress={() => {
                    Keyboard.dismiss();
                    if (activeTab.kind !== tab.kind) {
                      haptic.selection();
                    }
                    if (tab.kind !== 'agent') return setActiveTab({ kind: tab.kind });
                    const next = enabledAgents.find(a => a.id === lastAgent) ?? enabledAgents[0];
                    setActiveTab({ kind: 'agent', agentId: next?.id ?? '' });
                  }}
                />
              );
            })}
          </View>
        </Animated.View>
      )}

      <HandoffModal sourceSession={handoffTarget} onClose={() => setHandoffTarget(null)} />
      <SkillExtractModal session={skillTarget} onClose={() => setSkillTarget(null)} />
      <GitDiffReviewModal session={diffTarget} onClose={() => setDiffTarget(null)} />

      <Sheet
        variant="center"
        visible={showHostSwitcher}
        onClose={() => setShowHostSwitcher(false)}
        contentStyle={styles.switcherCard}
      >
        <View style={styles.switcherHeader}>
          <Text style={styles.switcherTitle}>切换主机</Text>
          <PressableScale
            accessibilityLabel="关闭"
            style={styles.closeIconBtn}
            onPress={() => setShowHostSwitcher(false)}
          >
            <AppIcon name="close" size={18} color={ui.textMuted} />
          </PressableScale>
        </View>
        <ScrollView
          style={{ maxHeight: 350 }}
          contentContainerStyle={{ gap: 10 }}
          contentInsetAdjustmentBehavior="never"
          automaticallyAdjustContentInsets={false}
        >
          {pairedHosts.map((h) => {
            const selected = h.hostId === currentHost.hostId;
            return (
              <PressableScale
                key={h.hostId}
                scaleTo={0.98}
                style={[styles.hostOption, selected && { borderColor: ui.primary, backgroundColor: ui.primarySoft }]}
                activeOpacity={0.8}
                onPress={() => {
                  switchActiveHost(h.hostId);
                  setShowHostSwitcher(false);
                }}
              >
                <View style={styles.hostOptionRow}>
                  <Text numberOfLines={1} style={[TYPOGRAPHY.bodyMedium, { color: ui.text, flex: 1 }]}>{h.hostName}</Text>
                  {selected && <AppIcon name="check" size={16} color={ui.primary} />}
                </View>
                <Text style={[TYPOGRAPHY.caption, { color: ui.textMuted, marginTop: 2 }]}>
                  {h.relayEndpoint}
                </Text>
              </PressableScale>
            );
          })}
        </ScrollView>
        <PressableScale
          style={styles.addHostBtn}
          activeOpacity={0.85}
          onPress={() => {
            setShowHostSwitcher(false);
            setAddingHost(true);
          }}
        >
          <AppIcon name="plus" size={16} color={ui.onPrimary} />
          <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.onPrimary }]}>绑定新主机</Text>
        </PressableScale>
      </Sheet>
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
      paddingHorizontal: 10,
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
    switcherCard: {
      backgroundColor: ui.surface,
      borderRadius: RADIUS.xl,
      padding: SPACING.xl,
      gap: SPACING.md,
      ...cardElevation(ui),
    },
    switcherHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    switcherTitle: { ...TYPOGRAPHY.cardTitle, color: ui.text },
    closeIconBtn: {
      width: 44,
      height: 44,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
    },
    hostOption: {
      backgroundColor: ui.bg,
      borderColor: ui.border,
      borderWidth: 1,
      borderRadius: RADIUS.md,
      padding: SPACING.md,
    },
    hostOptionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    addHostBtn: {
      backgroundColor: ui.primary,
      borderRadius: RADIUS.md,
      height: 46,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      marginTop: SPACING.xs,
    },
  });
