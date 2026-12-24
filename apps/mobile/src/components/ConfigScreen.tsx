import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { authenticateAsync } from 'expo-local-authentication';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useAgentModels } from './useAgentModels';
import { classifyRelayEndpoint, planModelArguments, type AgentProfileConfig } from '@agent-mobile/protocol';
import {
  COMMON_CUSTOM_COMMAND_PRESETS,
  detectLaunchPresetId,
  formatLaunchSummary,
  formatModelLabel,
  getLaunchPresetsForAgent,
} from '../agentPresets';
import { haptic } from '../motion';
import { useAgentMobileStore } from '../store';
import {
  RADIUS,
  TERMINAL_THEMES,
  TYPOGRAPHY,
  cardElevation,
  useAppReducedMotion,
  useAppTheme,
  type TerminalThemeId,
  type UiColors,
} from '../theme';
import { AppIcon } from './AppIcons';
import type { SessionAlert } from '../sessionAlerts';
import { SessionAlertSettings } from './SessionAlerts';
import { MembershipCard } from './MembershipCard';
import { PressableScale } from './motion';
import { ClippedDisclosure } from './motion/ClippedDisclosure';

const ROW_STEP_ESTIMATE = 64;

const DraggableAgentItem = React.memo(function DraggableAgentItem({
  agent,
  index,
  total,
  expanded,
  onToggleExpand,
  onToggleEnabled,
  onDragStart,
  order,
  onDragEnd,
  onUpdateAgent,
  ui,
  styles,
}: {
  agent: AgentProfileConfig;
  index: number;
  total: number;
  expanded: boolean;
  onToggleExpand: () => void;
  onToggleEnabled: (enabled: boolean) => void;
  onDragStart: () => void;
  order: SharedValue<{ from: number; to: number; height: number }>;
  onDragEnd: (from: number, to: number) => void;
  onUpdateAgent: (patch: Partial<AgentProfileConfig>) => void;
  ui: UiColors;
  styles: ReturnType<typeof createStyles>;
}) {
  const reducedMotion = useAppReducedMotion();
  const translateY = useSharedValue(0);
  const dragging = useSharedValue(0);
  const height = useSharedValue(ROW_STEP_ESTIMATE);
  const callbacks = useRef({ onDragStart, onDragEnd });
  callbacks.current = { onDragStart, onDragEnd };
  const [launchDropdownOpen, setLaunchDropdownOpen] = useState(false);
  const [modelDropdownOpen, setModelDropdownOpen] = useState(false);
  const [customArgsDraft, setCustomArgsDraft] = useState(agent.defaultArgs.join(' '));
  const [customModelDraft, setCustomModelDraft] = useState(agent.defaultModel ?? '');

  useEffect(() => {
    setCustomArgsDraft(agent.defaultArgs.join(' '));
  }, [agent.defaultArgs]);

  useEffect(() => {
    setCustomModelDraft(agent.defaultModel ?? '');
  }, [agent.defaultModel]);

  const start = () => { haptic.medium(); callbacks.current.onDragStart(); };
  const step = () => haptic.selection();
  const finish = (from: number, to: number) => callbacks.current.onDragEnd(from, to);

  // Keep the React order fixed during the gesture so the finger and the row
  // stay in the same coordinate system, even across multiple neighbours.
  const panGesture = useMemo(() => Gesture.Pan().activateAfterLongPress(240)
    .onStart(() => {
      'worklet';
      translateY.value = 0;
      dragging.value = 1;
      order.value = { from: index, to: index, height: height.value };
      runOnJS(start)();
    })
    .onUpdate(e => {
      'worklet';
      const h = order.value.height;
      translateY.value = Math.max(-index * h, Math.min((total - index - 1) * h, e.translationY));
      const to = index + Math.round(translateY.value / h);
      if (to !== order.value.to) {
        order.value = { from: index, to, height: h };
        runOnJS(step)();
      }
    })
    .onFinalize((_, success) => {
      'worklet';
      if (!dragging.value) return;
      const to = success ? order.value.to : index;
      const target = (to - index) * order.value.height;
      order.value = { ...order.value, to };
      const settle = () => {
        'worklet';
        dragging.value = 0;
        runOnJS(finish)(index, to);
      };
      if (reducedMotion) {
        translateY.value = target;
        settle();
      } else translateY.value = withTiming(target, { duration: 130 }, settle);
    }), [total, index, reducedMotion, order, height, translateY, dragging]);

  const animStyle = useAnimatedStyle(() => {
    const { from, to, height: h } = order.value;
    const active = from === index;
    const shift = index > from && index <= to ? -h : index < from && index >= to ? h : 0;
    return {
      transform: [{ translateY: active ? translateY.value : reducedMotion || from < 0
        ? shift : withTiming(shift, { duration: 150 }) }],
      backgroundColor: active ? ui.surfaceElevated : ui.surface,
      zIndex: active ? 3 : 0,
      elevation: active ? 6 : 0,
    };
  });

  const launchPresets = getLaunchPresetsForAgent(agent.id);
  const defaultSlot = useAgentMobileStore(s => s.snapshot?.accounts.find(a => a.agentId === agent.id && a.isDefaultActive)?.slotId);
  const models = useAgentModels(agent, expanded && modelDropdownOpen, defaultSlot);
  const argument = planModelArguments(agent.id, agent.defaultArgs).model.configured;
  const currentPresetId = detectLaunchPresetId(
    agent.id,
    agent.defaultArgs,
    agent.defaultLaunchPreset,
  );
  const currentPresetLabel =
    launchPresets.find((p) => p.id === currentPresetId)?.label ??
    (agent.defaultArgs.length > 0 ? `自定义 (${agent.defaultArgs.join(' ')})` : '标准模式');
  const summaryText = formatLaunchSummary(agent);

  return (
    <Animated.View
      style={[
        index > 0 && styles.rule,
        animStyle,
      ]}
    >
      <View style={styles.row} testID={`config-agent-row-${agent.id}`}
        onLayout={e => { height.value = e.nativeEvent.layout.height + StyleSheet.hairlineWidth; }}>
        <GestureDetector gesture={panGesture}>
          <View style={styles.dragArea} collapsable={false}>
          <View style={styles.dragHandle} accessibilityLabel={`长按拖动排序 ${agent.displayName}`}>
            <View style={styles.gripBar} />
            <View style={styles.gripBar} />
            <View style={styles.gripBar} />
          </View>

        <PressableScale
          testID={`config-agent-toggle-${agent.id}`}
          accessibilityRole="button"
          accessibilityLabel={`配置 ${agent.displayName}`}
          accessibilityState={{ expanded }}
          style={styles.agentMainTap}
          scaleTo={1}
          onPress={() => {
            if (expanded) Keyboard.dismiss();
            haptic.selection();
            onToggleExpand();
          }}
        >
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={styles.name}>
              {agent.displayName}
            </Text>
            <Text numberOfLines={1} style={styles.detail}>
              {!agent.installedOnHost ? '未安装 · ' : ''}
              {summaryText}
            </Text>
          </View>
          <AppIcon
            name={expanded ? 'chevronDown' : 'chevronRight'}
            size={16}
            color={ui.textMuted}
          />
        </PressableScale>

          </View>
        </GestureDetector>
        <Switch
          value={agent.enabledInTabBar}
          accessibilityLabel={agent.displayName}
          trackColor={{ true: ui.primary }}
          onValueChange={onToggleEnabled}
        />
      </View>

      <ClippedDisclosure expanded={expanded} reducedMotion={reducedMotion}
        contentStyle={styles.agentConfigPanel} testID={`config-agent-options-${agent.id}`}>
          {/* 默认启动方式下拉选 */}
          <Text style={styles.configLabel}>默认启动方式</Text>
          <PressableScale
            style={styles.dropdownTrigger}
            onPress={() => {
              setLaunchDropdownOpen((v) => !v);
              setModelDropdownOpen(false);
            }}
          >
            <Text style={styles.dropdownTriggerText} numberOfLines={1}>
              {currentPresetLabel}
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
                const active = currentPresetId === preset.id;
                return (
                  <PressableScale
                    key={preset.id}
                    style={[styles.dropdownItem, active && { backgroundColor: ui.primarySoft }]}
                    onPress={() => {
                      haptic.selection();
                      onUpdateAgent({
                        defaultArgs: preset.args,
                        defaultLaunchPreset: preset.id,
                      });
                      setLaunchDropdownOpen(false);
                    }}
                  >
                    <View style={{ flex: 1 }}>
                      <Text
                        style={[
                          styles.dropdownItemText,
                          active && { color: ui.accentText, fontWeight: '700' },
                        ]}
                      >
                        {preset.label}
                      </Text>
                      <Text style={styles.dropdownItemDesc}>{preset.description}</Text>
                    </View>
                    {active && <AppIcon name="check" size={16} color={ui.accentText} />}
                  </PressableScale>
                );
              })}
              <View style={styles.customInlineRow}>
                <TextInput
                  style={[styles.inlineInput, { flex: 1 }]}
                  value={customArgsDraft}
                  onChangeText={setCustomArgsDraft}
                  placeholder="自定义参数，如 --dangerously-skip-permissions"
                  placeholderTextColor={ui.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <PressableScale
                  style={styles.inlineSaveBtn}
                  onPress={() => {
                    const parsed = customArgsDraft.trim()
                      ? customArgsDraft.trim().split(/\s+/)
                      : [];
                    onUpdateAgent({
                      defaultArgs: parsed,
                      defaultLaunchPreset: detectLaunchPresetId(agent.id, parsed),
                    });
                    setLaunchDropdownOpen(false);
                    haptic.success();
                  }}
                >
                  <Text style={styles.inlineSaveText}>应用</Text>
                </PressableScale>
              </View>
            </View>
          )}

          {/* 默认模型下拉选 */}
          <Text style={[styles.configLabel, { marginTop: 10 }]}>默认模型</Text>
          <PressableScale
            style={styles.dropdownTrigger}
            onPress={() => {
              setModelDropdownOpen((v) => !v);
              setLaunchDropdownOpen(false);
            }}
          >
            <Text style={styles.dropdownTriggerText} numberOfLines={1}>
              {models.presets.find(m => m.value === agent.defaultModel)?.label ?? formatModelLabel(agent.id, agent.defaultModel)}
            </Text>
            <AppIcon
              name={modelDropdownOpen ? 'chevronDown' : 'chevronRight'}
              size={15}
              color={ui.textMuted}
            />
          </PressableScale>

          {argument && <Text style={styles.detail}>启动参数指定了 {argument}，优先于默认模型</Text>}
          {modelDropdownOpen && (
            <View style={styles.dropdownMenu}>
              {models.loading && <Text style={styles.detail}>正在读取模型…</Text>}
              {models.unavailable && <PressableScale onPress={models.refresh}>
                <Text style={styles.link}>暂未核验当前账号的模型，点此重试</Text>
              </PressableScale>}
              {models.presets.map((m) => {
                const active = (agent.defaultModel ?? '') === m.value;
                return (
                  <PressableScale
                    key={m.id}
                    style={[styles.dropdownItem, active && { backgroundColor: ui.primarySoft }]}
                    onPress={() => {
                      haptic.selection();
                      onUpdateAgent({ defaultModel: m.value || undefined });
                      setModelDropdownOpen(false);
                    }}
                  >
                    <Text
                      style={[
                        styles.dropdownItemText,
                        active && { color: ui.accentText, fontWeight: '700' },
                      ]}
                    >
                      {m.label}{m.value && m.value !== m.label ? ` · ${m.value}` : ''}
                    </Text>
                    {active && <AppIcon name="check" size={16} color={ui.accentText} />}
                  </PressableScale>
                );
              })}
              <View style={styles.customInlineRow}>
                <TextInput
                  style={[styles.inlineInput, { flex: 1 }]}
                  value={customModelDraft}
                  onChangeText={setCustomModelDraft}
                  placeholder="或输入自定义模型 ID"
                  placeholderTextColor={ui.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <PressableScale
                  style={styles.inlineSaveBtn}
                  onPress={() => {
                    onUpdateAgent({ defaultModel: customModelDraft.trim() || undefined });
                    setModelDropdownOpen(false);
                    haptic.success();
                  }}
                >
                  <Text style={styles.inlineSaveText}>应用</Text>
                </PressableScale>
              </View>
            </View>
          )}
      </ClippedDisclosure>
    </Animated.View>
  );
});

export const ConfigScreen = React.memo(function ConfigScreen({ pageHeader, onAddAnotherHost, onOpenPipeline, onLocateAlert }: {
  pageHeader?: React.ReactNode; onAddAnotherHost: () => void; onOpenPipeline: (cwd: string) => void;
  onLocateAlert?: (alert: SessionAlert) => void;
}) {
  const { ui, mode } = useAppTheme();
  const styles = useMemo(() => createStyles(ui), [ui]);
  const [diagnostics, setDiagnostics] = useState(false);
  const [showPalettes, setShowPalettes] = useState(false);
  const [scrollEnabled, setScrollEnabled] = useState(true);
  const [expandedAgentId, setExpandedAgentId] = useState<string | null>(null);

  const snapshot = useAgentMobileStore((s) => s.snapshot);
  const activeHost = useAgentMobileStore((s) => s.pairedHosts.find((h) => h.hostId === s.activeHostId));
  const callRpc = useAgentMobileStore((s) => s.callRpc);
  const unbindCurrentHost = useAgentMobileStore((s) => s.unbindCurrentHost);
  const terminalTheme = useAgentMobileStore((s) => s.terminalTheme);
  const predictiveEchoEnabled = useAgentMobileStore((s) => s.predictiveEchoEnabled);
  const appLockEnabled = useAgentMobileStore((s) => s.appLockEnabled);
  const updateUiPrefs = useAgentMobileStore((s) => s.updateUiPrefs);

  const [customName, setCustomName] = useState('');
  const [customCmd, setCustomCmd] = useState('');
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [showCmdPresets, setShowCmdPresets] = useState(false);

  const snapshotAgents = useMemo(
    () => [...(snapshot?.agents ?? [])].sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshot?.agents],
  );
  const [localAgents, setLocalAgents] = useState<AgentProfileConfig[]>(snapshotAgents);
  const isDraggingRef = useRef(false);
  const order = useSharedValue({ from: -1, to: -1, height: ROW_STEP_ESTIMATE });
  React.useLayoutEffect(() => {
    if (scrollEnabled) order.value = { from: -1, to: -1, height: ROW_STEP_ESTIMATE };
  }, [scrollEnabled, order]);
  const localAgentsRef = useRef(localAgents);
  localAgentsRef.current = localAgents;

  useEffect(() => {
    if (!isDraggingRef.current) {
      setLocalAgents(snapshotAgents);
    }
  }, [snapshotAgents]);

  const saveUpdatedAgents = async (nextList: AgentProfileConfig[]) => {
    const normalized = nextList.map((item, idx) => ({ ...item, sortOrder: idx }));
    setLocalAgents(normalized);
    try {
      await callRpc('config.saveAgents', { agents: normalized });
      return true;
    } catch (err) {
      setLocalAgents(snapshotAgents);
      Alert.alert('保存失败', err instanceof Error ? err.message : '');
      return false;
    }
  };

  const toggleAgentInMenu = (id: string, enabled: boolean) => {
    const next = localAgents.map((a) => (a.id === id ? { ...a, enabledInTabBar: enabled } : a));
    void saveUpdatedAgents(next);
  };

  const updateAgentConfig = (id: string, patch: Partial<AgentProfileConfig>) => {
    const next = localAgents.map((a) => (a.id === id ? { ...a, ...patch } : a));
    void saveUpdatedAgents(next);
  };

  const handleDragStart = () => {
    isDraggingRef.current = true;
    setExpandedAgentId(null);
    setScrollEnabled(false);
  };

  const handleDragEnd = (from: number, to: number) => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    setScrollEnabled(true);
    if (from === to) return;
    const next = [...localAgentsRef.current];
    const [moved] = next.splice(from, 1);
    if (!moved) return;
    next.splice(to, 0, moved);
    void saveUpdatedAgents(next);
  };

  const addCustomAgent = async () => {
    if (!customName.trim() || !customCmd.trim()) return;
    const parts = customCmd.trim().split(/\s+/);
    const slug = `custom_${customName.trim().toLowerCase().replace(/[^a-z0-9]/g, '_')}_${Date.now().toString().slice(-4)}`;
    const newAgent: AgentProfileConfig = {
      id: slug,
      displayName: customName.trim(),
      shortLabel: customName.trim().slice(0, 8),
      iconKey: 'terminal',
      accentColor: ui.primary,
      enabledInTabBar: true,
      sortOrder: localAgents.length,
      command: parts[0]!,
      defaultArgs: parts.slice(1),
      installedOnHost: true,
      supportsResumeHistory: false,
      quickSlashCommands: ['/help', '/clear'],
      isBuiltin: false,
    };
    if (!(await saveUpdatedAgents([...localAgents, newAgent]))) return;
    setCustomName('');
    setCustomCmd('');
    setShowCustomForm(false);
    setShowCmdPresets(false);
  };

  const label = terminalTheme === 'auto' ? '跟随应用' : TERMINAL_THEMES[terminalTheme].name;
  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustContentInsets={false}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      scrollEnabled={scrollEnabled}
    >
      {pageHeader}
      <Pressable accessible={false} style={{ gap: 10 }} onPress={Keyboard.dismiss}>
      <Text style={styles.title}>设置</Text>
      <MembershipCard />
      <View style={styles.sectionHeaderRow}>
        <View style={[styles.sectionMarker, { backgroundColor: ui.primary }]} />
        <Text style={styles.headingText}>通知</Text>
      </View>
      <SessionAlertSettings onLocateAlert={onLocateAlert} />
      <View style={styles.sectionHeaderRow}>
        <View style={[styles.sectionMarker, { backgroundColor: ui.primary }]} />
        <Text style={styles.headingText}>外观</Text>
      </View>
      <View style={styles.segment}>
        {(['system', 'light', 'dark'] as const).map((id, index) => (
          <PressableScale
            key={id}
            accessibilityRole="radio"
            accessibilityState={{ checked: mode === id }}
            scaleTo={0.98}
            style={[styles.choice, mode === id && styles.selected]}
            onPress={() => {
              if (mode !== id) haptic.selection();
              void updateUiPrefs({ themeMode: id });
            }}
          >
            <Text style={[styles.choiceName, mode === id && { color: ui.accentText }]}>{['跟随系统', '白色', '暗黑'][index]}</Text>
          </PressableScale>
        ))}
      </View>
      <View style={styles.card}>
        <PressableScale
          style={styles.row}
          scaleTo={0.98}
          onPress={() => setShowPalettes(!showPalettes)}
          accessibilityState={{ expanded: showPalettes }}
        >
          <Text style={styles.text}>终端配色</Text><Text style={styles.detail}>{label}</Text>
          <AppIcon name={showPalettes ? 'chevronDown' : 'chevronRight'} color={ui.textMuted} size={17} />
        </PressableScale>
        {showPalettes && (['auto', ...Object.keys(TERMINAL_THEMES) as TerminalThemeId[]] as const).map(id => {
          const palette = id === 'auto' ? null : TERMINAL_THEMES[id];
          return (
            <PressableScale
              style={[styles.row, styles.rule]}
              scaleTo={0.98}
              key={id}
              onPress={() => {
                void updateUiPrefs({ terminalTheme: id });
                setShowPalettes(false);
              }}
            >
              {palette && <View style={[styles.sample, { backgroundColor: palette.bg, borderColor: palette.cursor }]} />}
              <Text style={styles.text}>{palette?.name ?? '跟随应用'}</Text>
              {terminalTheme === id && <AppIcon name="check" color={ui.accentText} />}
            </PressableScale>
          );
        })}
        <View style={[styles.row, styles.rule]}>
          <Text style={styles.text}>输入即时回显</Text>
          <Switch accessibilityLabel="输入即时回显" trackColor={{ true: ui.primary }} value={predictiveEchoEnabled}
            onValueChange={v => updateUiPrefs({ predictiveEchoEnabled: v })} />
        </View>
      </View>

      <View style={styles.headingRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.section}>Agent 与启动方式</Text>
          <Text style={styles.detail}>长按拖动排序 · 点按配置启动方式与模型</Text>
        </View>
        <PressableScale style={[styles.button, { width: 44 }]} accessibilityRole="button"
          accessibilityLabel={showCustomForm ? '取消添加' : '添加命令'} onPress={() => setShowCustomForm(!showCustomForm)}>
          <AppIcon name={showCustomForm ? 'close' : 'plus'} size={22} color={ui.accentText} />
        </PressableScale>
      </View>

      {showCustomForm && (
        <View style={[styles.card, { paddingVertical: 12, gap: 8 }]}>
          <PressableScale
            style={styles.dropdownTrigger}
            onPress={() => setShowCmdPresets((v) => !v)}
          >
            <Text style={styles.dropdownTriggerText}>从常见启动命令下拉快选（如 YOLO）</Text>
            <AppIcon
              name={showCmdPresets ? 'chevronDown' : 'chevronRight'}
              size={15}
              color={ui.textMuted}
            />
          </PressableScale>
          {showCmdPresets && (
            <View style={styles.dropdownMenu}>
              {COMMON_CUSTOM_COMMAND_PRESETS.map((preset) => (
                <PressableScale
                  key={preset.id}
                  style={styles.dropdownItem}
                  onPress={() => {
                    setCustomName(preset.name);
                    setCustomCmd(preset.command);
                    setShowCmdPresets(false);
                    haptic.selection();
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.dropdownItemText}>{preset.name}</Text>
                    <Text style={styles.dropdownItemDesc}>{preset.command}</Text>
                  </View>
                </PressableScale>
              ))}
            </View>
          )}
          <TextInput style={styles.input} value={customName} placeholder="名称（如 Claude YOLO）" placeholderTextColor={ui.textMuted} onChangeText={setCustomName} />
          <TextInput style={styles.input} value={customCmd} placeholder="启动命令（如 claude --dangerously-skip-permissions）" placeholderTextColor={ui.textMuted} autoCapitalize="none" autoCorrect={false} onChangeText={setCustomCmd} />
          <PressableScale style={styles.button} onPress={addCustomAgent}><Text style={styles.link}>添加到会话</Text></PressableScale>
        </View>
      )}

      {localAgents.length > 0 && (
        <View style={styles.card}>
          {localAgents.map((ag, i) => (
            <DraggableAgentItem
              key={ag.id}
              agent={ag}
              index={i}
              total={localAgents.length}
              expanded={expandedAgentId === ag.id}
              onToggleExpand={() =>
                setExpandedAgentId((cur) => (cur === ag.id ? null : ag.id))
              }
              onToggleEnabled={(value) => toggleAgentInMenu(ag.id, value)}
              onDragStart={handleDragStart}
              order={order}
              onDragEnd={handleDragEnd}
              onUpdateAgent={(patch) => updateAgentConfig(ag.id, patch)}
              ui={ui}
              styles={styles}
            />
          ))}
        </View>
      )}

      <View style={styles.sectionHeaderRow}>
        <View style={[styles.sectionMarker, { backgroundColor: ui.primary }]} />
        <Text style={styles.headingText}>多 Agent 编排模板</Text>
      </View>
      <View style={styles.card}>
        <PressableScale
          style={styles.row}
          scaleTo={0.99}
          onPress={() => onOpenPipeline(snapshot?.recentDirs[0] ?? '~')}
          testID="settings-open-pipeline"
        >
          <View style={{ flex: 1 }}>
            <Text style={styles.name}>管理编排模板</Text>
            <Text style={styles.detail}>
              {snapshot?.pipelines.length ?? 0} 个模板
            </Text>
          </View>
          <AppIcon name="chevronRight" size={17} color={ui.textMuted} />
        </PressableScale>
      </View>

      <View style={styles.sectionHeaderRow}>
        <View style={[styles.sectionMarker, { backgroundColor: ui.primary }]} />
        <Text style={styles.headingText}>主机</Text>
      </View>
      <View style={styles.card}>
        {snapshot && <>
          <PressableScale
            style={styles.row}
            scaleTo={0.98}
            onPress={() => setDiagnostics(!diagnostics)}
            accessibilityState={{ expanded: diagnostics }}
          >
            <Text style={styles.text} numberOfLines={1}>{snapshot.hostInfo.hostname}</Text>
            <Text style={styles.detail}>详情</Text>
            <AppIcon name={diagnostics ? 'chevronDown' : 'chevronRight'} size={17} color={ui.textMuted} />
          </PressableScale>
          {diagnostics && <View style={{ gap: 5, paddingBottom: 12 }}>
            <Text selectable style={styles.detail}>
              {(() => {
                try {
                  return classifyRelayEndpoint(activeHost?.relayEndpoint ?? snapshot.hostInfo.relayDomain).label;
                } catch {
                  return snapshot.hostInfo.relayDomain;
                }
              })()} · {snapshot.hostInfo.relayDomain}
            </Text>
            <Text style={styles.detail}>{snapshot.hostInfo.platform} · {snapshot.hostInfo.arch} · 可用内存 {snapshot.hostInfo.freeMemMb} / {snapshot.hostInfo.totalMemMb} MB</Text>
            <Text style={styles.detail}>tmux {snapshot.hostInfo.tmuxAvailable ? '✓' : '–'}　iOS {snapshot.hostInfo.iosSimctlAvailable ? '✓' : '–'}　Android {snapshot.hostInfo.androidAdbAvailable ? '✓' : '–'}</Text>
          </View>}
        </>}
        <PressableScale style={[styles.row, !!snapshot && styles.rule]} scaleTo={0.98} onPress={onAddAnotherHost}>
          <Text style={styles.link}>绑定新主机</Text>
        </PressableScale>
        <PressableScale
          style={[styles.row, styles.rule]}
          scaleTo={0.98}
          onPress={() => Alert.alert('解绑当前主机？', '下次连接需重新扫码。', [
            { text: '取消', style: 'cancel' },
            { text: '解绑', style: 'destructive', onPress: () => unbindCurrentHost().catch(() => Alert.alert('解绑失败，请重试')) },
          ])}
        >
          <Text style={[styles.link, { color: ui.danger }]}>解绑当前主机</Text>
        </PressableScale>
      </View>

      <View style={styles.sectionHeaderRow}>
        <View style={[styles.sectionMarker, { backgroundColor: ui.primary }]} />
        <Text style={styles.headingText}>安全</Text>
      </View>
      <View style={styles.card}>
        <View style={styles.row}>
          <Text style={styles.text}>应用锁</Text>
          <Switch accessibilityLabel="应用锁" value={appLockEnabled} trackColor={{ true: ui.primary }} onValueChange={async enabled => {
            try {
              const result = await authenticateAsync({ promptMessage: '更改应用锁', cancelLabel: '取消' });
              if (result.success) await updateUiPrefs({ appLockEnabled: enabled });
            } catch { Alert.alert('系统认证不可用'); }
          }} />
        </View>
      </View>
      </Pressable>

    </ScrollView>
  );
});

const createStyles = (ui: UiColors) => StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.bg },
  content: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 40, gap: 10 },
  title: { ...TYPOGRAPHY.pageTitle, color: ui.text },
  sectionHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  sectionMarker: { width: 3.5, height: 15, borderRadius: RADIUS.pill },
  headingText: { ...TYPOGRAPHY.sectionTitle, color: ui.text },
  heading: { ...TYPOGRAPHY.sectionTitle, color: ui.text, marginTop: 10 },
  section: { ...TYPOGRAPHY.sectionTitle, color: ui.text },
  headingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 },
  segment: {
    flexDirection: 'row',
    backgroundColor: ui.surfaceElevated,
    borderWidth: 1,
    borderColor: ui.borderDivider,
    borderRadius: RADIUS.md,
    padding: 3,
  },
  choice: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 40, borderRadius: RADIUS.sm },
  selected: { backgroundColor: ui.surface, borderWidth: 1, borderColor: ui.border },
  choiceName: { ...TYPOGRAPHY.bodyMedium, color: ui.textSecondary },
  card: { backgroundColor: ui.surface, paddingHorizontal: 14, borderRadius: RADIUS.lg, ...cardElevation(ui) },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 54, paddingVertical: 6 },
  rule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.borderDivider },
  button: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  sample: { width: 20, height: 20, borderRadius: 6, borderWidth: 1.5, marginRight: 6 },
  dragArea: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 46 },
  dragHandle: {
    width: 28,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3.5,
  },
  gripBar: {
    width: 15,
    height: 2,
    borderRadius: 1,
    backgroundColor: ui.textMuted,
    opacity: 0.7,
  },
  agentMainTap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
  },
  agentConfigPanel: {
    paddingBottom: 14,
    paddingTop: 4,
    paddingLeft: 4,
    paddingRight: 2,
  },
  configLabel: {
    fontSize: 12.5,
    fontWeight: '600',
    color: ui.textMuted,
    marginBottom: 6,
  },
  dropdownTrigger: {
    minHeight: 40,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: ui.borderStrong,
    backgroundColor: ui.surface,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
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
    minHeight: 38,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  dropdownItemText: { fontSize: 13.5, color: ui.text, fontWeight: '500' },
  dropdownItemDesc: { fontSize: 12, color: ui.textMuted, marginTop: 1 },
  customInlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  inlineInput: {
    minHeight: 38,
    borderRadius: RADIUS.sm,
    backgroundColor: ui.surface,
    borderWidth: 1,
    borderColor: ui.borderStrong,
    paddingHorizontal: 10,
    color: ui.text,
    fontSize: 13.5,
  },
  inlineSaveBtn: {
    minHeight: 38,
    paddingHorizontal: 12,
    borderRadius: RADIUS.sm,
    backgroundColor: ui.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inlineSaveText: { color: ui.onPrimary, fontSize: 13, fontWeight: '600' },
  name: { ...TYPOGRAPHY.body, color: ui.text, fontWeight: '600' },
  text: { ...TYPOGRAPHY.body, color: ui.text, flex: 1 },
  link: { ...TYPOGRAPHY.bodyMedium, color: ui.accentText },
  detail: { ...TYPOGRAPHY.caption, color: ui.textMuted },
  input: {
    minHeight: 42,
    borderRadius: RADIUS.sm,
    backgroundColor: ui.surface,
    borderWidth: 1,
    borderColor: ui.borderStrong,
    paddingHorizontal: 12,
    color: ui.text,
    fontSize: 15,
  },
});
