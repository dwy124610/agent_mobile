import React, { useEffect, useState } from 'react';
import {
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import type {
  AgentAccountSlot,
  AgentProfileConfig,
  DirectoryListing,
  HistoricalSessionEntry,
  PipelineRunState,
  TerminalSessionSummary,
} from '@agent-mobile/protocol';
import { useAgentMobileStore } from '../store';
import { DARK_UI } from '../theme';

export function AgentSessionsScreen({
  agent,
  onRequestHandoff,
}: {
  agent: AgentProfileConfig;
  onRequestHandoff: (session: TerminalSessionSummary) => void;
}) {
  const snapshot = useAgentMobileStore((s) => s.snapshot);
  const history = useAgentMobileStore((s) => s.historyByAgent[agent.id] ?? []);
  const loadHistory = useAgentMobileStore((s) => s.loadHistoryForAgent);
  const openSessionWorkspace = useAgentMobileStore((s) => s.openSessionWorkspace);
  const setActiveTab = useAgentMobileStore((s) => s.setActiveTab);
  const callRpc = useAgentMobileStore((s) => s.callRpc);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showPipelineModal, setShowPipelineModal] = useState(false);
  const [cwdInput, setCwdInput] = useState(snapshot?.recentDirs[0] ?? '~');
  const [dirListing, setDirListing] = useState<DirectoryListing | null>(null);
  const [useWorktree, setUseWorktree] = useState(false);
  const [worktreeBranch, setWorktreeBranch] = useState('');
  const [selectedSlotId, setSelectedSlotId] = useState<string | undefined>(undefined);
  const [initialPrompt, setInitialPrompt] = useState('');
  const [pipelineGoal, setPipelineGoal] = useState('');
  const [selectedPipelineId, setSelectedPipelineId] = useState(
    snapshot?.pipelines[0]?.pipelineId ?? 'pipe_claude_to_codex_review',
  );

  useEffect(() => {
    loadHistory(agent.id);
  }, [agent.id, snapshot?.revision]);

  const activeSessions = (snapshot?.sessions ?? []).filter((s) => s.agentId === agent.id);
  const agentAccounts = (snapshot?.accounts ?? []).filter((a) => a.agentId === agent.id);
  const defaultAccount = agentAccounts.find((a) => a.isDefaultActive) ?? agentAccounts[0];
  const fiveHourWindow = defaultAccount?.quotaWindows[0];

  const openNewSessionSheet = async () => {
    const startDir = snapshot?.recentDirs[0] ?? '~';
    setCwdInput(startDir);
    setSelectedSlotId(defaultAccount?.slotId);
    setShowCreateModal(true);
    try {
      const listing = await callRpc<DirectoryListing>('fs.listDirs', { basePath: startDir });
      setDirListing(listing);
      setCwdInput(listing.currentPath);
    } catch {
      // ignore
    }
  };

  const browseToDir = async (targetPath: string) => {
    setCwdInput(targetPath);
    try {
      const listing = await callRpc<DirectoryListing>('fs.listDirs', { basePath: targetPath });
      setDirListing(listing);
      setCwdInput(listing.currentPath);
    } catch {
      // ignore
    }
  };

  const handleCreateSession = async () => {
    try {
      const res = await callRpc<{ session: TerminalSessionSummary }>('session.create', {
        agentId: agent.id,
        cwd: cwdInput.trim() || '~',
        accountSlotId: selectedSlotId,
        worktreeBranch: useWorktree && worktreeBranch.trim() ? worktreeBranch.trim() : undefined,
        initialPrompt: initialPrompt.trim() || undefined,
        cols: 72,
        rows: 30,
      });
      setShowCreateModal(false);
      setInitialPrompt('');
      setWorktreeBranch('');
      openSessionWorkspace(res.session.sessionId);
    } catch (err) {
      Alert.alert('启动失败', err instanceof Error ? err.message : '请检查宿主机 CLI 安装状态');
    }
  };

  const handleResumeHistory = async (item: HistoricalSessionEntry) => {
    try {
      const res = await callRpc<{ session: TerminalSessionSummary }>('session.resume', {
        agentId: agent.id,
        cwd: item.cwd,
        resumeId: item.resumeId,
        resumeArgs: item.resumeArgs,
        accountSlotId: defaultAccount?.slotId,
        cols: 72,
        rows: 30,
      });
      openSessionWorkspace(res.session.sessionId);
    } catch (err) {
      Alert.alert('恢复会话失败', err instanceof Error ? err.message : '无法恢复该历史会话');
    }
  };

  const handleQuickApprove = async (s: TerminalSessionSummary) => {
    const firstAct = s.pendingApproval?.quickActions[0];
    if (!firstAct) return;
    try {
      await callRpc('pty.key', { sessionId: s.sessionId, sequence: firstAct.keysToSend });
    } catch (err) {
      Alert.alert('操作失败', err instanceof Error ? err.message : '');
    }
  };

  const handleStartPipeline = async () => {
    if (!pipelineGoal.trim()) return;
    try {
      const res = await callRpc<{ pipelineRun: PipelineRunState }>('pipeline.start', {
        pipelineId: selectedPipelineId,
        cwd: cwdInput.trim() || snapshot?.recentDirs[0] || '~',
        initialGoal: pipelineGoal.trim(),
      });
      setShowPipelineModal(false);
      setPipelineGoal('');
      if (res.pipelineRun.activeSessionId) {
        openSessionWorkspace(res.pipelineRun.activeSessionId);
      }
    } catch (err) {
      Alert.alert('编排启动失败', err instanceof Error ? err.message : '');
    }
  };

  return (
    <View style={styles.root}>
      {/* 顶部 Orca 式当前 Agent 活跃账号与 5h 配额速览横幅 */}
      <View style={styles.accountBanner}>
        <View style={{ flex: 1 }}>
          <Text style={styles.bannerTitle}>
            {agent.displayName}{' '}
            <Text style={{ color: agent.installedOnHost ? DARK_UI.success : DARK_UI.warning, fontSize: 12 }}>
              {agent.installedOnHost ? '● 本机已就绪' : '○ 未检测到命令'}
            </Text>
          </Text>
          <Text style={styles.bannerSub}>
            {defaultAccount
              ? `当前账号: ${defaultAccount.label}${fiveHourWindow ? ` · ${fiveHourWindow.label}已用 ${fiveHourWindow.usedPercent}%` : ''}`
              : '使用本机默认 CLI 登录凭证'}
          </Text>
        </View>
        <TouchableOpacity style={styles.miniOutlineBtn} onPress={() => setActiveTab({ kind: 'quota' })}>
          <Text style={styles.miniOutlineText}>切号/额度</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.miniOutlineBtn} onPress={() => setShowPipelineModal(true)}>
          <Text style={styles.miniOutlineText}>⚡ 编排</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.newBtn, { backgroundColor: agent.accentColor }]} onPress={openNewSessionSheet}>
          <Text style={styles.newBtnText}>+ 新建</Text>
        </TouchableOpacity>
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={{ paddingBottom: 28 }}>
        {/* 正在运行的跨 Agent 链路编排流水线卡片 */}
        {(snapshot?.activePipelines ?? [])
          .filter((p) => p.status !== 'completed')
          .map((pipe) => (
            <View key={pipe.runId} style={styles.pipelineCard}>
              <View style={styles.rowBetween}>
                <Text style={styles.pipeTitle}>
                  ⚡ 编排中 ({pipe.currentStepIndex + 1}/{pipe.totalSteps}) · {pipe.pipelineName}
                </Text>
                <TouchableOpacity
                  style={styles.approveChip}
                  onPress={() =>
                    callRpc<{ pipelineRun: PipelineRunState }>('pipeline.advance', { runId: pipe.runId }).then(
                      (r) => r.pipelineRun.activeSessionId && openSessionWorkspace(r.pipelineRun.activeSessionId),
                    )
                  }
                >
                  <Text style={styles.approveChipText}>交接下一棒 →</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))}

        {/* 分区 1：该 Agent 活跃中的会话列表 */}
        <Text style={styles.sectionHeader}>活跃中的会话 ({activeSessions.length})</Text>
        {activeSessions.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>当前暂无活跃的 {agent.shortLabel} 会话</Text>
            <Text style={styles.emptySub}>
              点击右上角「+ 新建」在 Mac 上拉起 {agent.command} TUI，或从下方历史记录一键恢复。
            </Text>
          </View>
        ) : (
          activeSessions.map((sess) => {
            const isWaiting = sess.status === 'waiting_input';
            const isWorking = sess.status === 'working';
            return (
              <TouchableOpacity
                key={sess.sessionId}
                style={[styles.sessionCard, isWaiting && styles.sessionCardWaiting]}
                activeOpacity={0.82}
                onPress={() => openSessionWorkspace(sess.sessionId)}
              >
                <View style={styles.rowBetween}>
                  <View style={styles.rowCenter}>
                    <View
                      style={[
                        styles.statusDot,
                        {
                          backgroundColor: isWaiting
                            ? DARK_UI.warning
                            : isWorking
                              ? DARK_UI.success
                              : sess.status === 'idle'
                                ? DARK_UI.primary
                                : DARK_UI.textMuted,
                        },
                      ]}
                    />
                    <Text style={styles.sessionTitle} numberOfLines={1}>
                      {sess.title}
                    </Text>
                  </View>
                  <Text style={styles.metaBadge}>
                    {isWaiting ? '待你审批' : isWorking ? '运行中' : sess.status === 'idle' ? '空闲就绪' : '已退出'} ·{' '}
                    {sess.memoryRssMb}MB
                  </Text>
                </View>

                <View style={styles.tagsRow}>
                  <Text style={styles.tagChip}>📁 {sess.cwd.split('/').slice(-2).join('/')}</Text>
                  {sess.gitBranch ? (
                    <Text style={styles.tagChip}>
                      🌿 {sess.gitBranch}
                      {sess.isWorktree ? ' (Worktree)' : ''}
                    </Text>
                  ) : null}
                  {sess.pinnedAccountLabel ? (
                    <Text style={[styles.tagChip, { color: '#93C5FD' }]}>🪪 {sess.pinnedAccountLabel}</Text>
                  ) : null}
                </View>

                <Text style={styles.previewMono} numberOfLines={2}>
                  {sess.pendingApproval ? `⚠️ ${sess.pendingApproval.summary}` : sess.lastLinePreview}
                </Text>

                <View style={styles.cardFooter}>
                  {isWaiting && sess.pendingApproval ? (
                    <TouchableOpacity style={styles.approveChip} onPress={() => handleQuickApprove(sess)}>
                      <Text style={styles.approveChipText}>✓ 一键允许执行</Text>
                    </TouchableOpacity>
                  ) : (
                    <View />
                  )}
                  <View style={styles.rowCenter}>
                    <TouchableOpacity style={styles.cardActionBtn} onPress={() => onRequestHandoff(sess)}>
                      <Text style={styles.cardActionText}>⇄ 转移</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.cardActionBtn}
                      onPress={() =>
                        callRpc('session.kill', { sessionId: sess.sessionId, hibernateForResume: false })
                      }
                    >
                      <Text style={[styles.cardActionText, { color: DARK_UI.danger }]}>关闭</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </TouchableOpacity>
            );
          })
        )}

        {/* 分区 2：本机可一键 --resume 的近期历史会话 */}
        {agent.supportsResumeHistory && (
          <>
            <Text style={[styles.sectionHeader, { marginTop: 18 }]}>
              本机近期历史会话 · 点击一键 Resume ({history.length})
            </Text>
            {history.length === 0 ? (
              <Text style={{ color: DARK_UI.textMuted, fontSize: 13, paddingHorizontal: 4 }}>
                未扫描到本机历史记录
              </Text>
            ) : (
              history.map((h) => (
                <TouchableOpacity
                  key={h.resumeId}
                  style={styles.historyRow}
                  onPress={() => handleResumeHistory(h)}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.historyTitle} numberOfLines={1}>
                      {h.title}
                    </Text>
                    <Text style={styles.historySub} numberOfLines={1}>
                      {h.cwd} · {h.updatedAt.slice(0, 16).replace('T', ' ')}
                    </Text>
                  </View>
                  <Text style={styles.resumeLink}>恢复 →</Text>
                </TouchableOpacity>
              ))
            )}
          </>
        )}
      </ScrollView>

      {/* 新建当前 Agent 会话抽屉（支持选目录、绑账号、自动创建 Git Worktree） */}
      <Modal visible={showCreateModal} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>新建 {agent.displayName} 会话</Text>

            <Text style={styles.fieldLabel}>工作目录（Mac 路径）</Text>
            <View style={styles.rowCenter}>
              <TextInput
                style={[styles.modalInput, { flex: 1 }]}
                value={cwdInput}
                onChangeText={setCwdInput}
                onBlur={() => browseToDir(cwdInput)}
                autoCapitalize="none"
              />
              {dirListing?.parentPath && (
                <TouchableOpacity
                  style={styles.miniOutlineBtn}
                  onPress={() => browseToDir(dirListing.parentPath!)}
                >
                  <Text style={styles.miniOutlineText}>↑ 上级</Text>
                </TouchableOpacity>
              )}
            </View>

            {dirListing && dirListing.subdirs.length > 0 && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 38 }}>
                <View style={styles.rowCenter}>
                  {dirListing.subdirs.slice(0, 16).map((d) => (
                    <TouchableOpacity
                      key={d.path}
                      style={styles.dirChip}
                      onPress={() => browseToDir(d.path)}
                    >
                      <Text style={styles.dirChipText}>
                        {d.isGitRepo ? '🌿 ' : '📁 '}
                        {d.name}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </ScrollView>
            )}

            {agentAccounts.length > 0 && (
              <>
                <Text style={styles.fieldLabel}>绑定运行账号槽位（Orca 式隔离绑号）</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={styles.rowCenter}>
                    {agentAccounts.map((acc: AgentAccountSlot) => (
                      <TouchableOpacity
                        key={acc.slotId}
                        style={[
                          styles.dirChip,
                          selectedSlotId === acc.slotId && {
                            borderColor: DARK_UI.primary,
                            backgroundColor: 'rgba(59,130,246,0.2)',
                          },
                        ]}
                        onPress={() => setSelectedSlotId(acc.slotId)}
                      >
                        <Text style={styles.dirChipText}>
                          {acc.label} ({acc.quotaWindows[0] ? acc.quotaWindows[0].usedPercent + '%' : '暂无数据'})
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </ScrollView>
              </>
            )}

            <View style={[styles.rowBetween, { marginTop: 6 }]}>
              <Text style={styles.fieldLabel}>在独立 Git Worktree 分支中隔离运行</Text>
              <Switch value={useWorktree} onValueChange={setUseWorktree} />
            </View>
            {useWorktree && (
              <TextInput
                style={styles.modalInput}
                value={worktreeBranch}
                onChangeText={setWorktreeBranch}
                placeholder="输入新分支名，如 feat/mobile-fix"
                placeholderTextColor={DARK_UI.textMuted}
                autoCapitalize="none"
              />
            )}

            <Text style={styles.fieldLabel}>首条启动指令（可选）</Text>
            <TextInput
              style={[styles.modalInput, { minHeight: 56 }]}
              value={initialPrompt}
              onChangeText={setInitialPrompt}
              placeholder="会话拉起后自动发送的开场任务..."
              placeholderTextColor={DARK_UI.textMuted}
              multiline
            />

            <View style={[styles.rowBetween, { marginTop: 14 }]}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setShowCreateModal(false)}>
                <Text style={{ color: DARK_UI.textMuted, fontWeight: '600' }}>取消</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.confirmBtn, { backgroundColor: agent.accentColor }]}
                onPress={handleCreateSession}
              >
                <Text style={{ color: '#fff', fontWeight: '700' }}>立即启动 TUI</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* 多 Agent 链路编排启动抽屉（参考 OpenCode / OpenClaw） */}
      <Modal visible={showPipelineModal} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>⚡ 启动多 Agent 接力编排</Text>
            {(snapshot?.pipelines ?? []).map((tpl) => (
              <TouchableOpacity
                key={tpl.pipelineId}
                style={[
                  styles.sessionCard,
                  selectedPipelineId === tpl.pipelineId && { borderColor: DARK_UI.primary },
                ]}
                onPress={() => setSelectedPipelineId(tpl.pipelineId)}
              >
                <Text style={styles.sessionTitle}>{tpl.name}</Text>
                <Text style={{ color: DARK_UI.textMuted, fontSize: 12, marginTop: 4 }}>
                  {tpl.description}
                </Text>
              </TouchableOpacity>
            ))}
            <Text style={styles.fieldLabel}>目标项目目录</Text>
            <TextInput
              style={styles.modalInput}
              value={cwdInput}
              onChangeText={setCwdInput}
              autoCapitalize="none"
            />
            <Text style={styles.fieldLabel}>总任务目标</Text>
            <TextInput
              style={[styles.modalInput, { minHeight: 68 }]}
              value={pipelineGoal}
              onChangeText={setPipelineGoal}
              placeholder="输入需要多 Agent 接力完成的开发与审查需求..."
              placeholderTextColor={DARK_UI.textMuted}
              multiline
            />
            <View style={[styles.rowBetween, { marginTop: 14 }]}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setShowPipelineModal(false)}>
                <Text style={{ color: DARK_UI.textMuted, fontWeight: '600' }}>取消</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.confirmBtn} onPress={handleStartPipeline}>
                <Text style={{ color: '#fff', fontWeight: '700' }}>启动第 1 棒</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: DARK_UI.bg },
  accountBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: DARK_UI.surface,
    borderBottomWidth: 1,
    borderBottomColor: DARK_UI.border,
  },
  bannerTitle: { color: DARK_UI.text, fontSize: 16, fontWeight: '800' },
  bannerSub: { color: DARK_UI.textMuted, fontSize: 12, marginTop: 2 },
  miniOutlineBtn: {
    borderWidth: 1,
    borderColor: DARK_UI.border,
    backgroundColor: DARK_UI.surfaceElevated,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 8,
  },
  miniOutlineText: { color: DARK_UI.text, fontSize: 12, fontWeight: '600' },
  newBtn: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 9 },
  newBtnText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  scroll: { flex: 1, paddingHorizontal: 14, paddingTop: 12 },
  sectionHeader: {
    color: DARK_UI.textMuted,
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 8,
    letterSpacing: 0.4,
  },
  pipelineCard: {
    backgroundColor: 'rgba(59,130,246,0.14)',
    borderColor: DARK_UI.primary,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  pipeTitle: { color: '#93C5FD', fontSize: 13, fontWeight: '700', flex: 1 },
  emptyCard: {
    backgroundColor: DARK_UI.surface,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    borderRadius: 14,
    padding: 20,
    alignItems: 'center',
  },
  emptyTitle: { color: DARK_UI.text, fontSize: 15, fontWeight: '700' },
  emptySub: { color: DARK_UI.textMuted, fontSize: 13, textAlign: 'center', marginTop: 6, lineHeight: 19 },
  sessionCard: {
    backgroundColor: DARK_UI.surface,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    borderRadius: 14,
    padding: 13,
    marginBottom: 10,
  },
  sessionCardWaiting: {
    borderColor: DARK_UI.warning,
    backgroundColor: 'rgba(245,158,11,0.08)',
  },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  rowCenter: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusDot: { width: 9, height: 9, borderRadius: 5 },
  sessionTitle: { color: DARK_UI.text, fontSize: 15, fontWeight: '700', maxWidth: 210 },
  metaBadge: { color: DARK_UI.textMuted, fontSize: 12 },
  tagsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  tagChip: {
    backgroundColor: DARK_UI.bg,
    color: DARK_UI.textMuted,
    fontSize: 11,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  previewMono: {
    marginTop: 8,
    color: '#CBD5E1',
    fontSize: 12,
    fontFamily: 'Menlo',
    backgroundColor: DARK_UI.bg,
    padding: 8,
    borderRadius: 8,
  },
  cardFooter: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  approveChip: {
    backgroundColor: DARK_UI.warning,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  approveChipText: { color: '#090D16', fontSize: 12, fontWeight: '800' },
  cardActionBtn: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 7,
    backgroundColor: DARK_UI.surfaceElevated,
  },
  cardActionText: { color: DARK_UI.text, fontSize: 12, fontWeight: '600' },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: DARK_UI.surface,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 7,
  },
  historyTitle: { color: DARK_UI.text, fontSize: 14, fontWeight: '600' },
  historySub: { color: DARK_UI.textMuted, fontSize: 11, marginTop: 2 },
  resumeLink: { color: DARK_UI.primary, fontSize: 13, fontWeight: '700', marginLeft: 10 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.66)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: DARK_UI.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 18,
    gap: 8,
    borderTopWidth: 1,
    borderColor: DARK_UI.border,
  },
  modalTitle: { color: DARK_UI.text, fontSize: 18, fontWeight: '800', marginBottom: 4 },
  fieldLabel: { color: DARK_UI.textMuted, fontSize: 12, fontWeight: '600', marginTop: 4 },
  modalInput: {
    backgroundColor: DARK_UI.bg,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 9,
    color: DARK_UI.text,
    fontSize: 13,
  },
  dirChip: {
    backgroundColor: DARK_UI.bg,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  dirChipText: { color: DARK_UI.text, fontSize: 12 },
  cancelBtn: { paddingVertical: 11, paddingHorizontal: 18 },
  confirmBtn: {
    backgroundColor: DARK_UI.primary,
    paddingVertical: 11,
    paddingHorizontal: 22,
    borderRadius: 11,
  },
});
