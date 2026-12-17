import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  RefreshControl,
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
import { EMPTY_HISTORY_LIST, useAgentMobileStore } from '../store';
import { RADIUS, SPACING, TYPOGRAPHY, useAppTheme, type UiColors } from '../theme';
import {
  formatLocalDateTime,
  formatProjectLabel,
  formatReadableSessionTitle,
} from '../sessionFormat';
import { AppIcon } from './AppIcons';

export function AgentSessionsScreen({
  agent,
  onRequestHandoff,
}: {
  agent: AgentProfileConfig;
  onRequestHandoff: (session: TerminalSessionSummary) => void;
}) {
  const { ui } = useAppTheme();
  const styles = useMemo(() => createStyles(ui), [ui]);

  const snapshot = useAgentMobileStore((s) => s.snapshot);
  const historyByAgent = useAgentMobileStore((s) => s.historyByAgent);
  const rawHistory = historyByAgent[agent.id];
  const history = rawHistory ?? EMPTY_HISTORY_LIST;
  const loadHistory = useAgentMobileStore((s) => s.loadHistoryForAgent);
  const openSessionWorkspace = useAgentMobileStore((s) => s.openSessionWorkspace);
  const setActiveTab = useAgentMobileStore((s) => s.setActiveTab);
  const callRpc = useAgentMobileStore((s) => s.callRpc);

  const [refreshing, setRefreshing] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const launching = React.useRef(false);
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
    const others = (snapshot?.agents ?? []).filter(
      (a) => a.enabledInTabBar && a.supportsResumeHistory && a.id !== agent.id && !historyByAgent[a.id],
    );
    for (const other of others) {
      void loadHistory(other.id);
    }
  }, [agent.id, snapshot?.revision, loadHistory]);

  const enabled = (snapshot?.agents ?? []).filter(a => a.enabledInTabBar).sort((a, b) => a.sortOrder - b.sortOrder);
  const activeSessions = (snapshot?.sessions ?? [])
    .filter(s => s.agentId === agent.id && s.status !== 'exited')
    .sort((a, b) => Number(b.status === 'waiting_input') - Number(a.status === 'waiting_input'));
  const agentAccounts = (snapshot?.accounts ?? []).filter((a) => a.agentId === agent.id);
  const defaultAccount = agentAccounts.find((a) => a.isDefaultActive) ?? agentAccounts[0];
  const fiveHourWindow = defaultAccount?.quotaWindows[0];

  const externalActiveSessions = history.filter((h) => h.externallyActive);
  const pastHistorySessions = history.filter((h) => !h.externallyActive);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.allSettled([
        callRpc('host.getSnapshot', {}).then((snap) => {
          if (snap && typeof snap === 'object') {
            useAgentMobileStore.setState({ snapshot: snap as NonNullable<typeof snapshot> });
          }
        }),
        loadHistory(agent.id),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  const confirmAndResumeExternal = (item: HistoricalSessionEntry, displayTitle: string) => {
    Alert.alert(
      '继续电脑端会话',
      `「${displayTitle}」正在电脑端运行。在手机端继续会打开同一上下文，请注意避免双端同时输入。`,
      [
        { text: '取消', style: 'cancel' },
        { text: '继续对话', onPress: () => void handleResumeHistory(item, displayTitle) },
      ],
    );
  };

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
      // ignore offline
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
    if (launching.current) return;
    launching.current = true;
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
      Alert.alert('启动失败', err instanceof Error ? err.message : '无法启动会话');
    } finally {
      launching.current = false;
    }
  };

  const handleResumeHistory = async (item: HistoricalSessionEntry, displayTitle: string) => {
    if (launching.current) return;
    launching.current = true;
    try {
      const res = await callRpc<{ session: TerminalSessionSummary }>('session.resume', {
        agentId: agent.id,
        cwd: item.cwd,
        resumeId: item.resumeId,
        title: displayTitle,
        resumeArgs: item.resumeArgs,
        accountSlotId: defaultAccount?.slotId,
        cols: 72,
        rows: 30,
      });
      openSessionWorkspace(res.session.sessionId);
    } catch (err) {
      Alert.alert('恢复失败', err instanceof Error ? err.message : '无法恢复历史会话');
    } finally {
      launching.current = false;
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

  const handleKillSession = (sessionId: string) => {
    callRpc('session.kill', { sessionId, hibernateForResume: false }).catch((err) => {
      Alert.alert('关闭失败', err instanceof Error ? err.message : '');
    });
  };

  const handleAdvancePipeline = (runId: string) => {
    callRpc<{ pipelineRun: PipelineRunState }>('pipeline.advance', { runId })
      .then((r) => {
        if (r.pipelineRun.activeSessionId) {
          openSessionWorkspace(r.pipelineRun.activeSessionId);
        }
      })
      .catch((err) => {
        Alert.alert('交接失败', err instanceof Error ? err.message : '');
      });
  };

  const handleStartPipeline = async () => {
    if (launching.current || !pipelineGoal.trim()) return;
    launching.current = true;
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
      Alert.alert('启动失败', err instanceof Error ? err.message : '');
    } finally {
      launching.current = false;
    }
  };

  const tabsRef = React.useRef<React.ComponentRef<typeof ScrollView>>(null);
  const activePipelines = (snapshot?.activePipelines ?? []).filter((p) => p.status !== 'completed');

  return (
    <View style={styles.root}>
      <View style={styles.pageHeader}>
        <View style={styles.headerTopRow}>
          <View style={styles.titleWrap}>
            <Text style={styles.pageTitle} numberOfLines={1}>会话</Text>
          </View>
          <View style={styles.rowCenter}>
            <TouchableOpacity
              style={styles.outlineBtn}
              activeOpacity={0.78}
              onPress={() => setShowPipelineModal(true)}
            >
              <AppIcon name="workflow" size={15} color={ui.textSecondary} />
              <Text style={styles.outlineBtnText}>编排</Text>
            </TouchableOpacity>
            {activeSessions.length > 0 && <TouchableOpacity
              style={[styles.newBtn, { backgroundColor: ui.primary }]}
              activeOpacity={0.85}
              onPress={openNewSessionSheet}
            >
              <AppIcon name="plus" size={15} color="#FFFFFF" />
              <Text style={styles.newBtnText}>新建</Text>
            </TouchableOpacity>}
          </View>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} ref={tabsRef}
          contentInsetAdjustmentBehavior="never" automaticallyAdjustContentInsets={false}
          contentContainerStyle={styles.agentTabs} style={{ flexGrow: 0 }}>
          {enabled.map(item => {
            const selected = item.id === agent.id;
            const running = snapshot?.sessions.filter(s => s.agentId === item.id && s.status !== 'exited') ?? [];
            const waiting = running.filter(s => s.status === 'waiting_input').length;
            const hasExternalActive = (historyByAgent[item.id] ?? EMPTY_HISTORY_LIST).some(h => h.externallyActive);
            return (
              <TouchableOpacity key={item.id} accessibilityRole="tab" accessibilityState={{ selected }}
                accessibilityLabel={item.displayName} onLayout={e => {
                  if (selected) tabsRef.current?.scrollTo({ x: Math.max(0, e.nativeEvent.layout.x - 100), animated: false });
                }}
                onPress={() => setActiveTab({ kind: 'agent', agentId: item.id })}
                style={[styles.agentTab, selected && { borderBottomColor: ui.accentText }]}>
                <Text numberOfLines={1} style={[TYPOGRAPHY.bodyMedium, { color: selected ? ui.accentText : ui.textMuted }]}>
                  {item.shortLabel}
                </Text>
                {waiting > 0 ? <Text style={styles.pending}>{waiting}</Text> :
                  (running.length > 0 || hasExternalActive) ? <View style={styles.readyDot} /> : null}
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={ui.primary}
          />
        }
      >
        {defaultAccount && <TouchableOpacity style={styles.accountStrip} onPress={() => setActiveTab({ kind: 'quota' })}>
          <Text numberOfLines={1} style={styles.accountStripText}>{defaultAccount.label}</Text>
          {!!fiveHourWindow && <Text style={styles.accountLink}>{fiveHourWindow.label} 剩余 {Math.max(0, 100 - fiveHourWindow.usedPercent).toFixed(0)}%</Text>}
          <AppIcon name="chevronRight" size={16} color={ui.textMuted} />
        </TouchableOpacity>}
        {activePipelines.map((pipe) => (
          <View key={pipe.runId} style={styles.pipelineCard}>
            <View style={styles.rowBetween}>
              <Text style={styles.pipeTitle} numberOfLines={1}>
                {pipe.pipelineName} ({pipe.currentStepIndex + 1}/{pipe.totalSteps})
              </Text>
              <TouchableOpacity
                style={styles.approveChip}
                activeOpacity={0.82}
                onPress={() => handleAdvancePipeline(pipe.runId)}
              >
                <Text style={styles.approveChipText}>下一棒</Text>
              </TouchableOpacity>
            </View>
          </View>
        ))}

        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionHeader}>活跃会话</Text>
          <Text style={styles.sectionCount}>{activeSessions.length}</Text>
        </View>

        {activeSessions.length === 0 ? (
          <View style={styles.compactEmptyCard}>
            <View style={[styles.rowCenter, { flex: 1 }]}>
              <AppIcon name="sessions" size={18} color={ui.textMuted} />
              <Text style={styles.compactEmptyText} numberOfLines={1}>
                暂无手机端活跃会话
              </Text>
            </View>
            <TouchableOpacity
              style={[styles.compactNewBtn, { backgroundColor: ui.primary }]}
              activeOpacity={0.85}
              onPress={openNewSessionSheet}
            >
              <AppIcon name="plus" size={14} color="#FFFFFF" />
              <Text style={styles.newBtnText}>新建 {agent.shortLabel}</Text>
            </TouchableOpacity>
          </View>
        ) : (
          activeSessions.map((sess) => {
            const isWaiting = sess.status === 'waiting_input';
            const isWorking = sess.status === 'working';
            const dotColor = isWaiting
              ? ui.warning
              : isWorking
                ? ui.success
                : sess.status === 'idle'
                  ? ui.primary
                  : ui.textMuted;
            const statusLabel = isWaiting
              ? '待确认'
              : isWorking
                ? '运行中'
                : sess.status === 'idle'
                  ? '就绪'
                  : '已退出';
            const statusBg = isWaiting
              ? ui.warningSoft
              : isWorking
                ? ui.successSoft
                : ui.surfaceElevated;
            const statusTextColor = isWaiting
              ? ui.warning
              : isWorking
                ? ui.success
                : ui.textSecondary;
            const projectLabel = formatProjectLabel(sess.cwd);
            const displayTitle = formatReadableSessionTitle(sess.title, sess.cwd, agent.shortLabel);
            const updatedLabel = formatLocalDateTime(sess.updatedAt);

            return (
              <TouchableOpacity
                key={sess.sessionId}
                style={[styles.sessionCard, isWaiting && styles.sessionCardWaiting]}
                activeOpacity={0.82}
                onPress={() => openSessionWorkspace(sess.sessionId)}
              >
                <View style={styles.cardHeaderRow}>
                  <Text style={styles.sessionTitle} numberOfLines={2}>
                    {displayTitle}
                  </Text>
                  <View style={[styles.statusPill, { backgroundColor: statusBg }]}>
                    <View style={[styles.statusDot, { backgroundColor: dotColor }]} />
                    <Text style={[styles.statusPillText, { color: statusTextColor }]}>
                      {statusLabel}
                    </Text>
                  </View>
                </View>

                <View style={styles.tagsRow}>
                  <View style={styles.tagChip}>
                    <AppIcon name="folder" size={12} color={ui.textMuted} />
                    <Text numberOfLines={1} style={styles.tagChipText}>{projectLabel}</Text>
                  </View>
                  {sess.gitBranch ? (
                    <View style={styles.tagChip}>
                      <AppIcon name="branch" size={12} color={ui.textMuted} />
                      <Text numberOfLines={1} style={styles.tagChipText}>
                        {sess.gitBranch}
                        {sess.isWorktree ? ' · WT' : ''}
                      </Text>
                    </View>
                  ) : null}
                  {sess.pinnedAccountLabel ? (
                    <View style={[styles.tagChip, { backgroundColor: ui.primarySoft }]}>
                      <Text style={[styles.tagChipText, { color: ui.accentText }]}>
                        {sess.pinnedAccountLabel}
                      </Text>
                    </View>
                  ) : null}
                  {!!updatedLabel && (
                    <Text style={styles.sessionTimeText}>{updatedLabel}</Text>
                  )}
                </View>

                {!!(sess.pendingApproval?.summary || sess.lastLinePreview) && (
                  <Text style={styles.previewMono} numberOfLines={2}>
                    {sess.pendingApproval ? sess.pendingApproval.summary : sess.lastLinePreview}
                  </Text>
                )}

                <View style={styles.cardFooter}>
                  {isWaiting && sess.pendingApproval ? (
                    <TouchableOpacity
                      style={styles.approveChip}
                      activeOpacity={0.82}
                      onPress={() => handleQuickApprove(sess)}
                    >
                      <Text style={styles.approveChipText}>允许执行</Text>
                    </TouchableOpacity>
                  ) : (
                    <View />
                  )}
                  <View style={styles.rowCenter}>
                    <TouchableOpacity
                      style={styles.cardActionBtn}
                      activeOpacity={0.78}
                      onPress={() => onRequestHandoff(sess)}
                    >
                      <AppIcon name="transfer" size={13} color={ui.textSecondary} />
                      <Text style={styles.cardActionText}>转移</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.cardActionBtn}
                      activeOpacity={0.78}
                      onPress={() => handleKillSession(sess.sessionId)}
                    >
                      <Text style={[styles.cardActionText, { color: ui.danger }]}>关闭</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </TouchableOpacity>
            );
          })
        )}

        {externalActiveSessions.length > 0 && (
          <>
            <View style={[styles.sectionHeaderRow, { marginTop: SPACING.lg }]}>
              <View style={styles.rowCenter}>
                <View style={[styles.statusDot, { backgroundColor: ui.success }]} />
                <Text style={styles.sectionHeader}>电脑端运行中</Text>
              </View>
              <Text style={[styles.sectionCount, { backgroundColor: ui.successSoft, color: ui.success }]}>
                {externalActiveSessions.length}
              </Text>
            </View>
            <View style={[styles.groupedCard, { borderColor: ui.success }]}>
              {externalActiveSessions.map((h, idx) => {
                const displayTitle = formatReadableSessionTitle(h.title, h.cwd, agent.shortLabel);
                const projectLabel = formatProjectLabel(h.cwd);
                const updatedLabel = formatLocalDateTime(h.updatedAt);
                return (
                  <TouchableOpacity
                    key={h.resumeId}
                    style={[
                      styles.historyRow,
                      idx < externalActiveSessions.length - 1 && styles.historyRowDivider,
                    ]}
                    activeOpacity={0.75}
                    onPress={() => confirmAndResumeExternal(h, displayTitle)}
                  >
                    <View style={styles.historyContent}>
                      <Text style={styles.historyTitle} numberOfLines={2}>
                        {displayTitle}
                      </Text>
                      <View style={styles.historyMetaRow}>
                        <View style={styles.historyProjectChip}>
                          <AppIcon name="folder" size={11} color={ui.textMuted} />
                          <Text style={styles.historyProjectText} numberOfLines={1}>
                            {projectLabel}
                          </Text>
                        </View>
                        {!!updatedLabel && (
                          <Text style={styles.historyTime} numberOfLines={1}>
                            {updatedLabel}
                          </Text>
                        )}
                      </View>
                    </View>
                    <View style={[styles.resumePill, { backgroundColor: ui.successSoft }]}>
                      <Text style={[styles.resumeLink, { color: ui.success }]}>继续</Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          </>
        )}

        {agent.supportsResumeHistory && (
          <>
            <View style={[styles.sectionHeaderRow, { marginTop: SPACING.lg }]}>
              <Text style={styles.sectionHeader}>历史会话</Text>
              <Text style={styles.sectionCount}>{pastHistorySessions.length}</Text>
            </View>
            {pastHistorySessions.length === 0 ? (
              <View style={styles.emptyHistoryBox}>
                <Text style={styles.compactEmptyText}>暂无 {agent.shortLabel} 历史会话</Text>
              </View>
            ) : (
              <View style={styles.groupedCard}>
                {pastHistorySessions.map((h, idx) => {
                  const displayTitle = formatReadableSessionTitle(h.title, h.cwd, agent.shortLabel);
                  const projectLabel = formatProjectLabel(h.cwd);
                  const updatedLabel = formatLocalDateTime(h.updatedAt);
                  return (
                    <TouchableOpacity
                      key={h.resumeId}
                      style={[
                        styles.historyRow,
                        idx < pastHistorySessions.length - 1 && styles.historyRowDivider,
                      ]}
                      activeOpacity={0.75}
                      onPress={() => handleResumeHistory(h, displayTitle)}
                    >
                      <View style={styles.historyContent}>
                        <Text style={styles.historyTitle} numberOfLines={2}>
                          {displayTitle}
                        </Text>
                        <View style={styles.historyMetaRow}>
                          <View style={styles.historyProjectChip}>
                            <AppIcon name="folder" size={11} color={ui.textMuted} />
                            <Text style={styles.historyProjectText} numberOfLines={1}>
                              {projectLabel}
                            </Text>
                          </View>
                          {!!updatedLabel && (
                            <Text style={styles.historyTime} numberOfLines={1}>
                              {updatedLabel}
                            </Text>
                          )}
                        </View>
                      </View>
                      <View style={styles.resumePill}>
                        <Text style={styles.resumeLink}>恢复</Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          </>
        )}
      </ScrollView>

      {/* 新建会话抽屉 */}
      <Modal
        visible={showCreateModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowCreateModal(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.modalSheet}>
            <View style={styles.grabber} />
            <View style={styles.rowBetween}>
              <Text style={styles.modalTitle}>新建 {agent.displayName} 会话</Text>
              <TouchableOpacity style={styles.modalCloseBtn} onPress={() => setShowCreateModal(false)}>
                <AppIcon name="close" size={18} color={ui.textMuted} />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 460 }} showsVerticalScrollIndicator={false}>
              <Text style={styles.fieldLabel}>工作目录</Text>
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
                    style={styles.outlineBtn}
                    onPress={() => browseToDir(dirListing.parentPath!)}
                  >
                    <Text style={styles.outlineBtnText}>上级</Text>
                  </TouchableOpacity>
                )}
              </View>

              {dirListing && dirListing.subdirs.length > 0 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={{ marginTop: SPACING.sm }}
                >
                  <View style={styles.rowCenter}>
                    {dirListing.subdirs.slice(0, 16).map((d) => (
                      <TouchableOpacity
                        key={d.path}
                        style={styles.dirChip}
                        onPress={() => browseToDir(d.path)}
                      >
                        <AppIcon
                          name={d.isGitRepo ? 'branch' : 'folder'}
                          size={12}
                          color={ui.textMuted}
                        />
                        <Text style={styles.dirChipText}>{d.name}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </ScrollView>
              )}

              {agentAccounts.length > 0 && (
                <>
                  <Text style={styles.fieldLabel}>绑定账号</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                    <View style={styles.rowCenter}>
                      {agentAccounts.map((acc: AgentAccountSlot) => {
                        const active = selectedSlotId === acc.slotId;
                        return (
                          <TouchableOpacity
                            key={acc.slotId}
                            style={[
                              styles.dirChip,
                              active && { borderColor: ui.primary, backgroundColor: ui.primarySoft },
                            ]}
                            onPress={() => setSelectedSlotId(acc.slotId)}
                          >
                            <Text
                              style={[
                                styles.dirChipText,
                                active && { color: ui.accentText, fontWeight: '700' },
                              ]}
                            >
                              {acc.label}
                              {acc.quotaWindows[0] ? ` · ${acc.quotaWindows[0].usedPercent}%` : ''}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </ScrollView>
                </>
              )}

              <View style={[styles.rowBetween, { marginTop: SPACING.md }]}>
                <Text style={styles.switchLabel}>使用独立 Git Worktree</Text>
                <Switch value={useWorktree} onValueChange={setUseWorktree} />
              </View>
              {useWorktree && (
                <TextInput
                  style={[styles.modalInput, { marginTop: SPACING.sm }]}
                  value={worktreeBranch}
                  onChangeText={setWorktreeBranch}
                  placeholder="新分支名，如 feat/mobile-fix"
                  placeholderTextColor={ui.textMuted}
                  autoCapitalize="none"
                />
              )}

              <Text style={styles.fieldLabel}>初始指令（可选）</Text>
              <TextInput
                style={[styles.modalInput, { minHeight: 72, textAlignVertical: 'top' }]}
                value={initialPrompt}
                onChangeText={setInitialPrompt}
                placeholder="启动后自动发送的任务内容"
                placeholderTextColor={ui.textMuted}
                multiline
              />
            </ScrollView>

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setShowCreateModal(false)}
              >
                <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.textSecondary }]}>取消</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.confirmBtn, { backgroundColor: ui.primary }]}
                onPress={handleCreateSession}
              >
                <Text style={[TYPOGRAPHY.bodyMedium, { color: '#FFFFFF' }]}>启动会话</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* 多 Agent 编排抽屉 */}
      <Modal
        visible={showPipelineModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowPipelineModal(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.modalSheet}>
            <View style={styles.grabber} />
            <View style={styles.rowBetween}>
              <Text style={styles.modalTitle}>多 Agent 编排</Text>
              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() => setShowPipelineModal(false)}
              >
                <AppIcon name="close" size={18} color={ui.textMuted} />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 460 }} showsVerticalScrollIndicator={false}>
              {(snapshot?.pipelines ?? []).map((tpl) => {
                const selected = selectedPipelineId === tpl.pipelineId;
                return (
                  <TouchableOpacity
                    key={tpl.pipelineId}
                    style={[
                      styles.pipelineOption,
                      selected && { borderColor: ui.primary, backgroundColor: ui.primarySoft },
                    ]}
                    onPress={() => setSelectedPipelineId(tpl.pipelineId)}
                  >
                    <Text style={styles.sessionTitle}>{tpl.name}</Text>
                    <Text style={[TYPOGRAPHY.caption, { color: ui.textMuted, marginTop: 4 }]}>
                      {tpl.description}
                    </Text>
                  </TouchableOpacity>
                );
              })}

              <Text style={styles.fieldLabel}>工作目录</Text>
              <TextInput
                style={styles.modalInput}
                value={cwdInput}
                onChangeText={setCwdInput}
                autoCapitalize="none"
              />
              <Text style={styles.fieldLabel}>任务目标</Text>
              <TextInput
                style={[styles.modalInput, { minHeight: 76, textAlignVertical: 'top' }]}
                value={pipelineGoal}
                onChangeText={setPipelineGoal}
                placeholder="描述需要接力完成的开发与审查任务"
                placeholderTextColor={ui.textMuted}
                multiline
              />
            </ScrollView>

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setShowPipelineModal(false)}
              >
                <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.textSecondary }]}>取消</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.confirmBtn} onPress={handleStartPipeline}>
                <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.onPrimary }]}>启动编排</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const createStyles = (ui: UiColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: ui.bg },
    pageHeader: {
      backgroundColor: ui.bg,
      borderBottomWidth: 1,
      borderBottomColor: ui.border,
      paddingHorizontal: SPACING.lg,
      paddingTop: SPACING.md,
      paddingBottom: 0,
      gap: 6,
    },
    headerTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: SPACING.sm,
    },
    titleWrap: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: SPACING.sm,
    },
    pageTitle: { ...TYPOGRAPHY.pageTitle, color: ui.text, flexShrink: 1 },
    agentTabs: { gap: 22, alignItems: 'center' },
    agentTab: { flexDirection: 'row', minHeight: 46, alignItems: 'center', gap: 6, borderBottomWidth: 2, borderBottomColor: 'transparent' },
    pending: { ...TYPOGRAPHY.caption, fontWeight: '700', color: ui.onWarning, backgroundColor: ui.warning, paddingHorizontal: 5, borderRadius: 9, overflow: 'hidden' },
    readyDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: ui.success },
    accountStrip: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: ui.bg,
      borderColor: ui.border,
      borderWidth: 1,
      borderRadius: RADIUS.md,
      paddingHorizontal: SPACING.md,
      minHeight: 44, marginBottom: 16, gap: 6,
    },
    accountStripText: { ...TYPOGRAPHY.caption, color: ui.textSecondary, flex: 1, marginRight: 8 },
    accountLink: { fontSize: 13, fontWeight: '700', color: ui.accentText },
    outlineBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      borderWidth: 1,
      borderColor: ui.border,
      backgroundColor: ui.surfaceElevated,
      paddingHorizontal: 11,
      minHeight: 44,
      borderRadius: RADIUS.sm,
    },
    outlineBtnText: { color: ui.text, fontSize: 13, fontWeight: '600' },
    newBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 13,
      minHeight: 44,
      borderRadius: RADIUS.sm,
    },
    newBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
    scroll: { flex: 1 },
    scrollContent: { padding: SPACING.lg, paddingBottom: 32 },
    sectionHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: SPACING.sm,
    },
    sectionHeader: { ...TYPOGRAPHY.sectionTitle, color: ui.text },
    sectionCount: {
      ...TYPOGRAPHY.caption,
      color: ui.textMuted,
      backgroundColor: ui.surfaceElevated,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: RADIUS.pill,
      overflow: 'hidden',
    },
    pipelineCard: {
      backgroundColor: ui.primarySoft,
      borderColor: ui.primary,
      borderWidth: 1,
      borderRadius: RADIUS.md,
      padding: SPACING.md,
      marginBottom: SPACING.lg,
    },
    pipeTitle: { color: ui.accentText, fontSize: 14, fontWeight: '700', flex: 1 },
    compactEmptyCard: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: SPACING.sm,
      backgroundColor: ui.surface,
      borderColor: ui.border,
      borderWidth: 1,
      borderRadius: RADIUS.lg,
      paddingHorizontal: SPACING.md,
      paddingVertical: 10,
    },
    compactEmptyText: {
      ...TYPOGRAPHY.caption,
      color: ui.textMuted,
      flexShrink: 1,
    },
    compactNewBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 12,
      minHeight: 38,
      borderRadius: RADIUS.md,
      flexShrink: 0,
    },
    emptyHistoryBox: {
      backgroundColor: ui.surface,
      borderColor: ui.border,
      borderWidth: 1,
      borderRadius: RADIUS.lg,
      paddingHorizontal: SPACING.lg,
      paddingVertical: SPACING.lg,
      alignItems: 'center',
    },
    sessionCard: {
      backgroundColor: ui.surface,
      borderColor: ui.border,
      borderWidth: 1,
      borderRadius: RADIUS.lg,
      padding: SPACING.lg,
      marginBottom: SPACING.md,
    },
    sessionCardWaiting: {
      borderColor: ui.warning,
      backgroundColor: ui.warningSoft,
    },
    rowBetween: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: SPACING.sm,
    },
    cardHeaderRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: SPACING.sm,
    },
    rowCenter: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    statusPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: RADIUS.pill,
      flexShrink: 0,
    },
    statusPillText: { fontSize: 12, fontWeight: '600' },
    statusDot: { width: 7, height: 7, borderRadius: 3.5 },
    sessionTitle: { ...TYPOGRAPHY.cardTitle, color: ui.text, flex: 1 },
    metaBadge: { ...TYPOGRAPHY.caption, color: ui.textMuted },
    tagsRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: SPACING.sm },
    tagChip: {
      maxWidth: '100%',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: ui.surfaceElevated,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 6,
    },
    tagChipText: { flexShrink: 1, color: ui.textSecondary, fontSize: 12, fontWeight: '500' },
    sessionTimeText: {
      fontSize: 12,
      color: ui.textMuted,
      fontVariant: ['tabular-nums'],
    },
    previewMono: {
      ...TYPOGRAPHY.mono,
      marginTop: SPACING.md,
      color: ui.codeText,
      backgroundColor: ui.codeBg,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: RADIUS.sm,
      overflow: 'hidden',
    },
    cardFooter: {
      marginTop: SPACING.md,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    approveChip: {
      backgroundColor: ui.warning,
      paddingHorizontal: 12,
      minHeight: 44,
      borderRadius: RADIUS.sm,
      justifyContent: 'center',
    },
    approveChipText: { color: ui.onWarning, fontSize: 13, fontWeight: '800' },
    cardActionBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      minHeight: 44,
      borderRadius: RADIUS.sm,
      backgroundColor: ui.surfaceElevated,
    },
    cardActionText: { color: ui.textSecondary, fontSize: 13, fontWeight: '600' },
    groupedCard: {
      backgroundColor: ui.surface,
      borderColor: ui.border,
      borderWidth: 1,
      borderRadius: RADIUS.lg,
      overflow: 'hidden',
    },
    historyRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: SPACING.lg,
      paddingVertical: 14,
      gap: SPACING.md,
    },
    historyRowDivider: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: ui.border,
    },
    historyContent: { flex: 1, minWidth: 0 },
    historyTitle: {
      fontSize: 15,
      fontWeight: '600',
      lineHeight: 21,
      color: ui.text,
    },
    historyMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 8,
      marginTop: 7,
    },
    historyProjectChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: ui.surfaceElevated,
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 6,
      maxWidth: '60%',
    },
    historyProjectText: {
      fontSize: 12,
      fontWeight: '500',
      color: ui.textSecondary,
      flexShrink: 1,
    },
    historyTime: {
      fontSize: 12,
      color: ui.textMuted,
      fontVariant: ['tabular-nums'],
    },
    resumePill: {
      backgroundColor: ui.primarySoft,
      paddingHorizontal: 12,
      minHeight: 34,
      borderRadius: RADIUS.pill,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    resumeLink: { color: ui.accentText, fontSize: 13, fontWeight: '700' },
    modalBackdrop: {
      flex: 1,
      backgroundColor: ui.scrim,
      justifyContent: 'flex-end',
    },
    modalSheet: {
      backgroundColor: ui.surface,
      borderTopLeftRadius: RADIUS.xl,
      borderTopRightRadius: RADIUS.xl,
      paddingHorizontal: SPACING.xl,
      paddingTop: SPACING.sm,
      paddingBottom: SPACING.xl,
      borderTopWidth: 1,
      borderColor: ui.border,
    },
    grabber: {
      alignSelf: 'center',
      width: 36,
      height: 4,
      borderRadius: 2,
      backgroundColor: ui.borderStrong,
      marginBottom: SPACING.md,
    },
    modalTitle: { ...TYPOGRAPHY.cardTitle, fontSize: 18, color: ui.text },
    modalCloseBtn: {
      width: 32,
      minHeight: 44,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
    },
    fieldLabel: {
      ...TYPOGRAPHY.caption,
      color: ui.textMuted,
      fontWeight: '700',
      marginTop: SPACING.md,
      marginBottom: 6,
    },
    switchLabel: { ...TYPOGRAPHY.bodyMedium, color: ui.text },
    modalInput: {
      backgroundColor: ui.bg,
      borderColor: ui.border,
      borderWidth: 1,
      borderRadius: RADIUS.md,
      paddingHorizontal: SPACING.md,
      paddingVertical: 10,
      color: ui.text,
      fontSize: 14,
    },
    dirChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: ui.bg,
      borderColor: ui.border,
      borderWidth: 1,
      paddingHorizontal: 10,
      height: 34,
      borderRadius: RADIUS.sm,
    },
    dirChipText: { color: ui.text, fontSize: 13, fontWeight: '500' },
    pipelineOption: {
      backgroundColor: ui.bg,
      borderColor: ui.border,
      borderWidth: 1,
      borderRadius: RADIUS.md,
      padding: SPACING.md,
      marginTop: SPACING.sm,
    },
    modalActions: {
      flexDirection: 'row',
      gap: SPACING.sm,
      marginTop: SPACING.lg,
    },
    cancelBtn: {
      flex: 1,
      height: 46,
      borderRadius: RADIUS.md,
      backgroundColor: ui.surfaceElevated,
      alignItems: 'center',
      justifyContent: 'center',
    },
    confirmBtn: {
      flex: 1.5,
      height: 46,
      borderRadius: RADIUS.md,
      backgroundColor: ui.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
