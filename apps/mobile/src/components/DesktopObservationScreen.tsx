import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, AppState, BackHandler, Platform, Pressable,
  ScrollView, StyleSheet, Text, View, useWindowDimensions,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import type { DesktopObservationFrame, DesktopObservationList } from '@agent-mobile/protocol';
import { useAgentMobileStore } from '../store';
import { useAppTheme } from '../theme';
import { AppIcon } from './AppIcons';

type Notice = 'loading' | 'offline' | 'disabled' | 'unavailable' | 'empty' | 'unsupported';
const notices: Record<Notice, string> = {
  loading: '正在读取电脑上的终端…',
  offline: '电脑未连接，连接后自动恢复。',
  disabled: '电脑尚未开启观察。请在那台 Mac 上运行 am observe enable。',
  unavailable: '无法读取本地 Orca。请确认电脑上的 Orca 已打开，并使用最新版宿主。',
  empty: '当前会话已结束、已关闭，或无法继续验证同一个终端。不会打开其他会话。',
  unsupported: '目前的电脑宿主不支持观察模式，请先更新。',
};

export function DesktopObservationScreen({ initialPane, paneIds, onClose }: {
  initialPane: string;
  paneIds: string[];
  onClose: () => void;
}) {
  const { ui, isDark } = useAppTheme();
  const { width } = useWindowDimensions();
  const callRpc = useAgentMobileStore(s => s.callRpc);
  const hostOnline = useAgentMobileStore(s => s.hostOnline);
  const activeTab = useAgentMobileStore(s => s.activeTab);
  const agentId = activeTab.kind === 'agent' ? activeTab.agentId : '';
  const loadHistory = useAgentMobileStore(s => s.loadHistoryForAgent);
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const [notice, setNotice] = useState<Notice | null>('loading');
  const [panes, setPanes] = useState<DesktopObservationList['panes']>([]);
  const [selected, setSelected] = useState(initialPane);
  const [display, setDisplay] = useState<{ id: string; body: string }>();
  const index = panes.findIndex(x => x.id === selected);
  const pane = panes[index];
  const paneId = pane?.id;

  useEffect(() => {
    const sub = AppState.addEventListener('change', state => setForeground(state === 'active'));
    const back = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => { sub.remove(); back.remove(); };
  }, [onClose]);

  useEffect(() => {
    if (!hostOnline || !foreground) {
      setPanes([]);
      setDisplay(undefined);
      setNotice('offline');
      return;
    }
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let lastRefresh = 0;
    const list = async () => {
      try {
        if (agentId && Date.now() - lastRefresh > 12_000) {
          lastRefresh = Date.now();
          await loadHistory(agentId, true);
          if (stopped) return;
        }
        const result = await callRpc<DesktopObservationList>('observe.list', {});
        if (stopped) return;
        const allowedPanes = paneIds.flatMap(id => result.panes.filter(p => p.id === id));
        setPanes(allowedPanes);
        if (result.status !== 'ready') {
          setDisplay(undefined);
          setNotice(result.status);
        } else {
          setNotice(allowedPanes.some(p => p.id === selected) ? null : 'empty');
        }
      } catch {
        if (stopped) return;
        setPanes([]);
        setDisplay(undefined);
        setNotice('unsupported');
      } finally {
        if (!stopped) timer = setTimeout(list, 1800);
      }
    };
    void list();
    return () => { stopped = true; clearTimeout(timer); };
  }, [agentId, callRpc, foreground, hostOnline, loadHistory, paneIds, selected]);

  useEffect(() => {
    setDisplay(undefined);
    if (!paneId || !foreground || !hostOnline) return;
    let stopped = false;
    let revision: string | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const frame = async () => {
      try {
        const result = await callRpc<DesktopObservationFrame>('observe.frame', {
          id: paneId, knownRevision: revision,
        });
        if (stopped) return;
        if (result.status === 'frame') {
          revision = result.revision;
          setDisplay({ id: paneId, body: result.body });
        } else if (result.status === 'unavailable') {
          revision = undefined;
          setDisplay(undefined);
        }
      } catch {
        if (stopped) return;
        revision = undefined;
        setDisplay(undefined);
      } finally {
        if (!stopped) timer = setTimeout(frame, 650);
      }
    };
    void frame();
    return () => { stopped = true; clearTimeout(timer); };
  }, [callRpc, foreground, hostOnline, paneId]);

  const switchBy = (offset: number) => {
    const next = panes[index + offset];
    if (!next) return;
    setDisplay(undefined);
    setSelected(next.id);
  };
  const swipe = Gesture.Pan().runOnJS(true).enabled(index >= 0 && panes.length > 1)
    .activeOffsetX([-22, 22]).failOffsetY([-20, 20])
    .onEnd(event => {
      if (Math.abs(event.translationX) >= 44) switchBy(event.translationX < 0 ? 1 : -1);
    });
  const nativeScroll = Gesture.Native().simultaneousWithExternalGesture(swipe);
  const visible = foreground && hostOnline && !notice && display?.id === paneId ? display : undefined;
  const fontSize = useMemo(() => {
    const columns = Math.max(60, ...((visible?.body ?? '').split('\n').map(line => Array.from(line).length)));
    return Math.max(9, Math.min(14, (width - 36) / (columns * 0.61)));
  }, [visible?.body, width]);

  return (
    <View style={[styles.root, { backgroundColor: ui.bg }]}>
      <View style={[styles.header, { borderBottomColor: ui.border }]}>
        <Pressable testID="observe-close" accessibilityRole="button" accessibilityLabel="退出观察"
          onPress={onClose} style={styles.button}>
          <AppIcon name="chevronLeft" size={23} color={ui.text} />
        </Pressable>
        <View style={styles.headerTitle}>
          <Text numberOfLines={1} style={[styles.title, { color: ui.text }]}>观察模式</Text>
          <Text numberOfLines={1} style={{ color: ui.textSecondary }}>
            {pane?.title ?? '电脑终端'} · 只读
          </Text>
        </View>
        <Text style={{ color: ui.textSecondary }} testID="observe-page-count">
          {index >= 0 ? `${index + 1} / ${panes.length}` : ''}
        </Text>
      </View>
      <GestureDetector gesture={swipe}>
        <View collapsable={false} style={[styles.canvas, { backgroundColor: isDark ? '#0b1019' : '#f5f7fa' }]} testID="observe-canvas">
          {visible ? (
            <GestureDetector gesture={nativeScroll}>
              <ScrollView contentContainerStyle={styles.pad}>
                <Text testID="observe-frame" style={[styles.frame, {
                  color: isDark ? '#d7e0ee' : '#172239', fontSize, lineHeight: Math.ceil(fontSize * 1.4),
                }]}>{visible.body || '当前终端还没有输出。'}</Text>
              </ScrollView>
            </GestureDetector>
          ) : (
            <View style={styles.center}>
              {(!notice || notice === 'loading') && <ActivityIndicator color={ui.primary} />}
              <Text style={[styles.notice, { color: ui.textSecondary }]}>
                {notice ? notices[notice] : '等待当前终端画面…'}
              </Text>
            </View>
          )}
        </View>
      </GestureDetector>
      {index >= 0 && panes.length > 1 && (
        <View style={[styles.footer, { borderTopColor: ui.border }]}>
          <Pressable testID="observe-prev" accessibilityRole="button" accessibilityLabel="上一个终端"
            disabled={index === 0} onPress={() => switchBy(-1)} style={styles.button}>
            <AppIcon name="chevronLeft" color={index === 0 ? ui.textMuted : ui.text} size={22} />
          </Pressable>
          <Text style={{ color: ui.textSecondary }}>左右滑动切换终端</Text>
          <Pressable testID="observe-next" accessibilityRole="button" accessibilityLabel="下一个终端"
            disabled={index === panes.length - 1} onPress={() => switchBy(1)} style={styles.button}>
            <AppIcon name="chevronRight" color={index === panes.length - 1 ? ui.textMuted : ui.text} size={22} />
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingRight: 16, borderBottomWidth: StyleSheet.hairlineWidth, minHeight: 58 },
  headerTitle: { flex: 1, gap: 2, marginRight: 12 },
  title: { fontSize: 17, fontWeight: '700' },
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  canvas: { flex: 1 },
  pad: { paddingVertical: 14, paddingHorizontal: 16 },
  frame: { fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }), fontVariant: ['tabular-nums'] },
  notice: { textAlign: 'center', fontSize: 14 },
  center: { flex: 1, justifyContent: 'center', gap: 10, padding: 28 },
  footer: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 10 },
});
