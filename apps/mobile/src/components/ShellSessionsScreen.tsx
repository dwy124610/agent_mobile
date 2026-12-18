import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, {
  FadeOut,
  LinearTransition,
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import type { ShellSnippetItem, TerminalSessionSummary } from '@agent-mobile/protocol';
import { enterUp, haptic } from '../motion';
import { useAgentMobileStore } from '../store';
import {
  RADIUS,
  SPACING,
  TYPOGRAPHY,
  cardElevation,
  useAppTheme,
  type UiColors,
} from '../theme';
import { formatLocalDateTime, formatShortPath } from '../sessionFormat';
import { AppIcon } from './AppIcons';
import { DirectoryTreeSheet } from './DirectoryTreePicker';
import { PressableScale } from './motion';

export function ShellSessionsScreen() {
  const { ui } = useAppTheme();
  const styles = useMemo(() => createStyles(ui), [ui]);

  const snapshot = useAgentMobileStore((s) => s.snapshot);
  const upsertSessionSummary = useAgentMobileStore((s) => s.upsertSessionSummary);
  const openSessionWorkspace = useAgentMobileStore((s) => s.openSessionWorkspace);
  const callRpc = useAgentMobileStore((s) => s.callRpc);

  const [cwd, setCwd] = useState(snapshot?.recentDirs[0] ?? '~');
  const [showDirPicker, setShowDirPicker] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [creatingShell, setCreatingShell] = useState(false);
  const [tmuxAttachName, setTmuxAttachName] = useState('');
  const [newSnippetLabel, setNewSnippetLabel] = useState('');
  const [newSnippetCmd, setNewSnippetCmd] = useState('');
  const [addingSnippet, setAddingSnippet] = useState(false);
  const launching = React.useRef(false);

  const scrollY = useSharedValue(0);
  const scrollHandler = useAnimatedScrollHandler({
    onScroll: (e) => {
      'worklet';
      scrollY.value = e.contentOffset.y;
    },
  });
  const headerHairlineStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      opacity: interpolate(scrollY.value, [0, 12], [0, 1], 'clamp'),
    };
  });

  const shellSessions = (snapshot?.sessions ?? []).filter((s) => s.agentId === 'shell' && s.status !== 'exited');
  const snippets = snapshot?.shellSnippets ?? [];

  const createMacShell = async (initialCommand?: string) => {
    if (launching.current) return;
    Keyboard.dismiss();
    launching.current = true;
    setCreatingShell(true);
    haptic.light();
    try {
      const res = await callRpc<{ session: TerminalSessionSummary }>('session.create', {
        agentId: 'shell',
        cwd: cwd.trim() || '~',
        initialPrompt: initialCommand,
        cols: 76,
        rows: 30,
      });
      upsertSessionSummary(res.session);
      haptic.success();
      openSessionWorkspace(res.session.sessionId);
    } catch (err) {
      Alert.alert('新建终端失败', err instanceof Error ? err.message : '');
    } finally {
      launching.current = false;
      setCreatingShell(false);
    }
  };

  const adoptExistingTmux = async () => {
    if (launching.current || !tmuxAttachName.trim()) return;
    Keyboard.dismiss();
    launching.current = true;
    try {
      const res = await callRpc<{ session: TerminalSessionSummary }>('session.adoptTmux', {
        tmuxSessionName: tmuxAttachName.trim(),
        agentId: 'shell',
      });
      upsertSessionSummary(res.session);
      setTmuxAttachName('');
      openSessionWorkspace(res.session.sessionId);
    } catch (err) {
      Alert.alert('接管 tmux 失败', err instanceof Error ? err.message : '');
    } finally {
      launching.current = false;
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
    try {
      await callRpc('config.saveSnippets', { snippets: next });
      setNewSnippetLabel('');
      setNewSnippetCmd('');
      setAddingSnippet(false);
    } catch (err) {
      Alert.alert('保存失败', err instanceof Error ? err.message : '');
    }
  };

  const handleKillShell = (sessionId: string) => {
    callRpc('session.kill', { sessionId }).catch((err) => {
      Alert.alert('关闭失败', err instanceof Error ? err.message : '');
    });
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const snap = await callRpc('host.getSnapshot', {});
      if (snap && typeof snap === 'object') {
        useAgentMobileStore.setState({ snapshot: snap as NonNullable<typeof snapshot> });
      }
    } catch {
      // ignore offline
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <View style={styles.root}>
      <View style={styles.pageHeader}>
        <Text style={styles.pageTitle}>终端</Text>
        <Animated.View style={[styles.headerHairline, headerHairlineStyle]} />
      </View>

      <Animated.ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        showsVerticalScrollIndicator={false}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={16}
        onScroll={scrollHandler}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={ui.primary}
          />
        }
      >
        <Pressable accessible={false} onPress={Keyboard.dismiss}>
        <View style={styles.card}>
          <View style={styles.inputRow}>
            <PressableScale
              accessibilityLabel="选择工作目录"
              style={styles.dirPickerBtn}
              scaleTo={0.985}
              onPress={() => {
                Keyboard.dismiss();
                setShowDirPicker(true);
              }}
            >
              <AppIcon name="folder" size={15} color={ui.accentText} />
              <Text numberOfLines={1} style={styles.dirPickerText}>
                {formatShortPath(cwd)}
              </Text>
              <AppIcon name="chevronDown" size={14} color={ui.textMuted} />
            </PressableScale>
            <PressableScale
              style={styles.primaryBtn}
              activeOpacity={0.85}
              disabled={creatingShell}
              onPress={() => createMacShell()}
            >
              {creatingShell ? (
                <ActivityIndicator size="small" color={ui.onPrimary} />
              ) : (
                <>
                  <AppIcon name="plus" size={15} color={ui.onPrimary} />
                  <Text style={styles.primaryText}>新建</Text>
                </>
              )}
            </PressableScale>
          </View>

          {snapshot?.hostInfo.tmuxAvailable && (
            <View style={[styles.inputRow, { marginTop: SPACING.sm }]}>
              <TextInput
                style={styles.input}
                value={tmuxAttachName}
                onChangeText={setTmuxAttachName}
                placeholder="tmux 会话名"
                placeholderTextColor={ui.textMuted}
                autoCapitalize="none"
              />
              <PressableScale
                style={styles.ghostBtn}
                activeOpacity={0.8}
                onPress={adoptExistingTmux}
              >
                <Text style={styles.ghostText}>接管 tmux</Text>
              </PressableScale>
            </View>
          )}
        </View>

        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionHeader}>快捷命令</Text>
          <PressableScale onPress={() => setAddingSnippet(!addingSnippet)}>
            <Text style={styles.linkText}>{addingSnippet ? '收起' : '+ 新增'}</Text>
          </PressableScale>
        </View>

        {addingSnippet && (
          <Animated.View entering={enterUp(0)} style={[styles.card, { marginBottom: SPACING.md }]}>
            <TextInput
              style={[styles.input, { marginBottom: SPACING.sm }]}
              value={newSnippetLabel}
              onChangeText={setNewSnippetLabel}
              placeholder="名称，如 重启服务"
              placeholderTextColor={ui.textMuted}
            />
            <View style={styles.inputRow}>
              <TextInput
                style={styles.input}
                value={newSnippetCmd}
                onChangeText={setNewSnippetCmd}
                placeholder="Shell 命令"
                placeholderTextColor={ui.textMuted}
                autoCapitalize="none"
              />
              <PressableScale style={styles.primaryBtn} onPress={saveNewSnippet}>
                <Text style={styles.primaryText}>保存</Text>
              </PressableScale>
            </View>
          </Animated.View>
        )}

        <View style={styles.chipsGrid}>
          {snippets.map((sn, idx) => (
            <Animated.View
              key={sn.id}
              entering={enterUp(idx)}
              exiting={FadeOut.duration(180)}
              layout={LinearTransition.springify().damping(24).stiffness(220)}
              style={styles.snippetWrap}
            >
              <PressableScale
                style={styles.snippetChip}
                scaleTo={0.98}
                activeOpacity={0.8}
                onPress={() => {
                  const firstActive = shellSessions[0];
                  if (firstActive) {
                    callRpc('pty.input', {
                      sessionId: firstActive.sessionId,
                      text: sn.command,
                      submit: sn.autoExecute,
                      bracketedPaste: false,
                    }).catch((err) => {
                      Alert.alert('发送失败', err instanceof Error ? err.message : '');
                    });
                    openSessionWorkspace(firstActive.sessionId);
                  } else {
                    void createMacShell(sn.command);
                  }
                }}
              >
                <Text style={styles.snippetLabel} numberOfLines={1}>
                  {sn.label}
                </Text>
                <Text style={styles.snippetCmd} numberOfLines={1}>
                  {sn.command}
                </Text>
              </PressableScale>
            </Animated.View>
          ))}
        </View>

        <View style={[styles.sectionHeaderRow, { marginTop: SPACING.xl }]}>
          <Text style={styles.sectionHeader}>活跃窗口</Text>
          <Text style={styles.sectionCount}>{shellSessions.length}</Text>
        </View>

        {shellSessions.length === 0 ? (
          <Text style={styles.mutedEmpty}>暂无活跃终端</Text>
        ) : (
          shellSessions.map((sess, idx) => (
            <Animated.View
              key={sess.sessionId}
              entering={enterUp(idx)}
              exiting={FadeOut.duration(180)}
              layout={LinearTransition.springify().damping(24).stiffness(220)}
            >
              <PressableScale
                style={styles.shellCard}
                scaleTo={0.98}
                activeOpacity={0.82}
                onPress={() => openSessionWorkspace(sess.sessionId)}
              >
                <View style={styles.rowBetween}>
                  <View style={styles.shellTitleRow}>
                    <AppIcon name="terminal" size={15} color={ui.success} />
                    <Text style={styles.shellTitle} numberOfLines={1}>
                      {sess.title}
                    </Text>
                  </View>
                  <PressableScale
                    style={styles.closeBtn}
                    haptic="warning"
                    onPress={() => handleKillShell(sess.sessionId)}
                  >
                    <Text style={styles.closeBtnText}>关闭</Text>
                  </PressableScale>
                </View>
                <View style={styles.shellMetaRow}>
                  <Text style={styles.shellCwd} numberOfLines={1}>
                    {formatShortPath(sess.cwd)}
                  </Text>
                  <Text style={styles.shellTime}>{formatLocalDateTime(sess.updatedAt)}</Text>
                </View>
                <Text style={styles.shellPreview} numberOfLines={2}>
                  {sess.lastLinePreview || '…'}
                </Text>
              </PressableScale>
            </Animated.View>
          ))
        )}
        </Pressable>
      </Animated.ScrollView>

      <DirectoryTreeSheet
        visible={showDirPicker}
        value={cwd}
        title="选择终端工作目录"
        onSelect={setCwd}
        onClose={() => setShowDirPicker(false)}
      />
    </View>
  );
}

const createStyles = (ui: UiColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: ui.bg },
    pageHeader: {
      backgroundColor: ui.bg,
      paddingHorizontal: SPACING.lg,
      paddingVertical: SPACING.md,
      position: 'relative',
    },
    headerHairline: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      height: StyleSheet.hairlineWidth,
      backgroundColor: ui.border,
    },
    pageTitle: { ...TYPOGRAPHY.pageTitle, color: ui.text },
    scroll: { flex: 1 },
    scrollContent: { padding: SPACING.lg, paddingBottom: 32 },
    card: {
      backgroundColor: ui.surface,
      borderRadius: RADIUS.lg,
      padding: SPACING.md,
      marginBottom: SPACING.lg,
      ...cardElevation(ui),
    },
    inputRow: { flexDirection: 'row', gap: SPACING.sm, alignItems: 'center' },
    dirPickerBtn: {
      flex: 1,
      minHeight: 44,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: ui.bg,
      borderColor: ui.border,
      borderWidth: 1,
      borderRadius: RADIUS.md,
      paddingHorizontal: SPACING.md,
    },
    dirPickerText: {
      flex: 1,
      color: ui.text,
      fontSize: 14,
      fontWeight: '500',
    },
    input: {
      flex: 1,
      minHeight: 44,
      backgroundColor: ui.bg,
      borderColor: ui.border,
      borderWidth: 1,
      borderRadius: RADIUS.md,
      paddingHorizontal: SPACING.md,
      color: ui.text,
      fontSize: 14,
    },
    primaryBtn: {
      backgroundColor: ui.primary,
      paddingHorizontal: 14,
      minHeight: 44,
      borderRadius: RADIUS.md,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
    },
    primaryText: { color: ui.onPrimary, fontWeight: '700', fontSize: 14 },
    ghostBtn: {
      backgroundColor: ui.surfaceElevated,
      borderColor: ui.border,
      borderWidth: 1,
      paddingHorizontal: 12,
      minHeight: 44,
      borderRadius: RADIUS.md,
      justifyContent: 'center',
    },
    ghostText: { color: ui.text, fontWeight: '600', fontSize: 13 },
    sectionHeaderRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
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
    linkText: { color: ui.accentText, fontSize: 13, fontWeight: '700' },
    chipsGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
      rowGap: SPACING.sm,
    },
    snippetWrap: {
      width: '48.6%',
    },
    snippetChip: {
      width: '100%',
      backgroundColor: ui.surface,
      borderRadius: RADIUS.md,
      padding: SPACING.md,
      ...cardElevation(ui),
    },
    snippetLabel: { ...TYPOGRAPHY.bodyMedium, color: ui.text },
    snippetCmd: { ...TYPOGRAPHY.mono, fontSize: 13, color: ui.textMuted, marginTop: 4 },
    mutedEmpty: { ...TYPOGRAPHY.body, color: ui.textMuted, paddingVertical: SPACING.sm },
    rowBetween: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: SPACING.sm,
    },
    shellCard: {
      backgroundColor: ui.surface,
      borderRadius: RADIUS.lg,
      padding: SPACING.lg,
      marginBottom: SPACING.md,
      ...cardElevation(ui),
    },
    shellTitleRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
    shellTitle: { ...TYPOGRAPHY.cardTitle, color: ui.text, flexShrink: 1 },
    closeBtn: {
      paddingHorizontal: 10,
      height: 30,
      borderRadius: RADIUS.sm,
      backgroundColor: ui.dangerSoft,
      justifyContent: 'center',
    },
    closeBtnText: { color: ui.danger, fontSize: 13, fontWeight: '700' },
    shellMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: SPACING.sm,
      marginTop: 6,
    },
    shellCwd: { ...TYPOGRAPHY.caption, color: ui.textMuted, flex: 1 },
    shellTime: { fontSize: 12, color: ui.textMuted, fontVariant: ['tabular-nums'] },
    shellPreview: {
      ...TYPOGRAPHY.mono,
      color: ui.codeText,
      backgroundColor: ui.codeBg,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: RADIUS.sm,
      marginTop: SPACING.sm,
      overflow: 'hidden',
    },
  });
