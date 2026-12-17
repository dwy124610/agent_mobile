import React, { useEffect, useState } from 'react';
import {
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
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import type { TerminalSessionSummary } from '@agent-mobile/protocol';
import { AgentSessionsScreen } from './src/components/AgentSessionsScreen';
import { ConfigScreen } from './src/components/ConfigScreen';
import {
  GitDiffReviewModal,
  HandoffModal,
  SkillExtractModal,
} from './src/components/HandoffAndSkillModals';
import { PairingScreen } from './src/components/PairingScreen';
import { QuotaAccountsScreen } from './src/components/QuotaAccountsScreen';
import { ShellSessionsScreen } from './src/components/ShellSessionsScreen';
import { TerminalWorkspaceScreen } from './src/components/TerminalWorkspaceScreen';
import { useAgentMobileStore } from './src/store';
import { DARK_UI } from './src/theme';

function MainShell() {
  const initialized = useAgentMobileStore((s) => s.initialized);
  const bootstrap = useAgentMobileStore((s) => s.bootstrapFromStorage);
  const pairedHosts = useAgentMobileStore((s) => s.pairedHosts);
  const activeHostId = useAgentMobileStore((s) => s.activeHostId);
  const switchActiveHost = useAgentMobileStore((s) => s.switchActiveHost);
  const relayConnected = useAgentMobileStore((s) => s.relayConnected);
  const hostOnline = useAgentMobileStore((s) => s.hostOnline);
  const rttMs = useAgentMobileStore((s) => s.rttMs);
  const snapshot = useAgentMobileStore((s) => s.snapshot);
  const activeTab = useAgentMobileStore((s) => s.activeTab);
  const setActiveTab = useAgentMobileStore((s) => s.setActiveTab);
  const openedSessionId = useAgentMobileStore((s) => s.openedSessionId);
  const openSessionWorkspace = useAgentMobileStore((s) => s.openSessionWorkspace);

  const lockEnabled = useAgentMobileStore((s) => s.appLockEnabled);
  const [unlocked, setUnlocked] = useState(false);
  const [authenticating, setAuthenticating] = useState(false);
  const [addingHost, setAddingHost] = useState(false);
  const [showHostSwitcher, setShowHostSwitcher] = useState(false);
  const [handoffTarget, setHandoffTarget] = useState<TerminalSessionSummary | null>(null);
  const [skillTarget, setSkillTarget] = useState<TerminalSessionSummary | null>(null);
  const [diffTarget, setDiffTarget] = useState<TerminalSessionSummary | null>(null);

  useEffect(() => {
    bootstrap();
  }, []);

  useEffect(() => {
    if (!lockEnabled) return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') setUnlocked(false);
    });
    return () => subscription.remove();
  }, [lockEnabled]);

  if (!initialized) {
    return <View style={styles.root} />;
  }

  if (lockEnabled && !unlocked) {
    return (
      <SafeAreaView style={[styles.root, { alignItems: 'center', justifyContent: 'center', gap: 18 }]}>
        <Text style={{ color: DARK_UI.text, fontSize: 18 }}>Agent Mobile 已锁定</Text>
        <TouchableOpacity disabled={authenticating} onPress={async () => {
          setAuthenticating(true);
          try {
            const result = await authenticateAsync({ promptMessage: '解锁 Agent Mobile', cancelLabel: '取消' });
            setUnlocked(result.success);
          } catch {
            setUnlocked(false);
          } finally {
            setAuthenticating(false);
          }
        }}>
          <Text style={{ color: DARK_UI.primary, fontSize: 17 }}>{authenticating ? '正在验证…' : '使用系统认证解锁'}</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  if (pairedHosts.length === 0 || addingHost) {
    return (
      <SafeAreaView style={styles.root}>
        <PairingScreen
          onCancel={pairedHosts.length > 0 ? () => setAddingHost(false) : undefined}
        />
      </SafeAreaView>
    );
  }

  const currentHost = pairedHosts.find((h) => h.hostId === activeHostId) ?? pairedHosts[0]!;
  const openedSession = snapshot?.sessions.find((s) => s.sessionId === openedSessionId) ?? null;
  const enabledAgents = (snapshot?.agents ?? []).filter((a) => a.enabledInTabBar);
  const activeAgentProfile =
    activeTab.kind === 'agent'
      ? enabledAgents.find((a) => a.id === activeTab.agentId) ?? enabledAgents[0]
      : undefined;

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      {openedSession ? (
        <TerminalWorkspaceScreen
          session={openedSession}
          onClose={() => openSessionWorkspace(null)}
          onOpenHandoff={(s) => setHandoffTarget(s)}
          onOpenSkillExtract={(s) => setSkillTarget(s)}
          onOpenGitDiff={(s) => setDiffTarget(s)}
        />
      ) : (
        <>
          {/* 全局顶栏：多主机切换胶囊 + E2EE 在线状态与延迟 */}
          <View style={styles.topHeader}>
            <TouchableOpacity
              style={styles.hostSelector}
              onPress={() => setShowHostSwitcher(true)}
            >
              <View
                style={[
                  styles.onlineDot,
                  {
                    backgroundColor:
                      relayConnected && hostOnline
                        ? DARK_UI.success
                        : relayConnected
                          ? DARK_UI.warning
                          : DARK_UI.danger,
                  },
                ]}
              />
              <Text style={styles.hostNameText}>{currentHost.hostName} ▾</Text>
            </TouchableOpacity>

            <Text style={styles.e2eeStatus}>
              {relayConnected && hostOnline
                ? `E2EE 在线${rttMs ? ` · ${rttMs}ms` : ''}`
                : relayConnected
                  ? '中继已连 · 等待主机上线'
                  : `重连 ${currentHost.relayEndpoint}...`}
            </Text>
          </View>

          {/* 主内容视图区 */}
          <View style={{ flex: 1 }}>
            {activeTab.kind === 'agent' && activeAgentProfile ? (
              <AgentSessionsScreen
                agent={activeAgentProfile}
                onRequestHandoff={(s) => setHandoffTarget(s)}
              />
            ) : activeTab.kind === 'shell' ? (
              <ShellSessionsScreen />
            ) : activeTab.kind === 'quota' ? (
              <QuotaAccountsScreen />
            ) : (
              <ConfigScreen onAddAnotherHost={() => setAddingHost(true)} />
            )}
          </View>

          {/* 可配置动态底部导航菜单栏（各启用 Agent + 通用终端 + 额度/账号 + 配置） */}
          <View style={styles.bottomBar}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.bottomBarContent}
            >
              {enabledAgents.map((ag) => {
                const isSelected = activeTab.kind === 'agent' && activeAgentProfile?.id === ag.id;
                const agSessions = (snapshot?.sessions ?? []).filter(
                  (s) => s.agentId === ag.id && s.status !== 'exited',
                );
                const waitingCount = agSessions.filter((s) => s.status === 'waiting_input').length;

                return (
                  <TouchableOpacity
                    key={ag.id}
                    style={[styles.tabItem, isSelected && styles.tabItemActive]}
                    onPress={() => setActiveTab({ kind: 'agent', agentId: ag.id })}
                  >
                    <View style={styles.tabLabelRow}>
                      <Text
                        style={[
                          styles.tabText,
                          isSelected && { color: ag.accentColor, fontWeight: '800' },
                        ]}
                      >
                        {ag.shortLabel}
                      </Text>
                      {waitingCount > 0 ? (
                        <View style={styles.waitingBadge}>
                          <Text style={styles.waitingBadgeText}>{waitingCount}</Text>
                        </View>
                      ) : agSessions.length > 0 ? (
                        <View style={styles.activeMiniDot} />
                      ) : null}
                    </View>
                  </TouchableOpacity>
                );
              })}

              <TouchableOpacity
                style={[styles.tabItem, activeTab.kind === 'shell' && styles.tabItemActive]}
                onPress={() => setActiveTab({ kind: 'shell' })}
              >
                <Text
                  style={[
                    styles.tabText,
                    activeTab.kind === 'shell' && { color: '#56D364', fontWeight: '800' },
                  ]}
                >
                  $_ 终端
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.tabItem, activeTab.kind === 'quota' && styles.tabItemActive]}
                onPress={() => setActiveTab({ kind: 'quota' })}
              >
                <Text
                  style={[
                    styles.tabText,
                    activeTab.kind === 'quota' && { color: '#60A5FA', fontWeight: '800' },
                  ]}
                >
                  额度/账号
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.tabItem, activeTab.kind === 'config' && styles.tabItemActive]}
                onPress={() => setActiveTab({ kind: 'config' })}
              >
                <Text
                  style={[
                    styles.tabText,
                    activeTab.kind === 'config' && { color: '#F8FAFC', fontWeight: '800' },
                  ]}
                >
                  配置
                </Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </>
      )}

      {/* OC 会话转移、SKILL.md 提取与单列 Git Diff 全局模态框 */}
      <HandoffModal sourceSession={handoffTarget} onClose={() => setHandoffTarget(null)} />
      <SkillExtractModal session={skillTarget} onClose={() => setSkillTarget(null)} />
      <GitDiffReviewModal session={diffTarget} onClose={() => setDiffTarget(null)} />

      {/* 多台宿主机切换抽屉 */}
      <Modal visible={showHostSwitcher} transparent animationType="fade">
        <TouchableOpacity
          style={styles.switcherBackdrop}
          activeOpacity={1}
          onPress={() => setShowHostSwitcher(false)}
        >
          <View style={styles.switcherCard}>
            <Text style={styles.switcherTitle}>切换已绑定的开发主机</Text>
            {pairedHosts.map((h) => (
              <TouchableOpacity
                key={h.hostId}
                style={[
                  styles.hostOption,
                  h.hostId === currentHost.hostId && { borderColor: DARK_UI.primary },
                ]}
                onPress={() => {
                  switchActiveHost(h.hostId);
                  setShowHostSwitcher(false);
                }}
              >
                <Text style={{ color: DARK_UI.text, fontWeight: '700', fontSize: 14 }}>
                  {h.hostId === currentHost.hostId ? '● ' : '○ '}
                  {h.hostName}
                </Text>
                <Text style={{ color: DARK_UI.textMuted, fontSize: 11, marginTop: 2 }}>
                  中继: {h.relayEndpoint}
                </Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity
              style={styles.addHostBtn}
              onPress={() => {
                setShowHostSwitcher(false);
                setAddingHost(true);
              }}
            >
              <Text style={{ color: '#fff', fontWeight: '700' }}>+ 扫码绑定新主机</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <MainShell />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: DARK_UI.bg },
  topHeader: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    backgroundColor: DARK_UI.surface,
    borderBottomWidth: 1,
    borderBottomColor: DARK_UI.border,
  },
  hostSelector: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: DARK_UI.surfaceElevated,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  onlineDot: { width: 8, height: 8, borderRadius: 4 },
  hostNameText: { color: DARK_UI.text, fontSize: 13, fontWeight: '700' },
  e2eeStatus: { color: DARK_UI.textMuted, fontSize: 11, fontWeight: '600' },

  bottomBar: {
    backgroundColor: DARK_UI.surface,
    borderTopWidth: 1,
    borderTopColor: DARK_UI.border,
    paddingVertical: 6,
  },
  bottomBarContent: {
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: 8,
    gap: 6,
  },
  tabItem: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  tabItemActive: {
    backgroundColor: DARK_UI.surfaceElevated,
  },
  tabLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  tabText: { color: DARK_UI.textMuted, fontSize: 13, fontWeight: '600' },
  activeMiniDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: DARK_UI.success },
  waitingBadge: {
    backgroundColor: DARK_UI.warning,
    borderRadius: 8,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  waitingBadgeText: { color: '#090D16', fontSize: 10, fontWeight: '900' },

  switcherBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    padding: 24,
  },
  switcherCard: {
    backgroundColor: DARK_UI.surface,
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    borderColor: DARK_UI.border,
    gap: 10,
  },
  switcherTitle: { color: DARK_UI.text, fontSize: 16, fontWeight: '800', marginBottom: 4 },
  hostOption: {
    backgroundColor: DARK_UI.bg,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    borderRadius: 11,
    padding: 12,
  },
  addHostBtn: {
    backgroundColor: DARK_UI.primary,
    borderRadius: 11,
    paddingVertical: 11,
    alignItems: 'center',
    marginTop: 4,
  },
});
