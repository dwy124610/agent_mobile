import React, { useEffect, useRef, useState } from 'react';
import { Alert, AppState, Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import * as Notifications from 'expo-notifications';
import { useStableSafeAreaInsets } from '../layoutHooks';
import { haptic } from '../motion';
import type { SessionAlert } from '../sessionAlerts';
import { getStatusVisualMeta } from '../sessionStatus';
import { useAgentMobileStore } from '../store';
import { RADIUS, SPACING, TYPOGRAPHY, cardElevation, useAppTheme } from '../theme';
import { AppIcon } from './AppIcons';

const AGENT_SHORT_LABELS: Record<string, string> = {
  claude: 'Claude',
  codex: 'Codex',
  agy: 'AGY',
  opencode: 'OpenCode',
  grok: 'Grok',
};

export function sessionAlertTitle(item: SessionAlert): string {
  if (item.kind === 'waiting') return 'Agent 等待你的审核';
  if (item.kind === 'interrupted') return 'Agent 运行异常或中断';
  return 'Agent 已完成一轮';
}

function sessionAlertActionLabel(item: SessionAlert): string {
  if (item.kind === 'waiting') return '去处理';
  if (item.kind === 'interrupted') return '去定位';
  return '去查看';
}

function formatAlertClock(ts?: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

const ANDROID_SESSION_CHANNEL = 'agent-session-alerts';
async function prepareAndroidChannel() {
  if (Platform.OS !== 'android') return true;
  const channel = await Notifications.setNotificationChannelAsync(ANDROID_SESSION_CHANNEL, {
    name: 'Agent 会话通知',
    importance: Notifications.AndroidImportance.HIGH,
    sound: null,
  });
  return channel?.importance !== Notifications.AndroidImportance.NONE;
}

const notificationAllowed = (permissions: Notifications.NotificationPermissionsStatus) =>
  permissions.granted || permissions.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

export function SessionAlertSurface({ onLocateAlert }: { onLocateAlert?: (alert: SessionAlert) => void }) {
  const { ui } = useAppTheme();
  const insets = useStableSafeAreaInsets();
  const host = useAgentMobileStore(s => s.activeHostId);
  const online = useAgentMobileStore(s => s.hostOnline);
  const enabled = useAgentMobileStore(s => s.sessionAlertsEnabled);
  const native = useAgentMobileStore(s => s.nativeSessionAlerts);
  const alerts = useAgentMobileStore(s => s.sessionAlerts);
  const activeTab = useAgentMobileStore(s => s.activeTab);
  const snapshotAgents = useAgentMobileStore(s => s.snapshot?.agents);
  const load = useAgentMobileStore(s => s.loadHistoryForAgent);
  const reset = useAgentMobileStore(s => s.resetSessionAlertBaseline);
  const [visible, setVisible] = useState<SessionAlert>();
  const seen = useRef(new Set<string>(alerts.map(item => item.id)));

  const agyEnabled = Boolean(snapshotAgents?.some(a => a.id === 'agy' && a.enabledInTabBar));

  useEffect(() => {
    if (!host || !online) return;
    const poll = () => {
      if (AppState.currentState !== 'active') return;
      if (enabled || (activeTab.kind === 'agent' && activeTab.agentId === 'claude')) {
        void load('claude', true);
      }
      if (enabled && agyEnabled) {
        void load('agy', true);
      }
    };
    const subscription = AppState.addEventListener('change', state => {
      reset();
      if (state === 'active') poll();
    });
    poll();
    const timer = setInterval(poll, 5_000);
    return () => { clearInterval(timer); subscription.remove(); };
  }, [host, online, enabled, agyEnabled, activeTab.kind, activeTab.kind === 'agent' ? activeTab.agentId : '', load, reset]);

  useEffect(() => {
    const pending = alerts.filter(item => !seen.current.has(item.id)).reverse();
    for (const item of pending) {
      seen.current.add(item.id);
      if (seen.current.size > 240) seen.current.delete(seen.current.values().next().value!);
    }
    if (!enabled || !pending.length) return;
    const latest = pending.at(-1)!;
    setVisible(latest);
    if (latest.kind === 'completed') haptic.success();
    else haptic.warning();
    if (native) {
      void prepareAndroidChannel().then(async allowed => {
        if (!allowed) return;
        const permissions = await Notifications.getPermissionsAsync();
        if (!notificationAllowed(permissions) || AppState.currentState !== 'active' ||
            !useAgentMobileStore.getState().nativeSessionAlerts || !useAgentMobileStore.getState().sessionAlertsEnabled) return;
        for (const item of pending) {
          void Notifications.scheduleNotificationAsync({
            content: { title: sessionAlertTitle(item), body: '打开 Agent Mobile 定位并查看对应会话。' },
            trigger: Platform.OS === 'android' ? { channelId: ANDROID_SESSION_CHANNEL } : null,
          }).catch(() => {});
        }
      }).catch(() => {});
    }
  }, [alerts, enabled, native]);

  useEffect(() => {
    if (!visible) return;
    const ttl = visible.kind === 'completed' ? 5500 : 7500;
    const timer = setTimeout(() => setVisible(undefined), ttl);
    return () => clearTimeout(timer);
  }, [visible]);

  useEffect(() => setVisible(undefined), [host]);
  if (!enabled || !visible) return null;

  const meta = getStatusVisualMeta(visible.kind, ui, { origin: visible.source });
  const agentName = visible.agentId ? (AGENT_SHORT_LABELS[visible.agentId] ?? visible.agentId) : undefined;
  const subLabel = [visible.source === 'desktop' ? '电脑端' : '手机端', agentName].filter(Boolean).join(' · ');
  const canLocate = Boolean(onLocateAlert && (visible.sessionId || visible.observationId || visible.agentId));

  return (
    <View pointerEvents="box-none" style={[styles.overlay, { top: insets.top + 8 }]}>
      <View
        testID="agent-session-alert"
        accessibilityLiveRegion="polite"
        style={[
          styles.banner,
          cardElevation(ui),
          { backgroundColor: ui.surface, borderLeftWidth: 4, borderLeftColor: meta.color },
        ]}
      >
        <View style={[styles.iconBadge, { backgroundColor: meta.softBg }]}>
          {meta.icon && <AppIcon name={meta.icon} size={18} color={meta.color} />}
        </View>
        <Pressable
          style={styles.bannerCopy}
          onPress={() => {
            if (!canLocate) return;
            const target = visible;
            setVisible(undefined);
            onLocateAlert?.(target);
          }}
        >
          <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.text }]} numberOfLines={1}>
            {sessionAlertTitle(visible)}
          </Text>
          <Text style={[TYPOGRAPHY.caption, { color: ui.textSecondary }]} numberOfLines={1}>
            {subLabel}
          </Text>
        </Pressable>
        {canLocate && (
          <Pressable
            testID="agent-session-alert-locate"
            accessibilityRole="button"
            accessibilityLabel={sessionAlertActionLabel(visible)}
            onPress={() => {
              const target = visible;
              setVisible(undefined);
              onLocateAlert?.(target);
            }}
            style={[styles.locateBtn, { backgroundColor: meta.softBg }]}
          >
            <Text style={[TYPOGRAPHY.caption, { color: meta.color, fontWeight: '700' }]}>
              {sessionAlertActionLabel(visible)}
            </Text>
          </Pressable>
        )}
        <Pressable
          onPress={() => setVisible(undefined)}
          accessibilityRole="button"
          accessibilityLabel="关闭通知"
          style={styles.dismiss}
        >
          <AppIcon name="close" size={16} color={ui.textMuted} />
        </Pressable>
      </View>
    </View>
  );
}

export function SessionAlertSettings({ onLocateAlert }: { onLocateAlert?: (alert: SessionAlert) => void }) {
  const { ui } = useAppTheme();
  const enabled = useAgentMobileStore(s => s.sessionAlertsEnabled);
  const native = useAgentMobileStore(s => s.nativeSessionAlerts);
  const alerts = useAgentMobileStore(s => s.sessionAlerts);
  const update = useAgentMobileStore(s => s.updateUiPrefs);
  const clear = useAgentMobileStore(s => s.clearSessionAlerts);
  const [asking, setAsking] = useState(false);

  async function toggleNative(next: boolean) {
    if (!next) { await update({ nativeSessionAlerts: false }); return; }
    setAsking(true);
    try {
      const channelAllowed = await prepareAndroidChannel();
      let permissions = await Notifications.getPermissionsAsync();
      if (!notificationAllowed(permissions) && permissions.canAskAgain) {
        permissions = await Notifications.requestPermissionsAsync({
          ios: { allowAlert: true, allowBadge: false, allowSound: false },
        });
      }
      if (channelAllowed && notificationAllowed(permissions)) await update({ nativeSessionAlerts: true });
      else Alert.alert('未允许系统通知', '可在系统「设置 → 通知 → Agent Mobile」里允许。应用内通知仍可使用。');
    } catch { Alert.alert('系统通知不可用', '应用内通知仍可使用。'); }
    finally { setAsking(false); }
  }

  return (
    <View style={[styles.settings, cardElevation(ui), { backgroundColor: ui.surface }]}>
      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.text }]}>应用内会话通知</Text>
          <Text style={[TYPOGRAPHY.caption, { color: ui.textMuted }]}>覆盖已完成、待用户审核与异常中断</Text>
        </View>
        <Switch value={enabled} onValueChange={next => void update({ sessionAlertsEnabled: next })}
          accessibilityLabel="应用内会话通知" testID="agent-inapp-notifications" />
      </View>
      <View style={styles.row}>
        <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.text, flex: 1 }]}>系统通知</Text>
        <Switch value={enabled && native} disabled={!enabled || asking} onValueChange={next => void toggleNative(next)}
          accessibilityLabel="系统会话通知" testID="agent-system-notifications" />
      </View>
      {alerts.length > 0 && (
        <View testID="agent-notification-history" style={{ gap: 6, marginTop: 10 }}>
          {alerts.slice(0, 6).map(alert => {
            const meta = getStatusVisualMeta(alert.kind, ui, { origin: alert.source });
            const clock = formatAlertClock(alert.createdAt);
            const agentLabel = alert.agentId ? (AGENT_SHORT_LABELS[alert.agentId] ?? alert.agentId) : '';
            const canLocate = Boolean(onLocateAlert && (alert.sessionId || alert.observationId || alert.agentId));
            return (
              <Pressable
                key={alert.id}
                disabled={!canLocate}
                onPress={() => onLocateAlert?.(alert)}
                style={[styles.historyItem, { backgroundColor: ui.surfaceElevated, borderLeftColor: meta.color }]}
              >
                {meta.icon && <AppIcon name={meta.icon} size={15} color={meta.color} />}
                <View style={{ flex: 1 }}>
                  <Text style={[TYPOGRAPHY.caption, { color: ui.text, fontWeight: '600' }]} numberOfLines={1}>
                    {sessionAlertTitle(alert)}
                  </Text>
                  <Text style={[TYPOGRAPHY.caption, { color: ui.textMuted }]} numberOfLines={1}>
                    {[alert.source === 'desktop' ? '电脑端' : '手机端', agentLabel, clock].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                {canLocate && <Text style={[TYPOGRAPHY.caption, { color: meta.color, fontWeight: '600' }]}>定位</Text>}
              </Pressable>
            );
          })}
          <Pressable accessibilityRole="button" onPress={clear}>
            <Text style={{ color: ui.accentText, paddingVertical: 8 }}>清空通知</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { position: 'absolute', left: SPACING.md, right: SPACING.md, zIndex: 30 },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: SPACING.sm,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.md,
    gap: SPACING.sm,
  },
  iconBadge: {
    width: 34,
    height: 34,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bannerCopy: { flex: 1, minWidth: 0 },
  locateBtn: {
    minHeight: 32,
    paddingHorizontal: 10,
    borderRadius: RADIUS.pill,
    justifyContent: 'center',
    alignItems: 'center',
  },
  dismiss: { minHeight: 38, minWidth: 36, alignItems: 'center', justifyContent: 'center' },
  settings: { padding: SPACING.md, borderRadius: RADIUS.md, marginBottom: SPACING.md },
  row: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: SPACING.sm },
  historyItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
    borderLeftWidth: 3,
  },
});
