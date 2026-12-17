import React, { useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import type { ShellSnippetItem, TerminalSessionSummary } from '@agent-mobile/protocol';
import { useAgentMobileStore } from '../store';
import { DARK_UI } from '../theme';

export function ShellSessionsScreen() {
  const snapshot = useAgentMobileStore((s) => s.snapshot);
  const openSessionWorkspace = useAgentMobileStore((s) => s.openSessionWorkspace);
  const callRpc = useAgentMobileStore((s) => s.callRpc);

  const [cwd, setCwd] = useState(snapshot?.recentDirs[0] ?? '~');
  const [tmuxAttachName, setTmuxAttachName] = useState('');
  const [newSnippetLabel, setNewSnippetLabel] = useState('');
  const [newSnippetCmd, setNewSnippetCmd] = useState('');
  const [addingSnippet, setAddingSnippet] = useState(false);

  const shellSessions = (snapshot?.sessions ?? []).filter((s) => s.agentId === 'shell');
  const snippets = snapshot?.shellSnippets ?? [];

  const createMacShell = async (initialCommand?: string) => {
    try {
      const res = await callRpc<{ session: TerminalSessionSummary }>('session.create', {
        agentId: 'shell',
        cwd: cwd.trim() || '~',
        initialPrompt: initialCommand,
        cols: 76,
        rows: 30,
      });
      openSessionWorkspace(res.session.sessionId);
    } catch (err) {
      Alert.alert('新建终端失败', err instanceof Error ? err.message : '');
    }
  };

  const adoptExistingTmux = async () => {
    if (!tmuxAttachName.trim()) return;
    try {
      const res = await callRpc<{ session: TerminalSessionSummary }>('session.adoptTmux', {
        tmuxSessionName: tmuxAttachName.trim(),
        agentId: 'shell',
      });
      setTmuxAttachName('');
      openSessionWorkspace(res.session.sessionId);
    } catch (err) {
      Alert.alert('接管 tmux 失败', err instanceof Error ? err.message : '');
    }
  };

  const saveNewSnippet = async () => {
    if (!newSnippetLabel.trim() || !newSnippetCmd.trim()) return;
    const next: ShellSnippetItem[] = [
      ...snippets,
      {
        id: `snip_${Date.now()}`,
        label: newSnippetLabel.trim(),
        command: newSnippetCmd.trim(),
        autoExecute: true,
      },
    ];
    await callRpc('config.saveSnippets', { snippets: next });
    setNewSnippetLabel('');
    setNewSnippetCmd('');
    setAddingSnippet(false);
  };

  return (
    <ScrollView style={styles.root} contentContainerStyle={{ padding: 14, paddingBottom: 32 }}>
      <View style={styles.launchCard}>
        <Text style={styles.title}>Mac 通用终端（zsh / bash）</Text>
        <Text style={styles.sub}>
          随时执行常规 macOS 运维命令、Git 操作、进程检查，进入终端后还支持一键开启「直通全键盘」操控 vim / htop。
        </Text>

        <View style={styles.inputRow}>
          <TextInput
            style={styles.input}
            value={cwd}
            onChangeText={setCwd}
            placeholder="启动目录，如 ~/orca"
            placeholderTextColor={DARK_UI.textMuted}
            autoCapitalize="none"
          />
          <TouchableOpacity style={styles.primaryBtn} onPress={() => createMacShell()}>
            <Text style={styles.primaryText}>+ 新建终端</Text>
          </TouchableOpacity>
        </View>

        {snapshot?.hostInfo.tmuxAvailable && (
          <View style={[styles.inputRow, { marginTop: 8 }]}>
            <TextInput
              style={styles.input}
              value={tmuxAttachName}
              onChangeText={setTmuxAttachName}
              placeholder="输入本机已有 tmux 会话名直接接管..."
              placeholderTextColor={DARK_UI.textMuted}
              autoCapitalize="none"
            />
            <TouchableOpacity style={styles.ghostBtn} onPress={adoptExistingTmux}>
              <Text style={styles.ghostText}>接管 tmux</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>

      {/* Mac 常用命令收藏芯片（点按直接开终端或跑命令） */}
      <View style={styles.rowBetween}>
        <Text style={styles.sectionHeader}>Mac 快捷运维命令芯片（点按立即在新终端执行）</Text>
        <TouchableOpacity onPress={() => setAddingSnippet(!addingSnippet)}>
          <Text style={{ color: DARK_UI.primary, fontSize: 12, fontWeight: '700' }}>
            {addingSnippet ? '收起' : '+ 自定义'}
          </Text>
        </TouchableOpacity>
      </View>

      {addingSnippet && (
        <View style={[styles.launchCard, { marginBottom: 10 }]}>
          <TextInput
            style={[styles.input, { marginBottom: 8 }]}
            value={newSnippetLabel}
            onChangeText={setNewSnippetLabel}
            placeholder="芯片名称，如 重启服务"
            placeholderTextColor={DARK_UI.textMuted}
          />
          <View style={styles.inputRow}>
            <TextInput
              style={styles.input}
              value={newSnippetCmd}
              onChangeText={setNewSnippetCmd}
              placeholder="Shell 命令，如 pm2 restart all"
              placeholderTextColor={DARK_UI.textMuted}
              autoCapitalize="none"
            />
            <TouchableOpacity style={styles.primaryBtn} onPress={saveNewSnippet}>
              <Text style={styles.primaryText}>保存</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      <View style={styles.chipsWrap}>
        {snippets.map((sn) => (
          <TouchableOpacity
            key={sn.id}
            style={styles.snippetChip}
            onPress={() => {
              const firstActive = shellSessions.find((s) => s.status !== 'exited');
              if (firstActive) {
                callRpc('pty.input', {
                  sessionId: firstActive.sessionId,
                  text: sn.command,
                  submit: sn.autoExecute,
                  bracketedPaste: false,
                }).catch(() => {});
                openSessionWorkspace(firstActive.sessionId);
              } else {
                createMacShell(sn.command);
              }
            }}
          >
            <Text style={styles.snippetLabel}>⚡ {sn.label}</Text>
            <Text style={styles.snippetCmd} numberOfLines={1}>
              {sn.command}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <Text style={[styles.sectionHeader, { marginTop: 18 }]}>
        活跃中的通用终端窗口 ({shellSessions.length})
      </Text>
      {shellSessions.length === 0 ? (
        <Text style={{ color: DARK_UI.textMuted, fontSize: 13 }}>暂无活跃 Shell 窗口</Text>
      ) : (
        shellSessions.map((sess) => (
          <TouchableOpacity
            key={sess.sessionId}
            style={styles.shellCard}
            onPress={() => openSessionWorkspace(sess.sessionId)}
          >
            <View style={styles.rowBetween}>
              <Text style={styles.shellTitle}>$_ {sess.title}</Text>
              <TouchableOpacity
                onPress={() => callRpc('session.kill', { sessionId: sess.sessionId })}
              >
                <Text style={{ color: DARK_UI.danger, fontSize: 12, fontWeight: '700' }}>关闭</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.shellCwd}>{sess.cwd}</Text>
            <Text style={styles.shellPreview} numberOfLines={2}>
              {sess.lastLinePreview}
            </Text>
          </TouchableOpacity>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: DARK_UI.bg },
  launchCard: {
    backgroundColor: DARK_UI.surface,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    borderRadius: 15,
    padding: 14,
    marginBottom: 16,
  },
  title: { color: DARK_UI.text, fontSize: 16, fontWeight: '800' },
  sub: { color: DARK_UI.textMuted, fontSize: 12, lineHeight: 18, marginTop: 4, marginBottom: 10 },
  inputRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  input: {
    flex: 1,
    backgroundColor: DARK_UI.bg,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 9,
    color: DARK_UI.text,
    fontSize: 13,
  },
  primaryBtn: {
    backgroundColor: DARK_UI.primary,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
  },
  primaryText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  ghostBtn: {
    backgroundColor: DARK_UI.surfaceElevated,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
  },
  ghostText: { color: DARK_UI.text, fontWeight: '600', fontSize: 12 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  sectionHeader: { color: DARK_UI.textMuted, fontSize: 12, fontWeight: '700' },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  snippetChip: {
    width: '48%',
    backgroundColor: DARK_UI.surface,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    borderRadius: 11,
    padding: 10,
  },
  snippetLabel: { color: DARK_UI.text, fontSize: 13, fontWeight: '700' },
  snippetCmd: { color: DARK_UI.textMuted, fontSize: 11, fontFamily: 'Menlo', marginTop: 3 },
  shellCard: {
    backgroundColor: DARK_UI.surface,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    borderRadius: 13,
    padding: 12,
    marginBottom: 9,
  },
  shellTitle: { color: '#56D364', fontSize: 14, fontWeight: '700', fontFamily: 'Menlo' },
  shellCwd: { color: DARK_UI.textMuted, fontSize: 11, marginTop: 3 },
  shellPreview: {
    color: '#CBD5E1',
    fontSize: 12,
    fontFamily: 'Menlo',
    backgroundColor: DARK_UI.bg,
    padding: 8,
    borderRadius: 8,
    marginTop: 7,
  },
});
