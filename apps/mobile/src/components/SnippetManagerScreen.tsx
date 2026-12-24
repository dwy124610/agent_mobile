import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, BackHandler, Keyboard, KeyboardAvoidingView,
  PanResponder, Platform, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { getRandomBytes } from 'expo-crypto';
import { isBuiltinShellSnippet, randomId, sameShellSnippet, type ShellSnippetItem } from '@agent-mobile/protocol';
import { haptic } from '../motion';
import { useAgentMobileStore } from '../store';
import { RADIUS, SPACING, TYPOGRAPHY, cardElevation, useAppReducedMotion, useAppTheme, type UiColors } from '../theme';
import { AppIcon } from './AppIcons';
import { PressableScale } from './motion';
import { ClippedDisclosure } from './motion/ClippedDisclosure';

const ROW = 60;
const EMPTY: ShellSnippetItem[] = [];
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(x, hi));
type Drag = { index: number; target: number; translation: number };

function Grip({ label, id, index, count, color, onStart, onMove, onFinish, onReorder }: {
  label: string; id: string; index: number; count: number; color: string;
  onStart: (index: number, y: number) => void;
  onMove: (distance: number, y: number) => void;
  onFinish: (commit: boolean) => void;
  onReorder: (from: number, to: number) => void;
}) {
  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => count > 1,
    onPanResponderGrant: event => onStart(index, event.nativeEvent.pageY),
    onPanResponderMove: (_event, state) => onMove(state.dy, state.moveY),
    onPanResponderRelease: (_event, state) => {
      if (Math.abs(state.dy) > 0) onMove(state.dy, state.moveY);
      onFinish(true);
    },
    onPanResponderTerminationRequest: () => false,
    onPanResponderTerminate: () => onFinish(false),
  }), [count, index, onStart, onMove, onFinish]);
  return (
      <View {...responder.panHandlers} collapsable={false} accessible accessibilityRole="adjustable"
        accessibilityLabel={`排序：${label}`} accessibilityValue={{ min: 1, now: index + 1, max: count }}
        accessibilityActions={[
          ...(index > 0 ? [{ name: 'decrement', label: '上移' }] : []),
          ...(index < count - 1 ? [{ name: 'increment', label: '下移' }] : []),
        ]}
        onAccessibilityAction={({ nativeEvent }) => {
          const delta = nativeEvent.actionName === 'decrement' ? -1 : nativeEvent.actionName === 'increment' ? 1 : 0;
          if (delta) onReorder(index, index + delta);
        }}
        style={gripStyles.handle} testID={`snippet-grip-${id}`}>
        <Text style={[gripStyles.icon, { color }]} accessible={false}>☰</Text>
      </View>
  );
}
const gripStyles = StyleSheet.create({
  handle: { width: 46, height: ROW, alignItems: 'center', justifyContent: 'center' },
  icon: { fontSize: 18 },
});

export function SnippetManagerScreen({ onClose }: { onClose: () => void }) {
  const { ui } = useAppTheme();
  const styles = useMemo(() => makeStyles(ui), [ui]);
  const reducedMotion = useAppReducedMotion();
  const current = useAgentMobileStore((state) => state.snapshot?.shellSnippets ?? EMPTY);
  const hostId = useAgentMobileStore((state) => state.activeHostId);
  const callRpc = useAgentMobileStore((state) => state.callRpc);
  const [base, setBase] = useState(() => current);
  const [items, setItems] = useState(() => current);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [command, setCommand] = useState('');
  const [saving, setSaving] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const busy = useRef(false);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const viewport = useRef<React.ComponentRef<typeof View>>(null);
  const viewportSize = useRef({ top: 0, height: 0, content: 0 });
  const scrollY = useRef(0);
  const live = useRef<{
    origin: number; distance: number; absolute: number; preview: Drag; raf?: number;
  } | null>(null);
  const changed = base.length !== items.length || base.some((value, index) => !items[index] || !sameShellSnippet(value, items[index]!));
  const hasDraft = adding && Boolean(name.trim() || command.trim());

  const close = useCallback(() => {
    if (busy.current || live.current) return;
    Keyboard.dismiss();
    if (changed || hasDraft) Alert.alert('放弃未保存的修改？', '', [
      { text: '继续编辑', style: 'cancel' },
      { text: '放弃', style: 'destructive', onPress: onClose },
    ]);
    else onClose();
  }, [changed, hasDraft, onClose]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { close(); return true; });
    return () => sub.remove();
  }, [close]);
  useEffect(() => {
    // A fresh snapshot can replace the initial list only while it is untouched.
    if (!changed && !drag && !busy.current) {
      setBase(current);
      setItems(current);
    }
  }, [changed, current, drag]);
  useEffect(() => () => {
    if (live.current?.raf !== undefined) cancelAnimationFrame(live.current.raf);
  }, []);

  const reorder = useCallback((from: number, to: number) => {
    if (from === to) return;
    setItems(rows => {
      if (from < 0 || to < 0 || from >= rows.length || to >= rows.length) return rows;
      const next = [...rows];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved!);
      return next;
    });
    haptic.selection();
  }, []);
  const updatePreview = useCallback(() => {
    const hold = live.current;
    if (!hold) return;
    const { index } = hold.preview;
    const translation = clamp(hold.distance + scrollY.current - hold.origin,
      -index * ROW, (items.length - 1 - index) * ROW);
    const target = clamp(index + Math.round(translation / ROW), 0, items.length - 1);
    if (hold.preview.target !== target) haptic.selection();
    hold.preview = { index, translation, target };
    setDrag(hold.preview);
  }, [items.length]);
  const start = useCallback((index: number, y: number) => {
    if (busy.current || live.current) return;
    Keyboard.dismiss();
    viewport.current?.measureInWindow((_x, top, _width, height) => {
      viewportSize.current = { ...viewportSize.current, top, height };
    });
    const preview = { index, translation: 0, target: index };
    const hold = { origin: scrollY.current, distance: 0, absolute: y, preview, raf: undefined as number | undefined };
    live.current = hold;
    setDrag(preview);
    haptic.light();
    const autoScroll = () => {
      if (live.current !== hold) return;
      const { top, height, content } = viewportSize.current;
      const y = hold.absolute - top;
      const band = Math.min(height / 4, 54);
      if (band > 0) {
        const speed = y < band ? -clamp((band - y) / 5, 0, 12)
          : y > height - band ? clamp((y - height + band) / 5, 0, 12) : 0;
        const offset = clamp(scrollY.current + speed, 0, Math.max(0, content - height));
        if (offset !== scrollY.current) {
          scrollY.current = offset;
          scrollRef.current?.scrollTo({ y: offset, animated: false });
          updatePreview();
        }
      }
      hold.raf = requestAnimationFrame(autoScroll);
    };
    hold.raf = requestAnimationFrame(autoScroll);
  }, [updatePreview]);
  const move = useCallback((distance: number, y: number) => {
    if (!live.current) return;
    live.current.distance = distance;
    live.current.absolute = y;
    updatePreview();
  }, [updatePreview]);
  const finish = useCallback((commit: boolean) => {
    const hold = live.current;
    if (!hold) return;
    if (hold.raf !== undefined) cancelAnimationFrame(hold.raf);
    live.current = null;
    if (commit) reorder(hold.preview.index, hold.preview.target);
    setDrag(null);
  }, [reorder]);

  function add() {
    if (!name.trim() || !command.trim() || busy.current) return;
    Keyboard.dismiss();
    setItems(prev => [...prev, {
      id: `snip_${randomId(getRandomBytes)}`, label: name.trim(), command: command.trim(), autoExecute: true,
    }]);
    setName('');
    setCommand('');
    setAdding(false);
  }

  function remove(item: ShellSnippetItem) {
    if (isBuiltinShellSnippet(item.id) || busy.current) return;
    Alert.alert('删除快捷命令？', item.label, [
      { text: '取消', style: 'cancel' },
      { text: '删除', style: 'destructive', onPress: () => setItems(prev => prev.filter(row => row.id !== item.id)) },
    ]);
  }

  async function save() {
    if (!changed || busy.current || live.current || !hostId || hasDraft) return;
    Keyboard.dismiss();
    busy.current = true;
    setSaving(true);
    try {
      const { snippets } = await callRpc<{ snippets: ShellSnippetItem[] }>('config.manageSnippets', {
        previous: base, snippets: items,
      });
      useAgentMobileStore.setState(s =>
        s.activeHostId === hostId && s.snapshot ? { snapshot: { ...s.snapshot, shellSnippets: snippets } } : s);
      haptic.success();
      onClose();
    } catch (error) {
      Alert.alert('未能保存', error instanceof Error ? error.message : '请稍后再试。');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return (
    <KeyboardAvoidingView style={styles.screen} testID="snippet-manager-screen"
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.header}>
        <PressableScale style={styles.navButton} onPress={close} disabled={saving}
          testID="snippet-manager-back" accessibilityRole="button" accessibilityLabel="返回终端">
          <AppIcon name="chevronLeft" size={22} color={ui.accentText} />
        </PressableScale>
        <Text style={styles.title} accessibilityRole="header">管理快捷命令</Text>
        <View style={styles.navButton} />
      </View>
      <View ref={viewport} collapsable={false} style={styles.viewport}>
        <ScrollView ref={scrollRef} scrollEnabled={!drag}
          onScroll={e => { scrollY.current = e.nativeEvent.contentOffset.y; }} scrollEventThrottle={16}
          onContentSizeChange={(_w, height) => { viewportSize.current.content = height; }}
          keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.content}>
          <View style={styles.card} testID="snippet-manager-card">
            <View style={styles.cardHeader}>
              <Text style={styles.bodyText}>拖动左侧手柄排序</Text>
              <PressableScale onPress={() => {
                if (adding) { Keyboard.dismiss(); setName(''); setCommand(''); }
                setAdding(!adding);
              }} disabled={saving || Boolean(drag)} testID="snippet-toggle-add" accessibilityRole="button"
                accessibilityState={{ expanded: adding }}>
                <Text style={styles.link}>{adding ? '取消新增' : '添加命令'}</Text>
              </PressableScale>
            </View>
            <ClippedDisclosure expanded={adding} reducedMotion={reducedMotion}
              testID="snippet-add-form" contentStyle={styles.form}>
              <TextInput maxLength={32} style={styles.input} value={name} onChangeText={setName}
                placeholder="名称，如 查看版本" placeholderTextColor={ui.textMuted}
                accessibilityLabel="快捷命令名称" testID="snippet-name" />
              <TextInput maxLength={512} style={styles.input} value={command} onChangeText={setCommand}
                placeholder="命令，如 node -v" placeholderTextColor={ui.textMuted}
                autoCapitalize="none" autoCorrect={false}
                accessibilityLabel="Shell 命令" testID="snippet-command" />
              <PressableScale style={styles.addButton} onPress={add} disabled={!name.trim() || !command.trim() || saving}
                testID="snippet-add-confirm">
                <Text style={[styles.link, (!name.trim() || !command.trim()) && { opacity: 0.5 }]}>加入列表</Text>
              </PressableScale>
            </ClippedDisclosure>
            <View style={styles.rows} testID="snippet-sorted-list">
              {items.map((row, index) => {
                const picked = drag?.index === index;
                const delta = !drag ? 0 : picked ? drag.translation
                  : index > drag.index && index <= drag.target ? -ROW
                  : index < drag.index && index >= drag.target ? ROW : 0;
                return (
                  <View key={row.id} testID={`snippet-row-${row.id}`}
                    style={[styles.row, delta !== 0 && { transform: [{ translateY: delta }] },
                      picked && styles.picked]}>
                    <Grip label={row.label} id={row.id} index={index} count={items.length} color={ui.textMuted}
                      onStart={start} onMove={move} onFinish={finish} onReorder={reorder} />
                    <View style={styles.rowText}>
                      <Text style={styles.rowTitle} numberOfLines={1}>{row.label}</Text>
                      <Text style={styles.command} numberOfLines={1}>{row.command}</Text>
                    </View>
                    {isBuiltinShellSnippet(row.id) ? <Text style={styles.builtIn}>内置</Text> :
                      <PressableScale style={styles.deleteButton} onPress={() => remove(row)}
                        disabled={saving || Boolean(drag)} accessibilityRole="button"
                        accessibilityLabel={`删除 ${row.label}`} testID={`delete-snippet-${row.id}`}>
                        <Text style={styles.deleteLabel}>删除</Text>
                      </PressableScale>}
                  </View>
                );
              })}
              {!items.length && <Text style={styles.empty}>还没有快捷命令</Text>}
            </View>
          </View>
        </ScrollView>
      </View>
      <View style={styles.footer}>
        <PressableScale style={[styles.saveButton, (!changed || hasDraft) && { opacity: 0.55 }]} onPress={save}
          disabled={!changed || hasDraft || saving || Boolean(drag)} testID="snippet-save">
          {saving ? <ActivityIndicator color={ui.onPrimary} /> :
            <Text style={styles.saveLabel}>保存修改</Text>}
        </PressableScale>
      </View>
    </KeyboardAvoidingView>
  );
}

const makeStyles = (ui: UiColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: ui.bg, paddingHorizontal: SPACING.lg },
  header: {
    minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: ui.borderDivider,
  },
  navButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { ...TYPOGRAPHY.cardTitle, color: ui.text, flexShrink: 1, textAlign: 'center' },
  viewport: { flex: 1 },
  content: { paddingVertical: SPACING.md },
  card: { backgroundColor: ui.surface, borderRadius: RADIUS.lg, overflow: 'hidden', ...cardElevation(ui) },
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', columnGap: SPACING.sm,
    minHeight: 46, paddingHorizontal: SPACING.md },
  bodyText: { ...TYPOGRAPHY.caption, color: ui.textMuted, flexShrink: 1 },
  link: { ...TYPOGRAPHY.bodyMedium, color: ui.accentText, paddingVertical: 9 },
  form: { gap: SPACING.sm, paddingHorizontal: SPACING.md, paddingBottom: SPACING.sm },
  input: { minHeight: 42, fontSize: 15, color: ui.text, backgroundColor: ui.surface,
    borderWidth: 1, borderColor: ui.borderStrong, borderRadius: RADIUS.sm, paddingHorizontal: SPACING.md },
  addButton: { alignSelf: 'flex-end', paddingHorizontal: SPACING.sm },
  rows: { overflow: 'hidden' },
  row: { height: ROW, flexDirection: 'row', alignItems: 'center', backgroundColor: ui.surface,
    borderTopWidth: StyleSheet.hairlineWidth, borderColor: ui.borderDivider, paddingRight: SPACING.sm },
  picked: { zIndex: 2, backgroundColor: ui.surfaceElevated },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { ...TYPOGRAPHY.bodyMedium, color: ui.text },
  command: { ...TYPOGRAPHY.mono, fontSize: 12, color: ui.textMuted },
  builtIn: { ...TYPOGRAPHY.caption, color: ui.textMuted, paddingHorizontal: SPACING.sm },
  deleteButton: { padding: SPACING.sm, minHeight: 44, justifyContent: 'center' },
  deleteLabel: { ...TYPOGRAPHY.caption, color: ui.danger, fontWeight: '600' },
  empty: { ...TYPOGRAPHY.caption, color: ui.textMuted, padding: SPACING.md },
  footer: { paddingVertical: SPACING.sm },
  saveButton: { minHeight: 44, borderRadius: RADIUS.md, backgroundColor: ui.primary, alignItems: 'center', justifyContent: 'center' },
  saveLabel: { ...TYPOGRAPHY.bodyMedium, color: ui.onPrimary },
});
