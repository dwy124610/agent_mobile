import React, { useMemo, useState } from 'react';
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
import Animated, { LinearTransition } from 'react-native-reanimated';
import type { AgentProfileConfig } from '@agent-mobile/protocol';
import { haptic } from '../motion';
import { useAgentMobileStore } from '../store';
import {
  RADIUS,
  TERMINAL_THEMES,
  TYPOGRAPHY,
  cardElevation,
  useAppTheme,
  type TerminalThemeId,
  type UiColors,
} from '../theme';
import { AppIcon } from './AppIcons';
import { PressableScale } from './motion';

export function ConfigScreen({ onAddAnotherHost }: { onAddAnotherHost: () => void }) {
  const { ui, mode } = useAppTheme();
  const styles = useMemo(() => createStyles(ui), [ui]);
  const [diagnostics, setDiagnostics] = useState(false);
  const [showPalettes, setShowPalettes] = useState(false);
  const snapshot = useAgentMobileStore((s) => s.snapshot);
  const callRpc = useAgentMobileStore((s) => s.callRpc);
  const unbindCurrentHost = useAgentMobileStore((s) => s.unbindCurrentHost);
  const terminalTheme = useAgentMobileStore((s) => s.terminalTheme);
  const predictiveEchoEnabled = useAgentMobileStore((s) => s.predictiveEchoEnabled);
  const appLockEnabled = useAgentMobileStore((s) => s.appLockEnabled);
  const updateUiPrefs = useAgentMobileStore((s) => s.updateUiPrefs);

  const [customName, setCustomName] = useState('');
  const [customCmd, setCustomCmd] = useState('');
  const [showCustomForm, setShowCustomForm] = useState(false);

  const agents = [...(snapshot?.agents ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);

  const saveUpdatedAgents = async (nextList: AgentProfileConfig[]) => {
    const normalized = nextList.map((item, idx) => ({ ...item, sortOrder: idx }));
    try {
      await callRpc('config.saveAgents', { agents: normalized });
      return true;
    } catch (err) {
      Alert.alert('保存失败', err instanceof Error ? err.message : '');
      return false;
    }
  };

  const toggleAgentInMenu = (id: string, enabled: boolean) => {
    const next = agents.map((a) => (a.id === id ? { ...a, enabledInTabBar: enabled } : a));
    saveUpdatedAgents(next);
  };

  const moveAgentOrder = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= agents.length) return;
    const copy = [...agents];
    const [moved] = copy.splice(index, 1);
    if (!moved) return;
    copy.splice(targetIdx, 0, moved);
    saveUpdatedAgents(copy);
  };

  const addCustomAgent = async () => {
    if (!customName.trim() || !customCmd.trim()) return;
    const slug = `custom_${customName.trim().toLowerCase().replace(/[^a-z0-9]/g, '_')}_${Date.now().toString().slice(-4)}`;
    const newAgent: AgentProfileConfig = {
      id: slug,
      displayName: customName.trim(),
      shortLabel: customName.trim().slice(0, 8),
      iconKey: 'terminal',
      accentColor: ui.primary,
      enabledInTabBar: true,
      sortOrder: agents.length,
      command: customCmd.trim().split(/\s+/)[0]!,
      defaultArgs: customCmd.trim().split(/\s+/).slice(1),
      installedOnHost: true,
      supportsResumeHistory: false,
      quickSlashCommands: ['/help', '/clear'],
      isBuiltin: false,
    };
    if (!(await saveUpdatedAgents([...agents, newAgent]))) return;
    setCustomName('');
    setCustomCmd('');
    setShowCustomForm(false);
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
    >
      <Pressable accessible={false} style={{ gap: 10 }} onPress={Keyboard.dismiss}>
      <Text style={styles.title}>设置</Text>
      <Text style={styles.heading}>外观</Text>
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
        <Text style={styles.section}>Agent</Text>
        <PressableScale style={styles.button} onPress={() => setShowCustomForm(!showCustomForm)}>
          <Text style={styles.link}>{showCustomForm ? '取消' : '添加命令'}</Text>
        </PressableScale>
      </View>
      {showCustomForm && <View style={styles.card}>
        <TextInput style={styles.input} value={customName} placeholder="名称" placeholderTextColor={ui.textMuted} onChangeText={setCustomName} />
        <TextInput style={styles.input} value={customCmd} placeholder="启动命令" placeholderTextColor={ui.textMuted} autoCapitalize="none" autoCorrect={false} onChangeText={setCustomCmd} />
        <PressableScale style={styles.button} onPress={addCustomAgent}><Text style={styles.link}>添加到会话</Text></PressableScale>
      </View>}
      {agents.length > 0 && <View style={styles.card}>
        {agents.map((ag, i) => (
          <Animated.View key={ag.id} layout={LinearTransition.springify()} style={[styles.row, i > 0 && styles.rule]}>
            <View style={{ flex: 1 }}>
              <Text numberOfLines={2} style={styles.name}>{ag.displayName}</Text>
              {!ag.installedOnHost && <Text style={styles.detail}>未安装</Text>}
            </View>
            {([-1, 1] as const).map(delta => {
              const disabled = !agents[i + delta];
              return (
                <PressableScale
                  key={delta}
                  disabled={disabled}
                  style={[styles.button, { width: 44, opacity: disabled ? 0.25 : 1 }]}
                  accessibilityLabel={(delta < 0 ? '上移' : '下移') + ag.displayName}
                  onPress={() => moveAgentOrder(i, delta)}
                >
                  <View style={{ transform: [{ rotate: delta < 0 ? '180deg' : '0deg' }] }}>
                    <AppIcon name="chevronDown" color={ui.textSecondary} />
                  </View>
                </PressableScale>
              );
            })}
            <Switch value={ag.enabledInTabBar} accessibilityLabel={ag.displayName} trackColor={{ true: ui.primary }}
              onValueChange={value => toggleAgentInMenu(ag.id, value)} />
          </Animated.View>
        ))}
      </View>}

      <Text style={styles.heading}>主机</Text>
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
            <Text selectable style={styles.detail}>{snapshot.hostInfo.relayDomain}</Text>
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

      <Text style={styles.heading}>安全</Text>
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
}

const createStyles = (ui: UiColors) => StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.bg },
  content: { padding: 16, paddingTop: 12, paddingBottom: 40, gap: 10 },
  title: { ...TYPOGRAPHY.pageTitle, color: ui.text },
  heading: { ...TYPOGRAPHY.sectionTitle, color: ui.text, marginTop: 12 },
  section: { ...TYPOGRAPHY.sectionTitle, color: ui.text },
  headingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 },
  segment: { flexDirection: 'row', backgroundColor: ui.surfaceElevated, borderRadius: 14, padding: 4 },
  choice: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 44, borderRadius: 11 },
  selected: { backgroundColor: ui.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: ui.borderStrong },
  choiceName: { ...TYPOGRAPHY.bodyMedium, color: ui.textSecondary },
  card: { backgroundColor: ui.surface, paddingHorizontal: 14, borderRadius: RADIUS.lg, ...cardElevation(ui) },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 56, paddingVertical: 6 },
  rule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.border },
  button: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  sample: { width: 22, height: 22, borderRadius: 7, borderWidth: 2, marginRight: 6 },
  name: { ...TYPOGRAPHY.body, color: ui.text },
  text: { ...TYPOGRAPHY.body, color: ui.text, flex: 1 },
  link: { ...TYPOGRAPHY.bodyMedium, color: ui.accentText },
  detail: { ...TYPOGRAPHY.caption, color: ui.textMuted },
  input: { minHeight: 48, borderRadius: 10, backgroundColor: ui.surfaceElevated, paddingHorizontal: 12, marginTop: 10, color: ui.text, fontSize: 16 },
});
