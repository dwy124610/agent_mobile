import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeOut } from 'react-native-reanimated';
import { cleanTerminalPreview } from '@agent-mobile/protocol';
import type { TerminalSessionSummary } from '@agent-mobile/protocol';
import { DURATION, enterUp, haptic } from '../motion';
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

export const ShellSessionsScreen = React.memo(function ShellSessionsScreen({
  pageHeader,
  onManageSnippets,
}: {
  pageHeader?: React.ReactNode;
  onManageSnippets: () => void;
}) {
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
  const launching = React.useRef(false);

  const shellSessions = useMemo(
    () => (snapshot?.sessions ?? []).filter((s) => s.agentId === 'shell' && s.status !== 'exited'),
    [snapshot?.sessions],
  );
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
      <ScrollView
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
        <Pressable accessible={false} onPress={Keyboard.dismiss}>
          <Text style={styles.pageTitle}>终端</Text>
          <View style={styles.card}>
            <View style={styles.inputRow}>
              <PressableScale
                accessibilityLabel="选择工作目录"
                style={styles.dirPickerBtn}
                scaleTo={0.99}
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
                activeOpacity={0.86}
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
                  activeOpacity={0.84}
                  onPress={adoptExistingTmux}
                >
                  <Text style={styles.ghostText}>接管 tmux</Text>
                </PressableScale>
              </View>
            )}
          </View>

          <View style={styles.sectionHeaderRow}>
            <View style={styles.sectionTitleGroup}>
              <View style={[styles.sectionMarker, { backgroundColor: ui.primary }]} />
              <Text style={styles.sectionHeader}>快捷命令</Text>
            </View>
            <PressableScale
              onPress={onManageSnippets}
              testID="manage-shell-snippets"
              accessibilityRole="button"
              accessibilityLabel="管理快捷命令"
              style={styles.linkBtn}
            >
              <Text style={styles.linkText}>管理</Text>
            </PressableScale>
          </View>

          <View style={styles.chipsGrid}>
            {snippets.map((sn) => (
              <View key={sn.id} style={styles.snippetWrap}>
                <PressableScale
                  style={styles.snippetChip}
                  scaleTo={0.985}
                  activeOpacity={0.84}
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
                  <Text style={styles.snippetLabel} numberOfLines={1} testID={`shell-snippet-${sn.id}`}>
                    {sn.label}
                  </Text>
                  <Text style={styles.snippetCmd} numberOfLines={1}>
                    {sn.command}
                  </Text>
                </PressableScale>
              </View>
            ))}
          </View>

          <View style={[styles.sectionHeaderRow, { marginTop: SPACING.xl }]}>
            <View style={styles.sectionTitleGroup}>
              <View style={[styles.sectionMarker, { backgroundColor: ui.success }]} />
              <Text style={styles.sectionHeader}>活跃窗口</Text>
            </View>
            <View style={styles.sectionCountBadge}>
              <Text style={styles.sectionCountText}>{shellSessions.length}</Text>
            </View>
          </View>

          {shellSessions.length === 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.mutedEmpty}>暂无活跃终端</Text>
            </View>
          ) : (
            shellSessions.map((sess, idx) => (
              <Animated.View
                key={sess.sessionId}
                entering={idx < 6 ? enterUp(idx) : undefined}
                exiting={FadeOut.duration(DURATION.exitFast)}
              >
                <PressableScale
                  style={styles.shellCard}
                  scaleTo={0.99}
                  activeOpacity={0.86}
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
                    {cleanTerminalPreview(sess.lastLinePreview) || '…'}
                  </Text>
                </PressableScale>
              </Animated.View>
            ))
          )}
        </Pressable>
      </ScrollView>

      <DirectoryTreeSheet
        visible={showDirPicker}
        value={cwd}
        title="选择终端工作目录"
        onSelect={setCwd}
        onClose={() => setShowDirPicker(false)}
      />
    </View>
  );
});

const createStyles = (ui: UiColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: ui.bg },
    pageTitle: { ...TYPOGRAPHY.pageTitle, color: ui.text, marginBottom: SPACING.md },
    scroll: { flex: 1 },
    scrollContent: { paddingHorizontal: SPACING.lg, paddingTop: SPACING.xs, paddingBottom: 32 },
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
      minHeight: 42,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: ui.surface,
      borderColor: ui.borderStrong,
      borderWidth: 1,
      borderRadius: RADIUS.sm,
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
      minHeight: 42,
      backgroundColor: ui.surface,
      borderColor: ui.borderStrong,
      borderWidth: 1,
      borderRadius: RADIUS.sm,
      paddingHorizontal: SPACING.md,
      color: ui.text,
      fontSize: 14,
    },
    primaryBtn: {
      backgroundColor: ui.primary,
      paddingHorizontal: 14,
      minHeight: 42,
      borderRadius: RADIUS.sm,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
    },
    primaryText: { color: ui.onPrimary, fontWeight: '600', fontSize: 14 },
    ghostBtn: {
      backgroundColor: ui.surface,
      borderColor: ui.borderStrong,
      borderWidth: 1,
      paddingHorizontal: 12,
      minHeight: 42,
      borderRadius: RADIUS.sm,
      justifyContent: 'center',
    },
    ghostText: { color: ui.text, fontWeight: '600', fontSize: 13 },
    sectionHeaderRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: SPACING.sm,
    },
    sectionTitleGroup: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    sectionMarker: {
      width: 3.5,
      height: 15,
      borderRadius: RADIUS.pill,
    },
    sectionHeader: { ...TYPOGRAPHY.sectionTitle, color: ui.text },
    sectionCountBadge: {
      backgroundColor: ui.surfaceElevated,
      borderWidth: 1,
      borderColor: ui.borderDivider,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: RADIUS.pill,
    },
    sectionCountText: {
      fontSize: 12,
      fontWeight: '600',
      color: ui.textMuted,
      fontVariant: ['tabular-nums'],
    },
    linkBtn: { paddingVertical: 4, paddingHorizontal: 4 },
    linkText: { color: ui.accentText, fontSize: 13.5, fontWeight: '600' },
    chipsGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
      rowGap: SPACING.sm,
    },
    snippetWrap: { width: '48.8%' },
    snippetChip: {
      width: '100%',
      backgroundColor: ui.surface,
      borderRadius: RADIUS.md,
      padding: SPACING.md,
      ...cardElevation(ui),
    },
    snippetLabel: { ...TYPOGRAPHY.bodyMedium, color: ui.text },
    snippetCmd: { ...TYPOGRAPHY.mono, fontSize: 12.5, color: ui.textMuted, marginTop: 4 },
    emptyCard: {
      backgroundColor: ui.surface,
      borderRadius: RADIUS.lg,
      padding: SPACING.lg,
      alignItems: 'center',
      ...cardElevation(ui),
    },
    mutedEmpty: { ...TYPOGRAPHY.caption, color: ui.textMuted },
    rowBetween: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: SPACING.sm,
    },
    shellCard: {
      backgroundColor: ui.surface,
      borderRadius: RADIUS.lg,
      padding: 14,
      marginBottom: SPACING.sm,
      ...cardElevation(ui),
    },
    shellTitleRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
    shellTitle: { ...TYPOGRAPHY.cardTitle, color: ui.text, flexShrink: 1 },
    closeBtn: {
      paddingHorizontal: 10,
      height: 30,
      borderRadius: RADIUS.sm,
      backgroundColor: ui.dangerSoft,
      borderWidth: 1,
      borderColor: ui.dangerBorder,
      justifyContent: 'center',
    },
    closeBtnText: { color: ui.danger, fontSize: 12.5, fontWeight: '600' },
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
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: ui.borderDivider,
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: RADIUS.sm,
      marginTop: SPACING.sm,
      overflow: 'hidden',
    },
  });
