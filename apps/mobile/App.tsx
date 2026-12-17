import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Modal,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { authenticateAsync } from 'expo-local-authentication';
import * as SystemUI from 'expo-system-ui';
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';
import type { TerminalSessionSummary } from '@agent-mobile/protocol';
import { AgentSessionsScreen } from './src/components/AgentSessionsScreen';
import { AppIcon } from './src/components/AppIcons';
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
import { useStableSafeAreaInsets } from './src/layoutHooks';
import { useAgentMobileStore } from './src/store';
import { RADIUS, SPACING, TYPOGRAPHY, ThemeProvider, useAppTheme, type UiColors } from './src/theme';

const tabs = [
  { kind: 'agent', icon: 'sessions', label: '会话' },
  { kind: 'shell', icon: 'terminal', label: '终端' },
  { kind: 'quota', icon: 'quota', label: '额度' },
  { kind: 'config', icon: 'settings', label: '设置' },
] as const;

function MainShell() {
  const { ui, isDark } = useAppTheme();
  const insets = useStableSafeAreaInsets();
  const styles = useMemo(() => createStyles(ui), [ui]);
  const safeRootStyle = useMemo(
    () => [
      styles.root,
      {
        paddingTop: insets.top,
        paddingBottom: insets.bottom,
        paddingLeft: insets.left,
        paddingRight: insets.right,
      },
    ],
    [styles.root, insets.top, insets.bottom, insets.left, insets.right],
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
    setSkillTarget(null);
    setDiffTarget(null);
  }, [activeHostId]);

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
        <View style={styles.lockCard}>
          <View style={styles.lockIconCircle}>
            <AppIcon name="lock" size={26} color={ui.primary} />
          </View>
          <Text style={[TYPOGRAPHY.pageTitle, { color: ui.text, marginTop: SPACING.md }]}>
            Agent Mobile
          </Text>
          <TouchableOpacity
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
          </TouchableOpacity>
        </View>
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
          <View style={styles.connectingCard}>
            <ActivityIndicator color={ui.primary} size="small" />
            <Text style={[TYPOGRAPHY.cardTitle, { color: ui.text, marginTop: SPACING.md }]}>
              {relayConnected ? '等待电脑主机响应' : '正在连接中继'}
            </Text>
            <Text style={[TYPOGRAPHY.caption, { color: ui.textMuted, marginTop: SPACING.xs }]}>
              {lastConnectionError ?? currentHost.relayEndpoint}
            </Text>
            <View style={styles.connectingActions}>
              <TouchableOpacity
                style={styles.retryBtn}
                activeOpacity={0.82}
                onPress={retryConnection}
              >
                <AppIcon name="refresh" size={15} color={ui.onPrimary} />
                <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.onPrimary }]}>重试连接</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.secondaryBtn}
                activeOpacity={0.82}
                onPress={() => setAddingHost(true)}
              >
                <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.text }]}>重新扫码</Text>
              </TouchableOpacity>
            </View>
          </View>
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
        <TouchableOpacity style={styles.textAction} onPress={() => setActiveTab({ kind: 'config' })}>
          <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.accentText }]}>前往设置</Text>
        </TouchableOpacity>
      </View>
    );
  };

  return (
    <View style={safeRootStyle}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      {openedSession ? (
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
      ) : (
        <>
          <View style={styles.topHeader}>
            <TouchableOpacity
              accessibilityLabel="切换主机"
              style={styles.hostSelector}
              activeOpacity={0.78}
              onPress={() => setShowHostSwitcher(true)}
            >
              <View style={[styles.onlineDot, { backgroundColor: statusColor }]} />
              <Text style={styles.hostNameText} numberOfLines={1}>
                {currentHost.hostName}
              </Text>
              <AppIcon name="chevronDown" size={14} color={ui.textMuted} />
            </TouchableOpacity>

            <View style={styles.headerRight}>
              <View style={[styles.statusBadge, { backgroundColor: ui.surfaceElevated }]}>
                <Text style={[styles.statusBadgeText, { color: statusColor }]}>{statusText}</Text>
              </View>
              <TouchableOpacity
                style={styles.iconActionBtn}
                accessibilityLabel="切换主题"
                activeOpacity={0.75}
                onPress={toggleQuickTheme}
              >
                <AppIcon name={isDark ? 'sun' : 'moon'} size={18} color={ui.textSecondary} />
              </TouchableOpacity>
            </View>
          </View>

          <View style={{ flex: 1 }}>
            <ErrorBoundary key={currentHost.hostId + activeTab.kind} ui={ui}>{renderMainBody()}</ErrorBoundary>
          </View>

          <View style={styles.bottomBar} accessibilityRole="tablist">
            {tabs.map(tab => {
              const selected = activeTab.kind === tab.kind;
              const color = selected ? ui.accentText : ui.textMuted;
              return (
                <TouchableOpacity key={tab.kind} accessibilityRole="tab" accessibilityState={{ selected }}
                  accessibilityLabel={tab.label} testID={'tab-' + tab.kind}
                  style={styles.tabItem} onPress={() => {
                    if (tab.kind !== 'agent') return setActiveTab({ kind: tab.kind });
                    const next = enabledAgents.find(a => a.id === lastAgent) ?? enabledAgents[0];
                    setActiveTab({ kind: 'agent', agentId: next?.id ?? '' });
                  }}>
                  <View style={[styles.tabIconWrap, selected && { backgroundColor: ui.tabActiveBg }]}>
                    <AppIcon name={tab.icon} color={color} size={22} strokeWidth={selected ? 2.1 : 1.8} />
                    {tab.kind === 'agent' && waiting > 0 && <View style={styles.waitingBadge}>
                      <Text style={styles.waitingBadgeText}>{waiting > 99 ? '99+' : waiting}</Text>
                    </View>}
                  </View>
                  <Text style={[styles.tabText, { color, fontWeight: selected ? '700' : '500' }]}>{tab.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </>
      )}

      <HandoffModal sourceSession={handoffTarget} onClose={() => setHandoffTarget(null)} />
      <SkillExtractModal session={skillTarget} onClose={() => setSkillTarget(null)} />
      <GitDiffReviewModal session={diffTarget} onClose={() => setDiffTarget(null)} />

      <Modal
        visible={showHostSwitcher}
        transparent
        animationType="fade"
        onRequestClose={() => setShowHostSwitcher(false)}
      >
        <TouchableOpacity
          style={styles.switcherBackdrop}
          activeOpacity={1}
          onPress={() => setShowHostSwitcher(false)}
        >
          <View style={styles.switcherCard}>
            <View style={styles.switcherHeader}>
              <Text style={styles.switcherTitle}>切换主机</Text>
              <TouchableOpacity
                accessibilityLabel="关闭"
                style={styles.closeIconBtn}
                onPress={() => setShowHostSwitcher(false)}
              >
                <AppIcon name="close" size={18} color={ui.textMuted} />
              </TouchableOpacity>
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
                <TouchableOpacity
                  key={h.hostId}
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
                </TouchableOpacity>
              );
            })}
            </ScrollView>
            <TouchableOpacity
              style={styles.addHostBtn}
              activeOpacity={0.85}
              onPress={() => {
                setShowHostSwitcher(false);
                setAddingHost(true);
              }}
            >
              <AppIcon name="plus" size={16} color={ui.onPrimary} />
              <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.onPrimary }]}>绑定新主机</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>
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
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <ErrorBoundary>
        <ThemedRoot />
      </ErrorBoundary>
    </SafeAreaProvider>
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
      borderColor: ui.border,
      borderWidth: 1,
      borderRadius: RADIUS.xl,
      padding: SPACING.xxl,
      alignItems: 'center',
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
    onlineDot: { width: 8, height: 8, borderRadius: 4 },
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
      borderColor: ui.border,
      borderWidth: 1,
      borderRadius: RADIUS.lg,
      padding: SPACING.xl,
      alignItems: 'center',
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
      backgroundColor: ui.tabBarBg, borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: ui.borderStrong, flexDirection: 'row', paddingVertical: 6,
    },
    tabItem: { flex: 1, minHeight: 54, alignItems: 'center', justifyContent: 'center', gap: 3 },
    tabIconWrap: { width: 54, height: 30, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
    tabText: { fontSize: 13 },
    waitingBadge: {
      position: 'absolute',
      top: -4,
      right: -8,
      backgroundColor: ui.warning,
      borderRadius: 8,
      minWidth: 16,
      height: 16,
      paddingHorizontal: 4,
      alignItems: 'center',
      justifyContent: 'center',
    },
    waitingBadgeText: { color: ui.onWarning, fontSize: 10, fontWeight: '800' },
    switcherBackdrop: {
      flex: 1,
      backgroundColor: ui.scrim,
      justifyContent: 'center',
      padding: SPACING.xl,
    },
    switcherCard: {
      backgroundColor: ui.surface,
      borderRadius: RADIUS.xl,
      padding: SPACING.xl,
      borderWidth: 1,
      borderColor: ui.border,
      gap: SPACING.md,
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
