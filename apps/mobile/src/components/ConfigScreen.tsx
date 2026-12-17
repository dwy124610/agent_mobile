import React, { useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { authenticateAsync } from 'expo-local-authentication';
import type { AgentProfileConfig } from '@agent-mobile/protocol';
import { useAgentMobileStore } from '../store';
import { DARK_UI, TERMINAL_THEMES, type TerminalThemeId } from '../theme';

export function ConfigScreen({ onAddAnotherHost }: { onAddAnotherHost: () => void }) {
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

  const agents = snapshot?.agents ?? [];

  const saveUpdatedAgents = async (nextList: AgentProfileConfig[]) => {
    const normalized = nextList.map((item, idx) => ({ ...item, sortOrder: idx }));
    try {
      await callRpc('config.saveAgents', { agents: normalized });
    } catch (err) {
      Alert.alert('保存菜单配置失败', err instanceof Error ? err.message : '');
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
      accentColor: '#14B8A6',
      enabledInTabBar: true,
      sortOrder: agents.length,
      command: customCmd.trim().split(/\s+/)[0]!,
      defaultArgs: customCmd.trim().split(/\s+/).slice(1),
      installedOnHost: true,
      supportsResumeHistory: false,
      quickSlashCommands: ['/help', '/clear'],
      isBuiltin: false,
    };
    await saveUpdatedAgents([...agents, newAgent]);
    setCustomName('');
    setCustomCmd('');
    setShowCustomForm(false);
  };

  return (
    <ScrollView style={styles.root} contentContainerStyle={{ padding: 14, paddingBottom: 36 }}>
      {/* 1. 核心配置：底部菜单支持哪些 Agent 与排列顺序 */}
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <View>
            <Text style={styles.cardTitle}>1. 底部菜单 Agent 启用与排序</Text>
            <Text style={styles.cardSub}>开启的 Agent 会直接出现在手机底部导航菜单栏</Text>
          </View>
          <TouchableOpacity
            style={styles.miniBtn}
            onPress={() => setShowCustomForm(!showCustomForm)}
          >
            <Text style={styles.miniBtnText}>+ 自定义 CLI</Text>
          </TouchableOpacity>
        </View>

        {showCustomForm && (
          <View style={styles.customBox}>
            <TextInput
              style={styles.input}
              value={customName}
              onChangeText={setCustomName}
              placeholder="菜单短名称，如 Aider 或 Kimi"
              placeholderTextColor={DARK_UI.textMuted}
            />
            <TextInput
              style={styles.input}
              value={customCmd}
              onChangeText={setCustomCmd}
              placeholder="宿主机启动命令，如 aider"
              placeholderTextColor={DARK_UI.textMuted}
              autoCapitalize="none"
            />
            <TouchableOpacity style={styles.primaryBtn} onPress={addCustomAgent}>
              <Text style={{ color: '#fff', fontWeight: '700' }}>添加到底部菜单</Text>
            </TouchableOpacity>
          </View>
        )}

        {agents.map((ag, idx) => (
          <View key={ag.id} style={styles.agentRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.agentName}>
                {ag.displayName}{' '}
                <Text style={{ color: ag.installedOnHost ? DARK_UI.success : DARK_UI.textMuted, fontSize: 11 }}>
                  {ag.installedOnHost ? '(已安装)' : '(未检测到命令)'}
                </Text>
              </Text>
              <Text style={styles.agentCmd}>命令: {ag.command}</Text>
            </View>
            <TouchableOpacity style={styles.orderBtn} onPress={() => moveAgentOrder(idx, -1)}>
              <Text style={styles.orderText}>↑</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.orderBtn} onPress={() => moveAgentOrder(idx, 1)}>
              <Text style={styles.orderText}>↓</Text>
            </TouchableOpacity>
            <Switch
              value={ag.enabledInTabBar}
              onValueChange={(val) => toggleAgentInMenu(ag.id, val)}
            />
          </View>
        ))}
      </View>

      {/* 2. 终端 TUI 视觉主题与弱网手感配置 */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>2. 高保真终端 TUI 配色与操控手感</Text>
        <View style={styles.themeGrid}>
          {(Object.keys(TERMINAL_THEMES) as TerminalThemeId[]).map((tid) => {
            const t = TERMINAL_THEMES[tid];
            const active = terminalTheme === tid;
            return (
              <TouchableOpacity
                key={tid}
                style={[styles.themePill, active && { borderColor: DARK_UI.primary }]}
                onPress={() => updateUiPrefs({ terminalTheme: tid })}
              >
                <View style={[styles.colorSwatch, { backgroundColor: t.bg, borderColor: t.cursor }]} />
                <Text style={styles.themeName}>{t.name}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={[styles.rowBetween, { marginTop: 12 }]}>
          <Text style={{ color: DARK_UI.text, fontSize: 13 }}>弱网发送即时预测回显提示</Text>
          <Switch
            value={predictiveEchoEnabled}
            onValueChange={(v) => updateUiPrefs({ predictiveEchoEnabled: v })}
          />
        </View>
        <View style={[styles.rowBetween, { marginTop: 12 }]}>
          <Text style={{ color: DARK_UI.text, fontSize: 13 }}>启动与从后台返回时锁定应用</Text>
          <Switch value={appLockEnabled} onValueChange={async (enabled) => {
            try {
              const result = await authenticateAsync({ promptMessage: '确认更改应用锁设置', cancelLabel: '取消' });
              if (result.success) await updateUiPrefs({ appLockEnabled: enabled });
              else Alert.alert('应用锁设置未更改', '请完成系统认证后重试。');
            } catch {
              Alert.alert('无法设置应用锁', '请检查设备的系统认证与安全存储。');
            }
          }} />
        </View>
      </View>

      {/* 3. 宿主机环境诊断（中继、内存、模拟器环境） */}
      {snapshot && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>3. 当前宿主机环境与内存诊断</Text>
          <Text style={styles.diagLine}>主机名称: {snapshot.hostInfo.hostname} ({snapshot.hostInfo.platform}/{snapshot.hostInfo.arch})</Text>
          <Text style={styles.diagLine}>公网加密中继: {snapshot.hostInfo.relayDomain}</Text>
          <Text style={styles.diagLine}>
            系统可用内存: {snapshot.hostInfo.freeMemMb} MB / {snapshot.hostInfo.totalMemMb} MB
          </Text>
          <Text style={styles.diagLine}>
            持久化与模拟器能力: tmux {snapshot.hostInfo.tmuxAvailable ? '✓' : '○ (使用原生 Bun PTY)'} · iOS simctl{' '}
            {snapshot.hostInfo.iosSimctlAvailable ? '✓' : '○'} · Android adb{' '}
            {snapshot.hostInfo.androidAdbAvailable ? '✓' : '○'}
          </Text>
        </View>
      )}

      {/* 4. 多台机器绑定与解绑 */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>4. 主机连接管理</Text>
        <View style={[styles.rowBetween, { marginTop: 10 }]}>
          <TouchableOpacity style={styles.primaryBtn} onPress={onAddAnotherHost}>
            <Text style={{ color: '#fff', fontWeight: '700' }}>+ 扫码绑定另一台机器</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.dangerBtn}
            onPress={() =>
              Alert.alert('解绑当前主机', '解绑后需重新在宿主机扫码才能连接，确认解绑？', [
                { text: '取消', style: 'cancel' },
                { text: '确认解绑', style: 'destructive', onPress: () => unbindCurrentHost() },
              ])
            }
          >
            <Text style={{ color: DARK_UI.danger, fontWeight: '700' }}>解绑当前主机</Text>
          </TouchableOpacity>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: DARK_UI.bg },
  card: {
    backgroundColor: DARK_UI.surface,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    borderRadius: 15,
    padding: 14,
    marginBottom: 14,
  },
  cardTitle: { color: DARK_UI.text, fontSize: 15, fontWeight: '800' },
  cardSub: { color: DARK_UI.textMuted, fontSize: 12, marginTop: 2 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  miniBtn: {
    backgroundColor: DARK_UI.surfaceElevated,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  miniBtnText: { color: DARK_UI.text, fontSize: 12, fontWeight: '700' },
  customBox: {
    backgroundColor: DARK_UI.bg,
    padding: 10,
    borderRadius: 10,
    marginTop: 10,
    gap: 8,
  },
  input: {
    backgroundColor: DARK_UI.surface,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: DARK_UI.text,
    fontSize: 13,
  },
  primaryBtn: {
    backgroundColor: DARK_UI.primary,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  dangerBtn: {
    borderColor: DARK_UI.danger,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
  },
  agentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: DARK_UI.border,
  },
  agentName: { color: DARK_UI.text, fontSize: 14, fontWeight: '700' },
  agentCmd: { color: DARK_UI.textMuted, fontSize: 11, fontFamily: 'Menlo', marginTop: 2 },
  orderBtn: {
    width: 28,
    height: 28,
    borderRadius: 7,
    backgroundColor: DARK_UI.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  orderText: { color: DARK_UI.text, fontWeight: '800' },
  themeGrid: { gap: 8, marginTop: 10 },
  themePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: DARK_UI.bg,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    padding: 10,
    borderRadius: 10,
  },
  colorSwatch: { width: 20, height: 20, borderRadius: 5, borderWidth: 2 },
  themeName: { color: DARK_UI.text, fontSize: 13, fontWeight: '600' },
  diagLine: { color: '#CBD5E1', fontSize: 12, marginTop: 6, fontFamily: 'Menlo' },
});
