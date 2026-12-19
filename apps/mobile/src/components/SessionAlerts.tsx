import React, { useEffect, useRef, useState } from 'react';
import { Alert, AppState, Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import * as Notifications from 'expo-notifications';
import { useStableSafeAreaInsets } from '../layoutHooks';
import type { SessionAlert } from '../sessionAlerts';
import { useAgentMobileStore } from '../store';
import { RADIUS, SPACING, TYPOGRAPHY, cardElevation, useAppTheme } from '../theme';

export function sessionAlertTitle(item: SessionAlert) {
  return item.kind === 'completed' ? 'Agent 已完成一轮' : 'Agent 异常或中断';
}

const ANDROID_SESSION_CHANNEL = 'agent-session-alerts';
async function prepareAndroidChannel() {
  if (Platform.OS !== 'android') return true;
  const channel = await Notifications.setNotificationChannelAsync(ANDROID_SESSION_CHANNEL, {
    name: 'Agent 会话通知',
    importance: Notifications.AndroidImportance.DEFAULT,
    sound: null,
  });
  return channel?.importance !== Notifications.AndroidImportance.NONE;
}

const notificationAllowed = (permissions: Notifications.NotificationPermissionsStatus) =>
  permissions.granted || permissions.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

export function SessionAlertSurface() {
  const { ui } = useAppTheme();
  const insets = useStableSafeAreaInsets();
  const host = useAgentMobileStore(s => s.activeHostId);
  const online = useAgentMobileStore(s => s.hostOnline);
  const enabled = useAgentMobileStore(s => s.sessionAlertsEnabled);
  const native = useAgentMobileStore(s => s.nativeSessionAlerts);
  const alerts = useAgentMobileStore(s => s.sessionAlerts);
  const activeTab = useAgentMobileStore(s => s.activeTab);
  const load = useAgentMobileStore(s => s.loadHistoryForAgent);
  const reset = useAgentMobileStore(s => s.resetSessionAlertBaseline);
  const [visible, setVisible] = useState<SessionAlert>();
  const seen = useRef(new Set<string>(alerts.map(item => item.id)));

  useEffect(() => {
    if (!host || !online) return;
    const poll = () => {
      if (AppState.currentState === 'active' && (enabled || (activeTab.kind === 'agent' && activeTab.agentId === 'claude'))) {
        void load('claude', true);
      }
    };
    const subscription = AppState.addEventListener('change', state => {
      reset();
      if (state === 'active') poll();
    });
    poll();
    const timer = setInterval(poll, 5_000);
    return () => { clearInterval(timer); subscription.remove(); };
  }, [host, online, enabled, activeTab.kind, activeTab.kind === 'agent' ? activeTab.agentId : '', load, reset]);

  useEffect(() => {
    const pending = alerts.filter(item => !seen.current.has(item.id)).reverse();
    for (const item of pending) {
      seen.current.add(item.id);
      if (seen.current.size > 240) seen.current.delete(seen.current.values().next().value!);
    }
    if (!enabled || !pending.length) return;
    setVisible(pending.at(-1));
    if (native) {
      void prepareAndroidChannel().then(async allowed => {
        if (!allowed) return;
        const permissions = await Notifications.getPermissionsAsync();
        if (!notificationAllowed(permissions) || AppState.currentState !== 'active' ||
            !useAgentMobileStore.getState().nativeSessionAlerts || !useAgentMobileStore.getState().sessionAlertsEnabled) return;
        for (const item of pending) {
          void Notifications.scheduleNotificationAsync({
            content: { title: sessionAlertTitle(item), body: '打开 Agent Mobile 查看会话状态。' },
            trigger: Platform.OS === 'android' ? { channelId: ANDROID_SESSION_CHANNEL } : null,
          }).catch(() => {});
        }
      }).catch(() => {});
    }
  }, [alerts, enabled, native]);
  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => setVisible(undefined), 5000);
    return () => clearTimeout(timer);
  }, [visible]);
  useEffect(() => setVisible(undefined), [host]);
  if (!enabled || !visible) return null;
  return (
    <View pointerEvents="box-none" style={[styles.overlay, { top: insets.top + 8 }]}>
      <View testID="agent-session-alert" accessibilityLiveRegion="polite"
        style={[styles.banner, cardElevation(ui), { backgroundColor: ui.surface }]}>
        <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.text, flex: 1 }]}>{sessionAlertTitle(visible)}</Text>
        <Pressable onPress={() => setVisible(undefined)} accessibilityRole="button" accessibilityLabel="关闭通知"
          style={styles.dismiss}><Text style={{ color: ui.accentText }}>关闭</Text></Pressable>
      </View>
    </View>
  );
}

export function SessionAlertSettings() {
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

  return <View style={[styles.settings, cardElevation(ui), { backgroundColor: ui.surface }]}>
    <View style={styles.row}>
      <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.text, flex: 1 }]}>应用内会话通知</Text>
      <Switch value={enabled} onValueChange={next => void update({ sessionAlertsEnabled: next })}
        accessibilityLabel="应用内会话通知" testID="agent-inapp-notifications" />
    </View>
    <View style={styles.row}>
      <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.text, flex: 1 }]}>系统通知</Text>
      <Switch value={enabled && native} disabled={!enabled || asking} onValueChange={next => void toggleNative(next)}
        accessibilityLabel="系统会话通知" testID="agent-system-notifications" />
    </View>
    {alerts.length > 0 && <View testID="agent-notification-history" style={{ gap: 6, marginTop: 8 }}>
      {alerts.slice(0, 5).map(alert => <Text key={alert.id} style={[TYPOGRAPHY.caption, { color: ui.text }]}>
        {alert.source === 'desktop' ? '电脑端' : '手机端'} · {sessionAlertTitle(alert)}
      </Text>)}
      <Pressable accessibilityRole="button" onPress={clear}><Text style={{ color: ui.accentText, paddingVertical: 9 }}>清空通知</Text></Pressable>
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  overlay: { position: 'absolute', left: SPACING.lg, right: SPACING.lg, zIndex: 30 },
  banner: { flexDirection: 'row', alignItems: 'center', paddingLeft: SPACING.md, borderRadius: RADIUS.md },
  dismiss: { minHeight: 44, paddingHorizontal: SPACING.md, justifyContent: 'center' },
  settings: { padding: SPACING.md, borderRadius: RADIUS.md, marginBottom: SPACING.md },
  row: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: SPACING.sm },
});
