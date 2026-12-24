import { useAgentModels } from './useAgentModels';
import { planModelArguments, withoutModelOptions } from '@agent-mobile/protocol';
import { ModelRouteHint } from './ModelRoutingScreen';
import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Modal, KeyboardAvoidingView, Platform,
  Alert,
  AppState,
  Keyboard,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import Animated, {
  FadeOut,
} from 'react-native-reanimated';
import { cleanTerminalPreview } from '@agent-mobile/protocol';
import type {
  AgentAccountSlot,
  AgentProfileConfig,
  HistoricalSessionEntry,
  PipelineRunState,
  TerminalSessionSummary,
} from '@agent-mobile/protocol';
import {
  detectLaunchPresetId,
  formatModelLabel,
  getLaunchPresetsForAgent,
} from '../agentPresets';
import { getHomeQuotaBadges } from '../homeQuota';
import {
  HISTORY_TIME_OPTIONS,
  countHistoricalSessionsByTime,
  filterHistoricalSessions,
  getHistoryTimeOption,
  type HistoryTimeFilter,
} from '../historyFilter';
import { useStableSafeAreaInsets } from '../layoutHooks';
import { DURATION, enterUp, haptic } from '../motion';
import { EMPTY_HISTORY_LIST, useAgentMobileStore } from '../store';
import {
  RADIUS,
  SPACING,
  TYPOGRAPHY,
  cardElevation,
  useAppTheme,
  type UiColors,
} from '../theme';
import {
  formatLocalDateTime,
  formatProjectLabel,
  formatReadableSessionTitle,
} from '../sessionFormat';
import {
  ALL_AGENTS_ID,
  formatAgentSummaryNote,
  getDesktopSessionKind,
  getMobileSessionKind,
  getStatusVisualMeta,
  isVisibleMobileSession,
  sessionSortWeight,
  summarizeAgentRuntimeCounts,
  summarizeAttentionCounts,
  type AttentionKind,
  type AttentionTarget,
} from '../sessionStatus';
import { AgentIcon } from './AgentIcon';
import { AppIcon } from './AppIcons';
import { ChoiceSheet } from './ChoiceSheet';
import { CollapsibleSessionSection, type SessionSectionKey } from './CollapsibleSessionSection';
import { DirectoryTreePicker } from './DirectoryTreePicker';
import { PressableScale, PulseDot } from './motion';

const desktopTurnLabel = {
  running: '执行中', completed: '已完成一轮 · 待输入', ready: '待输入 · 未确认完成',
  waiting: '等待权限或输入', interrupted: '异常或中断', unknown: '执行状态未知',
} as const;

const observeReasons = {
  disabled: ['电脑端未开启观察', '可在 Mac 终端运行 am observe enable 开启。只有已配对设备可以只读查看准确对应的本地 Orca 会话。'],
  unavailable: ['电脑端观察服务不可用', '请确认 Orca 正在运行、宿主已升级。不会打开其他终端。'],
  no_process: ['找不到该会话的本地进程', '可能是会话结束、权限不足或终端没有提供绑定信息。不会打开其他终端。'],
  ambiguous: ['无法唯一对应这个终端', '检测到多个候选，保留只读保护，不会自动选一个。'],
  no_local_pane: ['找不到对应的本地 Orca 窗口', '此会话可能不是在本地 Orca 中运行，或窗口已关闭。不会打开其他终端。'],
} as const;

const INITIAL_HISTORY_RENDER_COUNT = 40;

export const AgentSessionsScreen = React.memo(function AgentSessionsScreen({
  agent,
  pageHeader,
  expandedSections,
  onToggleSection,
  onObserveExternal,
  onRequestHandoff,
  onOpenPipeline,
  onOpenModelRouting,
}: {
  agent: AgentProfileConfig | null;
  pageHeader?: React.ReactNode;
  expandedSections: Record<SessionSectionKey, boolean>;
  onToggleSection: (key: SessionSectionKey) => void;
  onObserveExternal: (agentId: string, initialPane: string, paneIds: string[]) => void;
  onRequestHandoff: (session: TerminalSessionSummary) => void;
  onOpenPipeline: (cwd: string) => void;
  onOpenModelRouting: () => void;
}) {
  const { ui } = useAppTheme();
  const { fontScale, width } = useWindowDimensions();
  const insets = useStableSafeAreaInsets();
  const styles = useMemo(() => createStyles(ui), [ui]);

  const snapshot = useAgentMobileStore((s) => s.snapshot);
  const hostOnline = useAgentMobileStore((s) => s.hostOnline);
  const historyByAgent = useAgentMobileStore((s) => s.historyByAgent);
  const historyLoadingByAgent = useAgentMobileStore((s) => s.historyLoadingByAgent);
  const historyLoadedByAgent = useAgentMobileStore((s) => s.historyLoadedByAgent);
  const completedMobileSessions = useAgentMobileStore((s) => s.completedMobileSessions);
  const loadHistory = useAgentMobileStore((s) => s.loadHistoryForAgent);
  const upsertSessionSummary = useAgentMobileStore((s) => s.upsertSessionSummary);
  const openSessionWorkspace = useAgentMobileStore((s) => s.openSessionWorkspace);
  const setActiveTab = useAgentMobileStore((s) => s.setActiveTab);
  const callRpc = useAgentMobileStore((s) => s.callRpc);

  const isAllMode = agent === null;
  const scopeKey = agent?.id ?? ALL_AGENTS_ID;
  const enabled = useMemo(
    () => (snapshot?.agents ?? []).filter((a) => a.enabledInTabBar).sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshot?.agents],
  );
  const agentById = useMemo(
    () => new Map((snapshot?.agents ?? []).map((a) => [a.id, a])),
    [snapshot?.agents],
  );
  const shortLabelFor = (agentId: string) => agentById.get(agentId)?.shortLabel ?? agentId;
  const historyAgents = useMemo(
    () => (isAllMode ? enabled.filter((a) => a.supportsResumeHistory) : agent.supportsResumeHistory ? [agent] : []),
    [isAllMode, enabled, agent],
  );
  const supportsResumeHistory = historyAgents.length > 0;
  const historyLoading = isAllMode
    ? historyAgents.some((a) => Boolean(historyLoadingByAgent[a.id]))
    : Boolean(historyLoadingByAgent[agent.id]);
  const historyLoaded = isAllMode
    ? historyAgents.some((a) => Boolean(historyLoadedByAgent[a.id]))
    : Boolean(historyLoadedByAgent[agent.id]);
  const history = useMemo(() => {
    if (!isAllMode) return historyByAgent[agent.id] ?? EMPTY_HISTORY_LIST;
    const seen = new Set<string>();
    const combined: HistoricalSessionEntry[] = [];
    for (const item of historyAgents) {
      for (const row of historyByAgent[item.id] ?? EMPTY_HISTORY_LIST) {
        const k = `${row.agentId}:${row.resumeId}`;
        if (seen.has(k)) continue;
        seen.add(k);
        combined.push(row);
      }
    }
    return combined;
  }, [isAllMode, agent, historyAgents, historyByAgent]);

  const fallbackCreateAgent = enabled.find((a) => a.installedOnHost) ?? enabled[0]!;
  const [createAgentId, setCreateAgentId] = useState<string>(() => agent?.id ?? fallbackCreateAgent.id);
  const createAgent = agent ?? agentById.get(createAgentId) ?? fallbackCreateAgent;

  const [refreshing, setRefreshing] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [launchingKey, setLaunchingKey] = useState<string | null>(null);
  const launching = useRef(false);
  const prewarmedRef = useRef(false);
  const [cwdInput, setCwdInput] = useState(snapshot?.recentDirs[0] ?? '~');
  const [useWorktree, setUseWorktree] = useState(false);
  const [worktreeBranch, setWorktreeBranch] = useState('');
  const [selectedSlotId, setSelectedSlotId] = useState<string | undefined>(undefined);
  const [selectedLaunchArgs, setSelectedLaunchArgs] = useState<string[]>(createAgent.defaultArgs ?? []);
  const [selectedLaunchPresetId, setSelectedLaunchPresetId] = useState<string>(() =>
    detectLaunchPresetId(createAgent.id, createAgent.defaultArgs ?? [], createAgent.defaultLaunchPreset),
  );
  const [selectedModel, setSelectedModel] = useState<string>('');
  const [launchDropdownOpen, setLaunchDropdownOpen] = useState(false);
  const [modelDropdownOpen, setModelDropdownOpen] = useState(false);

  const [initialPrompt, setInitialPrompt] = useState('');
  const [historyQuery, setHistoryQuery] = useState('');
  const deferredHistoryQuery = useDeferredValue(historyQuery);
  const [historyTimeFilter, setHistoryTimeFilter] = useState<HistoryTimeFilter>('all');
  const [historyRenderLimit, setHistoryRenderLimit] = useState(INITIAL_HISTORY_RENDER_COUNT);
  const [showHistoryTimePicker, setShowHistoryTimePicker] = useState(false);
  const [historySearchFocused, setHistorySearchFocused] = useState(false);
  const [historyClockTick, setHistoryClockTick] = useState(() => Date.now());
  const historySearchInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  useEffect(() => {
    setHistoryQuery('');
    setHistoryTimeFilter('all');
    setHistoryRenderLimit(INITIAL_HISTORY_RENDER_COUNT);
    setShowHistoryTimePicker(false);
  }, [scopeKey]);

  useEffect(() => {
    setHistoryRenderLimit(INITIAL_HISTORY_RENDER_COUNT);
  }, [deferredHistoryQuery, historyTimeFilter]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setHistoryClockTick(Date.now());
    });
    return () => subscription.remove();
  }, []);

  // Fetch active agent history (or all enabled agents in All-Agents mode) on mount / tab switch / reconnect
  const historyAgentIdsKey = historyAgents.map((a) => a.id).join(',');
  useEffect(() => {
    if (!hostOnline) return;
    if (isAllMode) {
      for (const a of historyAgents) {
        void loadHistory(a.id, a.id === 'agy' || a.id === 'codex' || a.id === 'claude' || !historyLoadedByAgent[a.id]);
      }
      return;
    }
    void loadHistory(agent.id, agent.id === 'agy' || agent.id === 'codex' || agent.id === 'claude' || !historyLoaded);
    if (!prewarmedRef.current && snapshot?.agents) {
      prewarmedRef.current = true;
      const others = snapshot.agents.filter(
        (a) => a.enabledInTabBar && a.supportsResumeHistory && a.id !== agent.id,
      );
      const timers = others.map((other, idx) =>
        setTimeout(() => {
          void loadHistory(other.id);
        }, 250 * (idx + 1)),
      );
      return () => timers.forEach(clearTimeout);
    }
  }, [scopeKey, isAllMode, historyAgentIdsKey, hostOnline, loadHistory]);

  const activeSessions = useMemo(
    () =>
      (snapshot?.sessions ?? [])
        .filter((s) => (isAllMode ? s.agentId !== 'shell' : s.agentId === agent.id) && isVisibleMobileSession(s))
        .sort(
          (a, b) =>
            sessionSortWeight(getMobileSessionKind(a, completedMobileSessions)) -
              sessionSortWeight(getMobileSessionKind(b, completedMobileSessions)) ||
            (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0),
        ),
    [snapshot?.sessions, isAllMode, agent, completedMobileSessions],
  );
  const activeResumeIds = useMemo(
    () => new Set(activeSessions.map((s) => s.resumeToken).filter((t): t is string => Boolean(t))),
    [activeSessions],
  );
  const agentAccounts = useMemo(
    () => (snapshot?.accounts ?? []).filter((a) => a.agentId === createAgent.id),
    [snapshot?.accounts, createAgent.id],
  );
  const headerDefaultAccount = useMemo(
    () =>
      agent
        ? (snapshot?.accounts ?? []).find((a) => a.agentId === agent.id && a.isDefaultActive) ??
          (snapshot?.accounts ?? []).find((a) => a.agentId === agent.id)
        : undefined,
    [agent, snapshot?.accounts],
  );
  const quotaBadges = useMemo(
    () => (agent ? getHomeQuotaBadges(headerDefaultAccount?.quotaWindows) : []),
    [agent, headerDefaultAccount?.quotaWindows],
  );

  const dedupedHistory = useMemo(
    () => history.filter((h) => !activeResumeIds.has(h.resumeId)),
    [history, activeResumeIds],
  );
  const externalActiveSessions = useMemo(
    () =>
      hostOnline
        ? dedupedHistory
            .filter((h) => h.externallyActive)
            .sort(
              (a, b) =>
                sessionSortWeight(getDesktopSessionKind(a)) - sessionSortWeight(getDesktopSessionKind(b)) ||
                (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0),
            )
        : [],
    [hostOnline, dedupedHistory],
  );
  const globalAttention = useMemo(
    () => summarizeAttentionCounts(snapshot?.sessions ?? [], historyByAgent, completedMobileSessions, undefined, hostOnline),
    [snapshot?.sessions, historyByAgent, completedMobileSessions, hostOnline],
  );
  const globalRuntime = useMemo(
    () => summarizeAgentRuntimeCounts(snapshot?.sessions ?? [], historyByAgent, completedMobileSessions, undefined, hostOnline),
    [snapshot?.sessions, historyByAgent, completedMobileSessions, hostOnline],
  );
  const otherAgentsAttention = useMemo(() => {
    if (isAllMode) return { interrupted: 0, waiting: 0, completed: 0, total: 0 };
    let interrupted = 0, waiting = 0, completed = 0;
    for (const item of enabled) {
      if (item.id === agent.id) continue;
      const sum = summarizeAttentionCounts(snapshot?.sessions ?? [], historyByAgent, completedMobileSessions, item.id, hostOnline);
      interrupted += sum.interrupted;
      waiting += sum.waiting;
      completed += sum.completed;
    }
    return { interrupted, waiting, completed, total: interrupted + waiting + completed };
  }, [isAllMode, enabled, agent, snapshot?.sessions, historyByAgent, completedMobileSessions, hostOnline]);

  const handleLocateTarget = (target?: AttentionTarget) => {
    if (!target) return;
    Keyboard.dismiss();
    haptic.selection();
    if (target.source === 'mobile') {
      if (!isAllMode && target.agentId && target.agentId !== agent.id) {
        setActiveTab({ kind: 'agent', agentId: target.agentId });
      }
      if (!expandedSections.phone) onToggleSection('phone');
      openSessionWorkspace(target.sessionId);
      return;
    }
    if (!isAllMode && target.agentId && target.agentId !== agent.id) {
      setActiveTab({ kind: 'agent', agentId: target.agentId });
    }
    if (!expandedSections.desktop) onToggleSection('desktop');
    if (target.observationId) {
      const targetRows = historyByAgent[target.agentId] ?? [];
      const paneIds = targetRows.flatMap((e) => (e.externallyActive && e.observationId ? [e.observationId] : []));
      onObserveExternal(
        target.agentId,
        target.observationId,
        paneIds.includes(target.observationId) ? paneIds : [target.observationId],
      );
    }
  };
  const pastHistorySessions = useMemo(
    () =>
      dedupedHistory
        .filter((h) => !h.externallyActive)
        .sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0)),
    [dedupedHistory],
  );
  const isHistoryFiltered = deferredHistoryQuery.trim().length > 0 || historyTimeFilter !== 'all';
  const filteredHistorySessions = useMemo(
    () =>
      filterHistoricalSessions(pastHistorySessions, {
        query: deferredHistoryQuery,
        timeFilter: historyTimeFilter,
        agentShortLabel: agent?.shortLabel,
        resolveAgentLabel: isAllMode ? shortLabelFor : undefined,
        nowMs: Math.max(historyClockTick, Date.now()),
      }),
    [pastHistorySessions, deferredHistoryQuery, historyTimeFilter, agent, isAllMode, agentById, historyClockTick],
  );
  const visibleHistorySessions = useMemo(
    () => filteredHistorySessions.slice(0, historyRenderLimit),
    [filteredHistorySessions, historyRenderLimit],
  );
  const remainingHistoryCount = Math.max(0, filteredHistorySessions.length - visibleHistorySessions.length);
  const historyTimeCounts = useMemo(
    () =>
      showHistoryTimePicker
        ? countHistoricalSessionsByTime(pastHistorySessions, {
            query: deferredHistoryQuery,
            agentShortLabel: agent?.shortLabel,
            resolveAgentLabel: isAllMode ? shortLabelFor : undefined,
            nowMs: Math.max(historyClockTick, Date.now()),
          })
        : null,
    [showHistoryTimePicker, pastHistorySessions, deferredHistoryQuery, agent, isAllMode, agentById, historyClockTick],
  );
  const selectedHistoryTimeOption = getHistoryTimeOption(historyTimeFilter);

  const handleRefresh = async () => {
    setRefreshing(true);
    setHistoryClockTick(Date.now());
    try {
      await Promise.allSettled([
        callRpc('host.getSnapshot', {}).then((snap) => {
          if (snap && typeof snap === 'object') {
            useAgentMobileStore.setState({ snapshot: snap as NonNullable<typeof snapshot> });
          }
        }),
        ...(isAllMode ? historyAgents.map((a) => loadHistory(a.id, true)) : [loadHistory(agent.id, true)]),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  const launchPresets = useMemo(() => getLaunchPresetsForAgent(createAgent.id), [createAgent.id]);
  const models = useAgentModels(createAgent, showCreateModal, selectedSlotId);
  const { presets: modelPresets, dynamic: dynamicModels } = models;
  const selectedPlan = planModelArguments(createAgent.id, selectedLaunchArgs, selectedModel, createAgent.defaultModel);
  const namedModel = (id?: string) => modelPresets.find(m => m.value === id)?.label ?? formatModelLabel(createAgent.id, id);
  const modelButtonLabel = selectedModel.trim() ? namedModel(selectedPlan.model.configured ?? selectedModel.trim())
    : selectedPlan.model.configured ? `${selectedPlan.model.source === 'arguments' ? '启动参数' : '跟随设置'} · ${namedModel(selectedPlan.model.configured)}` : '跟随默认模型';

  const applyCreateAgentDefaults = (target: AgentProfileConfig) => {
    const accounts = (snapshot?.accounts ?? []).filter((a) => a.agentId === target.id);
    const defAcc = accounts.find((a) => a.isDefaultActive) ?? accounts[0];
    setCreateAgentId(target.id);
    setSelectedSlotId(defAcc?.slotId);
    setSelectedLaunchArgs(target.defaultArgs ?? []);
    setSelectedLaunchPresetId(
      detectLaunchPresetId(target.id, target.defaultArgs ?? [], target.defaultLaunchPreset),
    );
    setSelectedModel('');
    setLaunchDropdownOpen(false);
    setModelDropdownOpen(false);
  };

  const openNewSessionSheet = () => {
    Keyboard.dismiss();
    const startDir = snapshot?.recentDirs[0] ?? '~';
    setCwdInput(startDir);
    applyCreateAgentDefaults(agent ?? createAgent);
    setShowCreateModal(true);
  };

  const openPipeline = () => {
    Keyboard.dismiss();
    onOpenPipeline(cwdInput && cwdInput !== '~' ? cwdInput : snapshot?.recentDirs[0] ?? '~');
  };

  const handleCreateSession = async () => {
    if (launching.current) return;
    if (selectedPlan.invalid) { Alert.alert('模型编号无效', '请重新选择模型。'); return; }
    Keyboard.dismiss();
    launching.current = true;
    setLaunchingKey('create');
    haptic.light();
    try {
      const res = await callRpc<{ session: TerminalSessionSummary }>('session.create', {
        agentId: createAgent.id,
        cwd: cwdInput.trim() || '~',
        accountSlotId: selectedSlotId,
        launchArgs: selectedLaunchArgs,
        model: selectedModel.trim() || undefined,
        worktreeBranch: useWorktree && worktreeBranch.trim() ? worktreeBranch.trim() : undefined,
        initialPrompt: initialPrompt.trim() || undefined,
        cols: 72,
        rows: 30,
      });
      upsertSessionSummary(res.session);
      setShowCreateModal(false);
      setInitialPrompt('');
      setWorktreeBranch('');
      haptic.success();
      openSessionWorkspace(res.session.sessionId);
    } catch (err) {
      Alert.alert('启动失败', err instanceof Error ? err.message : '无法启动会话');
    } finally {
      launching.current = false;
      setLaunchingKey(null);
    }
  };

  const handleResumeHistory = async (item: HistoricalSessionEntry, displayTitle: string) => {
    if (launching.current) return;
    Keyboard.dismiss();
    launching.current = true;
    setLaunchingKey(item.resumeId);
    haptic.selection();
    try {
      const itemAccounts = (snapshot?.accounts ?? []).filter((a) => a.agentId === item.agentId);
      const itemDefaultAccount = itemAccounts.find((a) => a.isDefaultActive) ?? itemAccounts[0];
      const res = await callRpc<{ session: TerminalSessionSummary }>('session.resume', {
        agentId: item.agentId,
        cwd: item.cwd,
        resumeId: item.resumeId,
        title: displayTitle,
        resumeArgs: item.resumeArgs,
        accountSlotId: itemDefaultAccount?.slotId,
        cols: 72,
        rows: 30,
      });
      upsertSessionSummary(res.session);
      haptic.success();
      openSessionWorkspace(res.session.sessionId);
    } catch (err) {
      Alert.alert('恢复失败', err instanceof Error ? err.message : '无法恢复历史会话');
    } finally {
      launching.current = false;
      setLaunchingKey(null);
    }
  };

  const handleQuickApprove = async (s: TerminalSessionSummary) => {
    const firstAct = s.pendingApproval?.quickActions[0];
    if (!firstAct) return;
    try {
      await callRpc('pty.key', { sessionId: s.sessionId, sequence: firstAct.keysToSend });
      haptic.success();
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

  const [showAgentPicker, setShowAgentPicker] = useState(false);
  const activePipelines = (snapshot?.activePipelines ?? []).filter((p) => p.status !== 'completed');
  const visibleLaunchArgs = withoutModelOptions(selectedLaunchArgs);
  const selectedLaunchLabel =
    launchPresets.find((p) => p.id === selectedLaunchPresetId)?.label ??
    (visibleLaunchArgs.length > 0 ? `自定义 (${visibleLaunchArgs.join(' ')})` : '标准模式');

  return (
    <View style={styles.root}>
      <Animated.ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        showsVerticalScrollIndicator={false}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={ui.primary}
          />
        }
      >
        {pageHeader}
        <View style={styles.pageHeader}>
          <View style={styles.headerTopRow}>
            <View style={styles.titleWrap}>
              <Text style={styles.pageTitle} numberOfLines={1}>会话</Text>
            </View>
            <View style={styles.rowCenter}>
              <PressableScale
                style={styles.outlineBtn}
                onPress={onOpenModelRouting}
                accessibilityRole="button"
                testID="agent-open-model-routing"
              >
                <Text style={styles.outlineBtnText}>模型路由</Text>
              </PressableScale>
              <PressableScale
                style={styles.outlineBtn}
                activeOpacity={0.78}
                onPress={openPipeline}
                testID="agent-open-pipeline"
              >
                <AppIcon name="workflow" size={15} color={ui.textSecondary} />
                <Text style={styles.outlineBtnText}>编排</Text>
              </PressableScale>
              {activeSessions.length > 0 && <PressableScale
                style={[styles.newBtn, { backgroundColor: ui.primary }]}
                activeOpacity={0.85}
                onPress={openNewSessionSheet}
                testID="agent-open-create"
              >
                <AppIcon name="plus" size={15} color="#FFFFFF" />
                <Text style={styles.newBtnText}>新建</Text>
              </PressableScale>}
            </View>
          </View>

          <View style={styles.agentPickerRow}>
            <PressableScale accessibilityRole="button" testID="agent-picker"
              accessibilityLabel="选择 Agent" style={[styles.outlineBtn, styles.agentPickerButton]}
              onPress={() => { Keyboard.dismiss(); setShowAgentPicker(true); }}>
              <Text numberOfLines={1} style={[styles.outlineBtnText, { flexShrink: 1 }]}>
                {agent ? agent.displayName : '全部 Agent'}
              </Text>
              {otherAgentsAttention.total > 0 && (
                <View
                  testID="agent-picker-attention-dot"
                  style={[
                    styles.agentAlertDot,
                    {
                      backgroundColor:
                        otherAgentsAttention.interrupted > 0
                          ? ui.danger
                          : otherAgentsAttention.waiting > 0
                            ? ui.warning
                            : ui.success,
                    },
                  ]}
                />
              )}
              <AppIcon name="chevronDown" size={16} color={ui.textSecondary} />
            </PressableScale>
            {quotaBadges.length > 0 && (
              <PressableScale accessibilityRole="button" testID="home-quota-badges"
                accessibilityLabel={quotaBadges.map(item => `${item.label}剩余 ${item.remaining}%`).join('，')}
                style={[styles.quotaBadges, (fontScale > 1.45 || width < 330) && styles.quotaBadgesStacked]}
                scaleTo={0.98} onPress={() => setActiveTab({ kind: 'quota' })}>
                {quotaBadges.map(item => (
                  <View key={item.key} style={[styles.quotaBadge, item.remaining === 0 && { backgroundColor: ui.surfaceElevated }]}
                    testID={`home-quota-${item.key}`}>
                    <Text numberOfLines={1} style={styles.quotaBadgeLabel}>{item.label}</Text>
                    <Text numberOfLines={1} style={[styles.quotaBadgeValue, item.remaining === 0 && { color: ui.text }]}>
                      {item.remaining}%
                    </Text>
                  </View>
                ))}
              </PressableScale>
            )}
          </View>

          {globalAttention.total > 0 && (
            <View style={styles.attentionStrip} testID="session-attention-strip">
              {(['waiting', 'interrupted', 'completed'] as const).map((kind: AttentionKind) => {
                const count = globalAttention[kind];
                if (!count) return null;
                const meta = getStatusVisualMeta(kind, ui);
                return (
                  <PressableScale
                    key={kind}
                    testID={`attention-pill-${kind}`}
                    accessibilityRole="button"
                    accessibilityLabel={`定位${meta.shortLabel}会话，共 ${count} 个`}
                    style={[
                      styles.attentionPill,
                      { backgroundColor: meta.softBg, borderColor: meta.color },
                    ]}
                    scaleTo={0.96}
                    onPress={() => handleLocateTarget(globalAttention.firstTarget[kind])}
                  >
                    {meta.icon && <AppIcon name={meta.icon} size={13} color={meta.color} />}
                    <Text style={[styles.attentionPillText, { color: meta.color }]}>
                      {meta.shortLabel} {count}
                    </Text>
                  </PressableScale>
                );
              })}
            </View>
          )}
        </View>

        {activePipelines.map((pipe) => {
          const tpl = snapshot?.pipelines.find((p) => p.pipelineId === pipe.pipelineId);
          const currentStep = tpl?.steps[pipe.currentStepIndex];
          const nextStep = tpl?.steps[pipe.currentStepIndex + 1];
          return (
            <View key={pipe.runId} style={styles.pipelineCard}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.pipeTitle} numberOfLines={1}>
                    {pipe.pipelineName} ({pipe.currentStepIndex + 1}/{pipe.totalSteps})
                  </Text>
                  {!!currentStep && (
                    <Text style={styles.pipeSub} numberOfLines={1}>
                      当前：{currentStep.roleTitle}
                      {nextStep ? ` → 下一步：${nextStep.roleTitle}` : ' · 最后一棒'}
                    </Text>
                  )}
                </View>
                <PressableScale
                  style={styles.approveChip}
                  activeOpacity={0.82}
                  haptic="medium"
                  onPress={() => handleAdvancePipeline(pipe.runId)}
                >
                  <Text style={styles.approveChipText}>{nextStep ? '下一棒' : '完成'}</Text>
                </PressableScale>
              </View>
            </View>
          );
        })}

        <CollapsibleSessionSection id="phone" title="手机端运行中" count={activeSessions.length}
          expanded={expandedSections.phone} onToggle={() => onToggleSection('phone')}>
        {activeSessions.length === 0 ? (
          <View style={styles.compactEmptyCard}>
            <View style={[styles.rowCenter, { flex: 1 }]}>
              <AppIcon name="sessions" size={18} color={ui.textMuted} />
              <Text style={styles.compactEmptyText} numberOfLines={1}>
                暂无手机端活跃会话
              </Text>
            </View>
            <PressableScale
              style={[styles.compactNewBtn, { backgroundColor: ui.primary }]}
              activeOpacity={0.85}
              onPress={openNewSessionSheet}
              testID="agent-open-create"
            >
              <AppIcon name="plus" size={14} color="#FFFFFF" />
              <Text style={styles.newBtnText}>{agent ? `新建 ${agent.shortLabel}` : '新建会话'}</Text>
            </PressableScale>
          </View>
        ) : (
          activeSessions.map((sess, idx) => {
            const kind = getMobileSessionKind(sess, completedMobileSessions);
            const meta = getStatusVisualMeta(kind, ui, { exitCode: sess.exitCode, origin: 'mobile' });
            const isWaiting = kind === 'waiting';
            const isAbnormal = kind === 'interrupted';
            const isDone = kind === 'completed';
            const projectLabel = formatProjectLabel(sess.cwd);
            const sessAgentLabel = shortLabelFor(sess.agentId);
            const displayTitle = formatReadableSessionTitle(sess.title, sess.cwd, sessAgentLabel);
            const updatedLabel = formatLocalDateTime(sess.updatedAt);

            return (
              <Animated.View
                key={sess.sessionId}
                entering={idx < 6 ? enterUp(idx) : undefined}
                exiting={FadeOut.duration(DURATION.exitFast)}
              >
                <PressableScale
                  testID={`mobile-session-card-${sess.sessionId}`}
                  style={[
                    styles.sessionCard,
                    meta.accentBar && { borderLeftWidth: 3.5, borderLeftColor: meta.color },
                    isWaiting && styles.sessionCardWaiting,
                    isAbnormal && { borderColor: ui.dangerBorder, borderWidth: 1 },
                    isDone && { borderColor: ui.successBorder, borderWidth: 1 },
                  ]}
                  scaleTo={0.99}
                  activeOpacity={0.86}
                  onPress={() => openSessionWorkspace(sess.sessionId)}
                >
                  <View style={styles.cardHeaderRow}>
                    <Text style={styles.sessionTitle} numberOfLines={2}>
                      {displayTitle}
                    </Text>
                    <View
                      testID={`mobile-session-state-${sess.sessionId}`}
                      style={[styles.statusPill, { backgroundColor: meta.softBg }]}
                    >
                      {meta.icon ? (
                        <AppIcon name={meta.icon} size={13} color={meta.color} />
                      ) : (
                        <PulseDot color={meta.color} size={7} active={meta.pulse} ringScale={2} />
                      )}
                      <Text style={[styles.statusPillText, { color: meta.color }]}>
                        {meta.label}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.tagsRow}>
                    {isAllMode && (
                      <View style={[styles.tagChip, { backgroundColor: ui.primarySoft }]}>
                        <AgentIcon id={sess.agentId} size={12} />
                        <Text numberOfLines={1} style={[styles.tagChipText, { color: ui.accentText, fontWeight: '600' }]}>
                          {sessAgentLabel}
                        </Text>
                      </View>
                    )}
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

                  <ModelRouteHint agentId={sess.agentId} model={sess.modelLaunch} compact />
                  {!!(sess.pendingApproval?.summary || sess.lastLinePreview) && (
                    <Text style={styles.previewMono} numberOfLines={2}>
                      {cleanTerminalPreview(sess.pendingApproval?.summary || sess.lastLinePreview)}
                    </Text>
                  )}

                  <View style={styles.cardFooter}>
                    {isWaiting && sess.pendingApproval ? (
                      <PressableScale
                        style={styles.approveChip}
                        activeOpacity={0.82}
                        haptic="medium"
                        onPress={() => handleQuickApprove(sess)}
                      >
                        <Text style={styles.approveChipText}>允许执行</Text>
                      </PressableScale>
                    ) : isAbnormal ? (
                      <PressableScale
                        style={[styles.cardActionBtn, { backgroundColor: ui.dangerSoft }]}
                        activeOpacity={0.82}
                        onPress={() => openSessionWorkspace(sess.sessionId)}
                      >
                        <Text style={[styles.cardActionText, { color: ui.danger }]}>查看异常输出</Text>
                      </PressableScale>
                    ) : (
                      <View />
                    )}
                    <View style={styles.rowCenter}>
                      <PressableScale
                        style={styles.cardActionBtn}
                        activeOpacity={0.78}
                        onPress={() => onRequestHandoff(sess)}
                      >
                        <AppIcon name="transfer" size={13} color={ui.textSecondary} />
                        <Text style={styles.cardActionText}>转移</Text>
                      </PressableScale>
                      <PressableScale
                        style={styles.cardActionBtn}
                        activeOpacity={0.78}
                        haptic="warning"
                        onPress={() => handleKillSession(sess.sessionId)}
                      >
                        <Text style={[styles.cardActionText, { color: ui.danger }]}>关闭</Text>
                      </PressableScale>
                    </View>
                  </View>
                </PressableScale>
              </Animated.View>
            );
          })
        )}

        </CollapsibleSessionSection>

        <CollapsibleSessionSection id="desktop" title="电脑端运行中" count={externalActiveSessions.length}
          expanded={expandedSections.desktop} onToggle={() => onToggleSection('desktop')} separated>
          {externalActiveSessions.length === 0 ? (
            <View style={styles.emptyHistoryBox}>
              <Text style={styles.compactEmptyText}>暂无电脑端运行中的会话</Text>
            </View>
          ) : (
            <View style={styles.groupedCard}>
              {externalActiveSessions.map((h, idx) => {
                const rowAgentLabel = shortLabelFor(h.agentId);
                const displayTitle = formatReadableSessionTitle(h.title, h.cwd, rowAgentLabel);
                const projectLabel = formatProjectLabel(h.cwd);
                const updatedLabel = formatLocalDateTime(h.updatedAt);
                const kind = getDesktopSessionKind(h);
                const meta = getStatusVisualMeta(kind, ui, { origin: 'desktop' });
                return (
                  <Animated.View key={`${h.agentId}:${h.resumeId}`} entering={idx < 6 ? enterUp(idx) : undefined}>
                    <PressableScale
                      testID={'observe-running-' + h.resumeId}
                      accessibilityRole="button" accessibilityLabel={'只读观察 ' + displayTitle}
                      onPress={async () => {
                            if (!h.observationId) {
                              if (h.agentId === 'agy' && h.agentActivity?.state === 'ready') {
                                Alert.alert('Antigravity 当前待输入', '该电脑端会话目前处于空闲待输入状态，开始执行或等待审核时可直接实时观察。');
                                return;
                              }
                              let reason = h.observationBlock;
                              if (!reason) {
                                try {
                                  const availability = await callRpc<{ status: 'disabled' | 'ready' | 'unavailable' }>('observe.list', {});
                                  reason = availability.status === 'disabled' ? 'disabled'
                                    : availability.status === 'unavailable' ? 'unavailable' : 'no_local_pane';
                                } catch { reason = 'unavailable'; }
                              }
                              const [title, message] = observeReasons[reason];
                              Alert.alert(title, message);
                              return;
                            }
                            Keyboard.dismiss();
                            onObserveExternal(
                              h.agentId,
                              h.observationId,
                              externalActiveSessions.flatMap((e) => (e.agentId === h.agentId && e.observationId ? [e.observationId] : [])),
                            );
                          }}
                      style={[
                        styles.historyRow,
                        idx < externalActiveSessions.length - 1 && styles.historyRowDivider,
                        meta.accentBar && { borderLeftWidth: 3.5, borderLeftColor: meta.color },
                      ]}
                    >
                      <View style={styles.historyContent}>
                        <View style={styles.desktopTitleRow}>
                          <Text style={[styles.historyTitle, { flex: 1 }]} numberOfLines={2}>
                            {displayTitle}
                          </Text>
                          <View
                            testID={'desktop-turn-state-' + h.resumeId}
                            accessibilityLabel={'终端仍打开，' + desktopTurnLabel[h.agentActivity?.state ?? 'unknown']}
                            style={[styles.desktopStatusPill, { backgroundColor: meta.softBg }]}
                          >
                            {meta.icon ? (
                              <AppIcon name={meta.icon} size={12} color={meta.color} />
                            ) : meta.pulse ? (
                              <PulseDot color={meta.color} size={6} active ringScale={2} />
                            ) : null}
                            <Text style={[styles.desktopStatusText, { color: meta.color }]}>
                              {meta.label}
                            </Text>
                          </View>
                        </View>
                        <View style={styles.historyMetaRow}>
                          {isAllMode && (
                            <View style={[styles.historyProjectChip, { backgroundColor: ui.primarySoft }]}>
                              <AgentIcon id={h.agentId} size={11} />
                              <Text style={[styles.historyProjectText, { color: ui.accentText, fontWeight: '600' }]} numberOfLines={1}>
                                {rowAgentLabel}
                              </Text>
                            </View>
                          )}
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
                      <AppIcon name="chevronRight" size={18} color={ui.textMuted} />
                    </PressableScale>
                  </Animated.View>
                );
              })}
            </View>
          )}
        </CollapsibleSessionSection>

        {supportsResumeHistory && (
          <CollapsibleSessionSection id="history" title="历史会话" count={filteredHistorySessions.length}
            expanded={expandedSections.history} onToggle={() => onToggleSection('history')} separated>
            {!historyLoaded && historyLoading ? (
              <View style={styles.emptyHistoryBox}>
                <View style={styles.rowCenter}>
                  <ActivityIndicator size="small" color={ui.primary} />
                  <Text style={styles.compactEmptyText}>正在加载 {agent ? agent.shortLabel : '全部'} 会话…</Text>
                </View>
              </View>
            ) : pastHistorySessions.length === 0 ? (
              <View style={styles.emptyHistoryBox}>
                <Text style={styles.compactEmptyText}>暂无 {agent ? agent.shortLabel : ''} 历史会话</Text>
              </View>
            ) : (
              <>
                <View style={styles.historyFilterRow} testID="history-filter-bar">
                  <Pressable
                    accessible={false}
                    style={[
                      styles.historySearchBox,
                      historySearchFocused && { borderColor: ui.primary },
                    ]}
                    onPress={() => historySearchInputRef.current?.focus()}
                  >
                    <View pointerEvents="none">
                      <AppIcon
                        name="search"
                        size={15}
                        color={historyQuery.trim() ? ui.accentText : ui.textMuted}
                      />
                    </View>
                    <TextInput
                      ref={historySearchInputRef}
                      testID="history-search-input"
                      accessibilityLabel="模糊搜索历史会话"
                      style={styles.historySearchInput}
                      value={historyQuery}
                      onChangeText={setHistoryQuery}
                      onFocus={() => setHistorySearchFocused(true)}
                      onBlur={() => setHistorySearchFocused(false)}
                      placeholder="搜索历史…"
                      placeholderTextColor={ui.textMuted}
                      autoCapitalize="none"
                      autoCorrect={false}
                      returnKeyType="search"
                      onSubmitEditing={Keyboard.dismiss}
                    />
                    {historyQuery.length > 0 && (
                      <PressableScale
                        testID="history-search-clear"
                        accessibilityRole="button"
                        accessibilityLabel="清空搜索"
                        hitSlop={8}
                        style={styles.historyClearBtn}
                        onPress={() => setHistoryQuery('')}
                      >
                        <AppIcon name="close" size={14} color={ui.textMuted} />
                      </PressableScale>
                    )}
                  </Pressable>
                  <PressableScale
                    testID="history-time-filter"
                    accessibilityRole="button"
                    accessibilityLabel={`按时间筛选，当前${selectedHistoryTimeOption.label}`}
                    style={[
                      styles.historyTimeBtn,
                      historyTimeFilter !== 'all' && styles.historyTimeBtnActive,
                    ]}
                    onPress={() => {
                      Keyboard.dismiss();
                      setHistoryClockTick(Date.now());
                      setShowHistoryTimePicker(true);
                    }}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.historyTimeBtnText,
                        historyTimeFilter !== 'all' && { color: ui.accentText },
                      ]}
                    >
                      {selectedHistoryTimeOption.shortLabel}
                    </Text>
                    <AppIcon
                      name="chevronDown"
                      size={14}
                      color={historyTimeFilter !== 'all' ? ui.accentText : ui.textSecondary}
                    />
                  </PressableScale>
                </View>

                {filteredHistorySessions.length === 0 ? (
                  <View style={styles.emptyHistoryBox} testID="history-filter-empty">
                    <Text style={styles.compactEmptyText}>没有匹配的历史会话</Text>
                    {isHistoryFiltered && (
                      <PressableScale
                        testID="history-filter-reset"
                        accessibilityRole="button"
                        accessibilityLabel="清空筛选"
                        style={styles.historyResetBtn}
                        onPress={() => {
                          setHistoryQuery('');
                          setHistoryTimeFilter('all');
                        }}
                      >
                        <Text style={styles.historyResetText}>清空筛选</Text>
                      </PressableScale>
                    )}
                  </View>
                ) : (
                  <View style={styles.groupedCard}>
                    {visibleHistorySessions.map((h, idx) => {
                      const rowAgentLabel = shortLabelFor(h.agentId);
                      const displayTitle = formatReadableSessionTitle(h.title, h.cwd, rowAgentLabel);
                      const projectLabel = formatProjectLabel(h.cwd);
                      const updatedLabel = formatLocalDateTime(h.updatedAt);
                      return (
                        <View key={`${h.agentId}:${h.resumeId}`}>
                          <PressableScale
                            testID={'history-row-' + h.resumeId}
                            scaleTo={0.99}
                            style={[
                              styles.historyRow,
                              (idx < visibleHistorySessions.length - 1 || remainingHistoryCount > 0) && styles.historyRowDivider,
                            ]}
                            activeOpacity={0.78}
                            onPress={() => handleResumeHistory(h, displayTitle)}
                          >
                            <View style={styles.historyContent}>
                              <Text style={styles.historyTitle} numberOfLines={2}>
                                {displayTitle}
                              </Text>
                              <View style={styles.historyMetaRow}>
                                {isAllMode && (
                                  <View style={[styles.historyProjectChip, { backgroundColor: ui.primarySoft, borderColor: ui.primaryBorder }]}>
                                    <AgentIcon id={h.agentId} size={11} />
                                    <Text style={[styles.historyProjectText, { color: ui.accentText, fontWeight: '600' }]} numberOfLines={1}>
                                      {rowAgentLabel}
                                    </Text>
                                  </View>
                                )}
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
                              {launchingKey === h.resumeId ? (
                                <ActivityIndicator size="small" color={ui.accentText} />
                              ) : (
                                <Text style={styles.resumeLink}>恢复</Text>
                              )}
                            </View>
                          </PressableScale>
                        </View>
                      );
                    })}
                    {remainingHistoryCount > 0 && (
                      <PressableScale
                        style={styles.loadMoreRow}
                        onPress={() => setHistoryRenderLimit((n) => n + 50)}
                      >
                        <Text style={styles.loadMoreText}>展开更多历史（剩余 {remainingHistoryCount} 条）</Text>
                      </PressableScale>
                    )}
                  </View>
                )}
              </>
            )}
          </CollapsibleSessionSection>
        )}
      </Animated.ScrollView>

      <ChoiceSheet title="选择 Agent" testID="agent-choice-sheet" visible={showAgentPicker}
        onClose={() => setShowAgentPicker(false)}
        choices={[
          {
            id: 'choose-agent-' + ALL_AGENTS_ID,
            label: '全部 Agent',
            icon: 'sessions' as const,
            note: formatAgentSummaryNote(globalAttention, globalRuntime),
            badge: globalAttention.total || globalRuntime.running || undefined,
            badgeTone:
              globalAttention.highest === 'interrupted'
                ? 'danger' as const
                : globalAttention.highest === 'waiting'
                  ? 'warning' as const
                  : globalAttention.highest === 'completed'
                    ? 'success' as const
                    : globalRuntime.running > 0
                      ? 'primary' as const
                      : undefined,
            selected: isAllMode,
            onPress: () => {
              setShowAgentPicker(false);
              setActiveTab({ kind: 'agent', agentId: ALL_AGENTS_ID });
            },
          },
          ...enabled.map(item => {
            const attn = summarizeAttentionCounts(
              snapshot?.sessions ?? [],
              historyByAgent,
              completedMobileSessions,
              item.id,
              hostOnline,
            );
            const runtime = summarizeAgentRuntimeCounts(
              snapshot?.sessions ?? [],
              historyByAgent,
              completedMobileSessions,
              item.id,
              hostOnline,
            );
            return {
              id: 'choose-agent-' + item.id,
              label: item.displayName,
              agentId: item.id,
              note: formatAgentSummaryNote(attn, runtime),
              badge: attn.total || runtime.running || undefined,
              badgeTone:
                attn.highest === 'interrupted'
                  ? 'danger' as const
                  : attn.highest === 'waiting'
                    ? 'warning' as const
                    : attn.highest === 'completed'
                      ? 'success' as const
                      : runtime.running > 0
                        ? 'primary' as const
                        : undefined,
              selected: !isAllMode && item.id === agent.id,
              onPress: () => {
                setShowAgentPicker(false);
                setActiveTab({ kind: 'agent', agentId: item.id });
              },
            };
          }),
        ]}
      />

      <ChoiceSheet
        title="按时间筛选"
        testID="history-time-sheet"
        visible={showHistoryTimePicker}
        onClose={() => setShowHistoryTimePicker(false)}
        choices={HISTORY_TIME_OPTIONS.map((opt) => ({
          id: 'history-time-' + opt.id,
          label: opt.label,
          badge: historyTimeCounts?.[opt.id],
          selected: historyTimeFilter === opt.id,
          onPress: () => {
            haptic.selection();
            setHistoryTimeFilter(opt.id);
            setShowHistoryTimePicker(false);
          },
        }))}
      />

      <Modal visible={showCreateModal} presentationStyle="fullScreen" animationType="slide"
        onRequestClose={() => setShowCreateModal(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{ flex: 1, backgroundColor: ui.surface }}>
        <View style={{ flex: 1, paddingTop: insets.top, paddingBottom: Math.max(12,insets.bottom),
          paddingLeft: insets.left, paddingRight: insets.right }}>
        <View style={[styles.rowBetween, {minHeight:55}]}>
          <PressableScale style={{width:48,height:48,alignItems:'center',justifyContent:'center'}}
            accessibilityLabel="返回会话" onPress={() => setShowCreateModal(false)}>
            <AppIcon name="chevronLeft" size={26} color={ui.text} />
          </PressableScale>
          <Text style={styles.modalTitle}>新建 {createAgent.displayName} 会话</Text>
          <View style={{width:48}} />
        </View>
        <ScrollView
          testID="new-session-fields"
          style={{ flex: 1 }} contentContainerStyle={{paddingHorizontal:18,paddingBottom:22}}
          showsVerticalScrollIndicator={false}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
        >
          <Pressable accessible={false} onPress={Keyboard.dismiss}>
            {isAllMode && (
              <>
                <Text style={styles.fieldLabel}>选择 Agent</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                  <View style={styles.rowCenter}>
                    {enabled.map((item) => {
                      const active = item.id === createAgent.id;
                      return (
                        <PressableScale
                          key={item.id}
                          style={[
                            styles.dirChip,
                            active && { borderColor: ui.primary, backgroundColor: ui.primarySoft },
                          ]}
                          onPress={() => {
                            Keyboard.dismiss();
                            applyCreateAgentDefaults(item);
                          }}
                        >
                          <AgentIcon id={item.id} size={14} />
                          <Text
                            style={[
                              styles.dirChipText,
                              active && { color: ui.accentText, fontWeight: '700' },
                            ]}
                          >
                            {item.shortLabel}
                          </Text>
                        </PressableScale>
                      );
                    })}
                  </View>
                </ScrollView>
              </>
            )}
            <Text style={styles.fieldLabel}>工作目录</Text>
            <DirectoryTreePicker value={cwdInput} onChange={setCwdInput} maxHeight={210} />

            {agentAccounts.length > 0 && (
              <>
                <Text style={styles.fieldLabel}>绑定账号</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                  <View style={styles.rowCenter}>
                    {agentAccounts.map((acc: AgentAccountSlot) => {
                      const active = selectedSlotId === acc.slotId;
                      return (
                        <PressableScale
                          key={acc.slotId}
                          style={[
                            styles.dirChip,
                            active && { borderColor: ui.primary, backgroundColor: ui.primarySoft },
                          ]}
                          onPress={() => {
                            Keyboard.dismiss();
                            if (acc.slotId !== selectedSlotId) setSelectedModel('');
                            setSelectedSlotId(acc.slotId);
                          }}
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
                        </PressableScale>
                      );
                    })}
                  </View>
                </ScrollView>
              </>
            )}

            <Text style={styles.fieldLabel}>启动时请求的模型</Text>
            <PressableScale
              style={styles.dropdownTrigger}
              testID="create-model-picker"
              onPress={() => {
                Keyboard.dismiss();
                setModelDropdownOpen((v) => !v);
                setLaunchDropdownOpen(false);
              }}
            >
              <Text style={styles.dropdownTriggerText} numberOfLines={1}>
                {modelButtonLabel}
              </Text>
              <AppIcon
                name={modelDropdownOpen ? 'chevronDown' : 'chevronRight'}
                size={15}
                color={ui.textMuted}
              />
            </PressableScale>
            {modelDropdownOpen && (
              <View style={styles.dropdownMenu}>
                {models.unavailable && <PressableScale onPress={models.refresh}>
                  <Text style={styles.previewMono}>暂未核验当前账号的模型，点此重试</Text>
                </PressableScale>}
                {models.loading && <ActivityIndicator color={ui.primary} />}
                {modelPresets.map((m) => {
                  const active = selectedModel === m.value;
                  return (
                    <PressableScale
                      key={m.id}
                      testID={`create-model-option-${m.id}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      style={[styles.dropdownItem, active && { backgroundColor: ui.primarySoft }]}
                      onPress={() => {
                        setSelectedModel(m.value);
                        setModelDropdownOpen(false);
                        haptic.selection();
                      }}
                    >
                      <Text
                        style={[
                          styles.dropdownItemTitle,
                          active && { color: ui.accentText, fontWeight: '700' },
                        ]}
                      >
                        {m.label}{m.value && m.value !== m.label ? ` · ${m.value}` : ''}
                      </Text>
                      {active && <AppIcon name="check" size={15} color={ui.accentText} />}
                    </PressableScale>
                  );
                })}
                {!dynamicModels && <TextInput
                  style={[styles.modalInput, { marginTop: 6, minHeight: 38, paddingVertical: 6 }]}
                  value={selectedModel}
                  onChangeText={setSelectedModel}
                  placeholder="或输入自定义模型名"
                  placeholderTextColor={ui.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                />}
              </View>
            )}

            <Text style={[styles.sessionTimeText, { marginTop: 6 }]}>
              {selectedModel.trim() && selectedPlan.model.requested && dynamicModels
                ? `请求编号：${selectedPlan.model.requested}。实际模型以运行记录为准。`
                : '这是启动配置，不代表服务实际用了这个模型。'}
            </Text>

            <Text style={styles.fieldLabel}>启动方式</Text>
            <PressableScale
              style={styles.dropdownTrigger}
              onPress={() => {
                Keyboard.dismiss();
                setLaunchDropdownOpen((v) => !v);
                setModelDropdownOpen(false);
              }}
            >
              <Text style={styles.dropdownTriggerText} numberOfLines={1}>
                {selectedLaunchLabel}
              </Text>
              <AppIcon
                name={launchDropdownOpen ? 'chevronDown' : 'chevronRight'}
                size={15}
                color={ui.textMuted}
              />
            </PressableScale>
            {launchDropdownOpen && (
              <View style={styles.dropdownMenu}>
                {launchPresets.map((preset) => {
                  const active = selectedLaunchPresetId === preset.id;
                  return (
                    <PressableScale
                      key={preset.id}
                      style={[styles.dropdownItem, active && { backgroundColor: ui.primarySoft }]}
                      onPress={() => {
                        setSelectedLaunchPresetId(preset.id);
                        setSelectedLaunchArgs(preset.args);
                        setLaunchDropdownOpen(false);
                        haptic.selection();
                      }}
                    >
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[
                            styles.dropdownItemTitle,
                            active && { color: ui.accentText, fontWeight: '700' },
                          ]}
                        >
                          {preset.label}
                        </Text>
                        <Text style={styles.dropdownItemDesc}>{preset.description}</Text>
                      </View>
                      {active && <AppIcon name="check" size={15} color={ui.accentText} />}
                    </PressableScale>
                  );
                })}
              </View>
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
          </Pressable>
        </ScrollView>

        <View style={[styles.modalActions,{paddingHorizontal:18}]}>
          <PressableScale
            style={styles.cancelBtn}
            onPress={() => {
              Keyboard.dismiss();
              setShowCreateModal(false);
            }}
          >
            <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.textSecondary }]}>取消</Text>
          </PressableScale>
          <PressableScale
            style={[styles.confirmBtn, { backgroundColor: ui.primary }]}
            disabled={launchingKey === 'create'}
            onPress={handleCreateSession}
            testID="agent-create-confirm"
          >
            {launchingKey === 'create' ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={[TYPOGRAPHY.bodyMedium, { color: '#FFFFFF' }]}>创建会话</Text>
            )}
          </PressableScale>
        </View>
        </View>
        </KeyboardAvoidingView>
      </Modal>

    </View>
  );
});

const createStyles = (ui: UiColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: ui.bg },
    pageHeader: {
      gap: 8,
      marginBottom: SPACING.md,
      paddingBottom: SPACING.sm,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: ui.borderDivider,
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
    agentPickerRow: {
      flexDirection: 'row', alignItems: 'stretch', gap: SPACING.sm, paddingBottom: 2,
    },
    agentPickerButton: { flex: 1, minWidth: 0, justifyContent: 'space-between' },
    agentAlertDot: { width: 8, height: 8, borderRadius: 4, flexShrink: 0 },
    attentionStrip: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: SPACING.xs,
      paddingTop: 2,
    },
    attentionPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: RADIUS.pill,
      borderWidth: 1,
    },
    attentionPillText: { fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] },
    desktopTitleRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: SPACING.sm,
    },
    desktopStatusPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: RADIUS.pill,
      flexShrink: 0,
    },
    desktopStatusText: { fontSize: 11.5, fontWeight: '600' },
    quotaBadges: {
      flexDirection: 'row', alignItems: 'stretch', gap: SPACING.xs, maxWidth: '56%',
    },
    quotaBadgesStacked: { flexDirection: 'column' },
    quotaBadge: {
      justifyContent: 'center', backgroundColor: ui.primarySoft, borderWidth: 1, borderColor: ui.primaryBorder,
      borderRadius: RADIUS.sm, paddingVertical: SPACING.xs, paddingHorizontal: SPACING.sm, minWidth: 58, flexShrink: 1,
    },
    quotaBadgeLabel: { color: ui.textSecondary, fontSize: 11, fontWeight: '600' },
    quotaBadgeValue: { color: ui.accentText, fontSize: 14.5, fontWeight: '700', fontVariant: ['tabular-nums'] },
    outlineBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      borderWidth: 1,
      borderColor: ui.borderStrong,
      backgroundColor: ui.surface,
      paddingHorizontal: 11,
      minHeight: 40,
      borderRadius: RADIUS.sm,
    },
    outlineBtnText: { color: ui.text, fontSize: 13, fontWeight: '600' },
    newBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 12,
      minHeight: 40,
      borderRadius: RADIUS.sm,
    },
    newBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '600' },
    scroll: { flex: 1 },
    scrollContent: { paddingHorizontal: SPACING.lg, paddingTop: SPACING.xs, paddingBottom: 32 },
    pipelineCard: {
      backgroundColor: ui.primarySoft,
      borderRadius: RADIUS.lg,
      padding: SPACING.md,
      marginBottom: SPACING.md,
      borderColor: ui.primaryBorder,
      borderWidth: 1,
    },
    pipeTitle: { color: ui.accentText, fontSize: 14, fontWeight: '700' },
    pipeSub: { color: ui.textSecondary, fontSize: 12.5, marginTop: 3 },
    compactEmptyCard: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: SPACING.sm,
      backgroundColor: ui.surface,
      borderRadius: RADIUS.lg,
      paddingHorizontal: SPACING.md,
      paddingVertical: 10,
      ...cardElevation(ui),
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
      minHeight: 36,
      borderRadius: RADIUS.sm,
      flexShrink: 0,
    },
    emptyHistoryBox: {
      backgroundColor: ui.surface,
      borderRadius: RADIUS.lg,
      paddingHorizontal: SPACING.lg,
      paddingVertical: SPACING.lg,
      alignItems: 'center',
      ...cardElevation(ui),
    },
    sessionCard: {
      backgroundColor: ui.surface,
      borderRadius: RADIUS.lg,
      padding: 14,
      marginBottom: SPACING.sm,
      ...cardElevation(ui),
    },
    sessionCardWaiting: {
      borderWidth: 1,
      borderColor: ui.warningBorder,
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
      paddingVertical: 3,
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
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: ui.borderDivider,
      paddingHorizontal: 7,
      paddingVertical: 3,
      borderRadius: RADIUS.sm,
    },
    tagChipText: { flexShrink: 1, color: ui.textSecondary, fontSize: 12, fontWeight: '500' },
    sessionTimeText: {
      fontSize: 12,
      color: ui.textMuted,
      fontVariant: ['tabular-nums'],
    },
    previewMono: {
      ...TYPOGRAPHY.mono,
      marginTop: SPACING.sm,
      color: ui.codeText,
      backgroundColor: ui.codeBg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: ui.borderDivider,
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: RADIUS.sm,
      overflow: 'hidden',
    },
    cardFooter: {
      marginTop: SPACING.md,
      paddingTop: SPACING.sm,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: ui.borderDivider,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    approveChip: {
      backgroundColor: ui.warning,
      paddingHorizontal: 12,
      minHeight: 38,
      borderRadius: RADIUS.sm,
      justifyContent: 'center',
    },
    approveChipText: { color: ui.onWarning, fontSize: 13, fontWeight: '700' },
    cardActionBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      minHeight: 38,
      borderRadius: RADIUS.sm,
      backgroundColor: ui.surfaceElevated,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: ui.borderDivider,
    },
    cardActionText: { color: ui.textSecondary, fontSize: 13, fontWeight: '600' },
    groupedCard: {
      backgroundColor: ui.surface,
      borderRadius: RADIUS.lg,
      overflow: 'hidden',
      ...cardElevation(ui),
    },
    historyFilterRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: SPACING.sm,
      marginBottom: SPACING.sm,
    },
    historySearchBox: {
      flex: 1,
      minWidth: 0,
      minHeight: 40,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingLeft: 10,
      paddingRight: 6,
      borderRadius: RADIUS.sm,
      borderWidth: 1,
      borderColor: ui.borderStrong,
      backgroundColor: ui.surface,
    },
    historySearchInput: {
      flex: 1,
      minWidth: 0,
      height: 38,
      paddingVertical: 0,
      paddingHorizontal: 0,
      color: ui.text,
      fontSize: 14,
    },
    historyClearBtn: {
      width: 26,
      height: 26,
      borderRadius: 13,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: ui.surfaceElevated,
    },
    historyTimeBtn: {
      flexShrink: 0,
      minHeight: 40,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      borderRadius: RADIUS.sm,
      borderWidth: 1,
      borderColor: ui.borderStrong,
      backgroundColor: ui.surface,
    },
    historyTimeBtnActive: {
      borderColor: ui.primaryBorder,
      backgroundColor: ui.primarySoft,
    },
    historyTimeBtnText: {
      color: ui.text,
      fontSize: 13,
      fontWeight: '600',
    },
    historyResetBtn: {
      marginTop: SPACING.sm,
      paddingHorizontal: 12,
      minHeight: 34,
      borderRadius: RADIUS.sm,
      backgroundColor: ui.primarySoft,
      borderWidth: 1,
      borderColor: ui.primaryBorder,
      alignItems: 'center',
      justifyContent: 'center',
    },
    historyResetText: {
      color: ui.accentText,
      fontSize: 13,
      fontWeight: '600',
    },
    historyRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: SPACING.md,
    },
    historyRowDivider: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: ui.borderDivider,
    },
    historyContent: { flex: 1, minWidth: 0 },
    historyTitle: {
      fontSize: 14.5,
      fontWeight: '600',
      lineHeight: 20,
      color: ui.text,
    },
    historyMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 6,
      marginTop: 6,
    },
    historyProjectChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: ui.surfaceElevated,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: ui.borderDivider,
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: RADIUS.sm,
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
      flexDirection: 'row',
      gap: 3,
      backgroundColor: ui.primarySoft,
      borderWidth: 1,
      borderColor: ui.primaryBorder,
      paddingHorizontal: 11,
      minHeight: 32,
      borderRadius: RADIUS.sm,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    resumeLink: { color: ui.accentText, fontSize: 12.5, fontWeight: '600' },
    loadMoreRow: {
      minHeight: 44,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 10,
      backgroundColor: ui.surfaceSubtle,
    },
    loadMoreText: {
      fontSize: 13,
      fontWeight: '600',
      color: ui.accentText,
    },
    modalSheet: {
      backgroundColor: ui.surface,
      borderTopLeftRadius: RADIUS.xl,
      borderTopRightRadius: RADIUS.xl,
      paddingHorizontal: SPACING.xl,
      paddingTop: 4,
      paddingBottom: SPACING.xl,
      borderTopWidth: 1,
      borderColor: ui.border,
    },
    modalTitle: { ...TYPOGRAPHY.cardTitle, fontSize: 17, color: ui.text },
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
      fontWeight: '600',
      marginTop: SPACING.md,
      marginBottom: 6,
    },
    switchLabel: { ...TYPOGRAPHY.bodyMedium, color: ui.text },
    modalInput: {
      backgroundColor: ui.surface,
      borderColor: ui.borderStrong,
      borderWidth: 1,
      borderRadius: RADIUS.sm,
      paddingHorizontal: SPACING.md,
      paddingVertical: 10,
      color: ui.text,
      fontSize: 15,
    },
    dirChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: ui.surface,
      borderColor: ui.borderStrong,
      borderWidth: 1,
      paddingHorizontal: 10,
      height: 36,
      borderRadius: RADIUS.sm,
    },
    dirChipText: { color: ui.text, fontSize: 13, fontWeight: '500' },
    dropdownTrigger: {
      minHeight: 42,
      borderRadius: RADIUS.sm,
      borderWidth: 1,
      borderColor: ui.borderStrong,
      backgroundColor: ui.surface,
      paddingHorizontal: 12,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    dropdownTriggerText: { fontSize: 14, color: ui.text, fontWeight: '500', flex: 1 },
    dropdownMenu: {
      marginTop: 6,
      backgroundColor: ui.surface,
      borderRadius: RADIUS.md,
      borderWidth: 1,
      borderColor: ui.border,
      padding: 6,
      gap: 4,
    },
    dropdownItem: {
      minHeight: 40,
      borderRadius: RADIUS.sm,
      paddingHorizontal: 10,
      paddingVertical: 6,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    dropdownItemTitle: { fontSize: 13.5, color: ui.text, fontWeight: '500' },
    dropdownItemDesc: { fontSize: 12, color: ui.textMuted, marginTop: 2 },
    modalActions: {
      flexDirection: 'row',
      gap: SPACING.sm,
      marginTop: SPACING.lg,
    },
    cancelBtn: {
      flex: 1,
      height: 44,
      borderRadius: RADIUS.md,
      backgroundColor: ui.surface,
      borderWidth: 1,
      borderColor: ui.borderStrong,
      alignItems: 'center',
      justifyContent: 'center',
    },
    confirmBtn: {
      flex: 1.5,
      height: 44,
      borderRadius: RADIUS.md,
      backgroundColor: ui.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
