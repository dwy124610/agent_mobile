import React, { useEffect, useRef, useState } from 'react';
import { Alert, AppState, Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import * as Notifications from 'expo-notifications';
import { useStableSafeAreaInsets } from '../layoutHooks';
import { haptic } from '../motion';
import type { SessionAlert } from '../sessionAlerts';
import { getStatusVisualMeta } from '../sessionStatus';
import { useAgentMobileStore } from '../store';
import { RADIUS, SPACING, TYPOGRAPHY, cardElevation, modalElevation, useAppTheme } from '../theme';
import { AppIcon } from './AppIcons';

const AGENT_SHORT_LABELS: Record<string, string> = {
  claude: 'Claude',
  codex: 'Codex',
  agy: 'AGY',
  opencode: 'OpenCode',
  grok: 'Grok',
};

const POLLABLE_ALERT_AGENTS = ['claude', 'codex', 'agy'] as const;

export function sessionAlertTitle(item: SessionAlert): string {
  if (item.kind === 'waiting') return 'Agent 等待你的审核';
  if (item.kind === 'interrupted') return 'Agent 运行异常或中断';
  return 'Agent 已完成一轮';
}

export function sessionAlertBody(item: SessionAlert): string {
  const origin = item.source === 'desktop' ? '电脑端' : '手机端';
  const agentName = item.agentId ? (AGENT_SHORT_LABELS[item.agentId] ?? item.agentId) : undefined;
  const parts = [origin, agentName, item.title?.trim()].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : '打开 Agent Mobile 定位并查看对应会话。';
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

const ANDROID_SESSION_CHANNEL = 'agent-session-alerts-v2';
async function prepareAndroidChannel() {
  if (Platform.OS !== 'android') return true;
  const channel = await Notifications.setNotificationChannelAsync(ANDROID_SESSION_CHANNEL, {
    name: 'Agent 会话通知',
    importance: Notifications.AndroidImportance.HIGH,
    sound: 'default',
    enableVibrate: true,
  });
  return channel?.importance !== Notifications.AndroidImportance.NONE;
}

const notificationAllowed = (permissions: Notifications.NotificationPermissionsStatus) =>
  permissions.granted || permissions.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export function SessionAlertSurface({ onLocateAlert }: { onLocateAlert?: (alert: SessionAlert) => void }) {
  const { ui } = useAppTheme();
  const insets = useStableSafeAreaInsets();
  const host = useAgentMobileStore(s => s.activeHostId);
  const online = useAgentMobileStore(s => s.hostOnline);
  const enabled = useAgentMobileStore(s => s.sessionAlertsEnabled);
  const native = useAgentMobileStore(s => s.nativeSessionAlerts);
  const nativeConfigured = useAgentMobileStore(s => s.nativeSessionAlertsConfigured);
  const alerts = useAgentMobileStore(s => s.sessionAlerts);
  const snapshotAgents = useAgentMobileStore(s => s.snapshot?.agents);
  const load = useAgentMobileStore(s => s.loadHistoryForAgent);
  const updatePrefs = useAgentMobileStore(s => s.updateUiPrefs);
  const [visible, setVisible] = useState<SessionAlert>();
  const seen = useRef(new Set<string>(alerts.map(item => item.id)));
  const locateRef = useRef(onLocateAlert);
  locateRef.current = onLocateAlert;

  // If the user already granted OS notification permission and never explicitly disabled system alerts, enable automatically.
  useEffect(() => {
    if (!enabled || native || nativeConfigured) return;
    let cancelled = false;
    void Notifications.getPermissionsAsync()
      .then((permissions) => {
        if (!cancelled && notificationAllowed(permissions)) {
          void updatePrefs({ nativeSessionAlerts: true });
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [enabled, native, nativeConfigured, updatePrefs]);

  // Tap on an OS notification jumps directly to the corresponding session.
  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as { alert?: SessionAlert } | undefined;
      if (data?.alert) locateRef.current?.(data.alert);
    });
    return () => sub.remove();
  }, []);

  const enabledAlertAgentsKey = POLLABLE_ALERT_AGENTS
    .filter((id) => !snapshotAgents || snapshotAgents.some((a) => a.id === id && a.enabledInTabBar))
    .join(',');

  useEffect(() => {
    if (!host || !online) return;
    const targets = enabledAlertAgentsKey ? enabledAlertAgentsKey.split(',') : [];
    if (!targets.length) return;
    const poll = () => {
      if (AppState.currentState !== 'active') return;
      for (const agentId of targets) {
        void load(agentId, true);
      }
    };
    const subscription = AppState.addEventListener('change', state => {
      // Never wipe SessionAlertGate baseline on brief background/Control-Center switches;
      // immediately re-poll when returning so turns that finished while away still alert.
      if (state === 'active') poll();
    });
    poll();
    const timer = setInterval(poll, 5_000);
    return () => { clearInterval(timer); subscription.remove(); };
  }, [host, online, enabledAlertAgentsKey, load]);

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
        if (!notificationAllowed(permissions) ||
            !useAgentMobileStore.getState().nativeSessionAlerts || !useAgentMobileStore.getState().sessionAlertsEnabled) return;
        for (const item of pending) {
          void Notifications.scheduleNotificationAsync({
            content: {
              title: sessionAlertTitle(item),
              body: sessionAlertBody(item),
              sound: 'default',
              data: { alert: item },
            },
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
  const subLabel = sessionAlertBody(visible);
  const canLocate = Boolean(onLocateAlert && (visible.sessionId || visible.observationId || visible.agentId));

  return (
    <View pointerEvents="box-none" style={[styles.overlay, { top: insets.top + 8 }]}>
      <View
        testID="agent-session-alert"
        accessibilityLiveRegion="polite"
        style={[
          styles.banner,
          modalElevation(ui),
          { backgroundColor: ui.surface, borderLeftWidth: 3.5, borderLeftColor: meta.color },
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
          ios: { allowAlert: true, allowBadge: true, allowSound: true },
        });
      }
      if (channelAllowed && notificationAllowed(permissions)) await update({ nativeSessionAlerts: true });
      else Alert.alert('未允许系统通知', '可在系统「设置 → 通知 → Agent Mobile」里允许。应用内通知仍可使用。');
    } catch { Alert.alert('系统通知不可用', '应用内通知仍可使用。'); }
    finally { setAsking(false); }
  }

  async function sendTestNotification() {
    try {
      const channelAllowed = await prepareAndroidChannel();
      let permissions = await Notifications.getPermissionsAsync();
      if (!notificationAllowed(permissions) && permissions.canAskAgain) {
        permissions = await Notifications.requestPermissionsAsync({
          ios: { allowAlert: true, allowBadge: true, allowSound: true },
        });
      }
      if (!channelAllowed || !notificationAllowed(permissions)) {
        Alert.alert('未允许系统通知', '请在系统「设置 → 通知 → Agent Mobile」中开启通知权限。');
        return;
      }
      if (!native) await update({ nativeSessionAlerts: true });
      await Notifications.scheduleNotificationAsync({
        content: {
          title: 'Agent Mobile 通知正常',
          body: '覆盖 Claude、Codex 与 Antigravity 的完成、待审核和异常提醒。',
          sound: 'default',
        },
        trigger: Platform.OS === 'android' ? { channelId: ANDROID_SESSION_CHANNEL } : null,
      });
    } catch {
      Alert.alert('发送测试通知失败', '请检查系统通知设置。');
    }
  }

  return (
    <View style={[styles.settings, cardElevation(ui), { backgroundColor: ui.surface }]}>
      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.text }]}>应用内会话通知</Text>
          <Text style={[TYPOGRAPHY.caption, { color: ui.textMuted }]}>覆盖 Claude、Codex、Antigravity 的已完成、待审核与异常</Text>
        </View>
        <Switch value={enabled} trackColor={{ true: ui.primary }} onValueChange={next => void update({ sessionAlertsEnabled: next })}
          accessibilityLabel="应用内会话通知" testID="agent-inapp-notifications" />
      </View>
      <View style={[styles.row, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.borderDivider }]}>
        <View style={{ flex: 1 }}>
          <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.text }]}>系统通知</Text>
          <Text style={[TYPOGRAPHY.caption, { color: ui.textMuted }]}>横幅与提示音提醒，点击可直接定位会话</Text>
        </View>
        <Switch value={enabled && native} disabled={!enabled || asking} trackColor={{ true: ui.primary }} onValueChange={next => void toggleNative(next)}
          accessibilityLabel="系统会话通知" testID="agent-system-notifications" />
      </View>
      {enabled && (
        <Pressable accessibilityRole="button" testID="agent-test-notification" onPress={() => void sendTestNotification()}>
          <Text style={{ color: ui.accentText, paddingVertical: 6, fontSize: 13, fontWeight: '600' }}>发送一条测试通知</Text>
        </Pressable>
      )}
      {alerts.length > 0 && (
        <View testID="agent-notification-history" style={{ gap: 6, marginTop: 10 }}>
          {alerts.slice(0, 6).map(alert => {
            const meta = getStatusVisualMeta(alert.kind, ui, { origin: alert.source });
            const clock = formatAlertClock(alert.createdAt);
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
                    {[sessionAlertBody(alert), clock].filter(Boolean).join(' · ')}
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
