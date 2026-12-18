import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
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
import Animated from 'react-native-reanimated';
import type { UsagePeriod } from '@agent-mobile/protocol';
import { enterUp, haptic } from '../motion';
import { useAgentMobileStore } from '../store';
import {
  MONO_FONT,
  RADIUS,
  TYPOGRAPHY,
  cardElevation,
  useAppTheme,
  type UiColors,
} from '../theme';
import { AnimatedBar, PressableScale } from './motion';

function formatCountdown(iso?: string): string {
  if (!iso) return '';
  const diffMs = new Date(iso).getTime() - Date.now();
  if (diffMs <= 0) return '即将重置';
  const hrs = Math.floor(diffMs / 3_600_000);
  const mins = Math.floor((diffMs % 3_600_000) / 60_000);
  return hrs > 24 ? `${Math.floor(hrs / 24)}天${hrs % 24}h后重置` : `${hrs}h ${mins}m后重置`;
}

function formatCompactTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function QuotaAccountsScreen() {
  const { ui } = useAppTheme();
  const styles = useMemo(() => createStyles(ui), [ui]);
  const snapshot = useAgentMobileStore((s) => s.snapshot);
  const analytics = useAgentMobileStore((s) => s.usageAnalytics);
  const analyticsLoading = useAgentMobileStore((s) => s.usageAnalyticsLoading);
  const loadUsageAnalytics = useAgentMobileStore((s) => s.loadUsageAnalytics);
  const callRpc = useAgentMobileStore((s) => s.callRpc);

  const [subTab, setSubTab] = useState<'accounts' | 'analytics'>('accounts');
  const [period, setPeriod] = useState<UsagePeriod>('7d');
  const [selectedDate, setSelectedDate] = useState<string | undefined>(undefined);

  const [addingAgentId, setAddingAgentId] = useState<string>('claude');
  const [newLabel, setNewLabel] = useState('');
  const [newApiKey, setNewApiKey] = useState('');
  const [newBaseUrl, setNewBaseUrl] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);

  useEffect(() => {
    if (subTab === 'analytics') {
      void loadUsageAnalytics(period, selectedDate);
    }
  }, [subTab, period, selectedDate, loadUsageAnalytics]);

  const [, setClock] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setClock((prev) => prev + 1), 30000);
    return () => clearInterval(timer);
  }, []);

  const accounts = snapshot?.accounts ?? [];
  const agents = (snapshot?.agents ?? []).filter((a) => a.enabledInTabBar || a.installedOnHost);

  const handleImportMacLogin = async (agentId: string) => {
    try {
      await callRpc('account.importCurrent', {
        agentId,
        label: `${agentId.toUpperCase()} 账号 #${accounts.filter((a) => a.agentId === agentId).length + 1}`,
      });
      Alert.alert('账号已导入');
    } catch (err) {
      Alert.alert('导入失败', err instanceof Error ? err.message : '');
    }
  };

  const handleAddApiKeySlot = async () => {
    if (!newLabel.trim() || !newApiKey.trim()) return;
    try {
      await callRpc('account.addApiKeySlot', {
        agentId: addingAgentId,
        label: newLabel.trim(),
        apiKey: newApiKey.trim(),
        baseUrl: newBaseUrl.trim() || undefined,
      });
      setNewLabel('');
      setNewApiKey('');
      setNewBaseUrl('');
      setShowAddForm(false);
    } catch (err) {
      Alert.alert('添加失败', err instanceof Error ? err.message : '');
    }
  };

  const accountAction = async (method: string, params: Record<string, unknown>) => {
    try {
      await callRpc(method, params);
    } catch (error) {
      Alert.alert('操作失败', error instanceof Error ? error.message : '请重试');
    }
  };

  const maxDailyTokens = Math.max(1, ...(analytics?.dailyBars.map((b) => b.totalTokens) ?? [1]));
  const maxProjectTokens = Math.max(1, ...(analytics?.byProject.map((p) => p.tokens) ?? [1]));
  const maxModelTokens = Math.max(1, ...(analytics?.byModel.map((m) => m.tokens) ?? [1]));

  return (
    <ScrollView
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustContentInsets={false}
      style={styles.root}
      contentContainerStyle={styles.scrollContent}
    >
      <Pressable accessible={false} onPress={Keyboard.dismiss}>
        <Text style={styles.title}>额度</Text>
        <View style={styles.segBar}>
          <PressableScale
            scaleTo={0.98}
            style={[styles.segBtn, subTab === 'accounts' && styles.segBtnActive]}
            onPress={() => {
              if (subTab !== 'accounts') haptic.selection();
              setSubTab('accounts');
            }}
          >
            <Text style={[styles.segText, subTab === 'accounts' && styles.segTextActive]}>
              账号
            </Text>
          </PressableScale>
          <PressableScale
            scaleTo={0.98}
            style={[styles.segBtn, subTab === 'analytics' && styles.segBtnActive]}
            onPress={() => {
              if (subTab !== 'analytics') haptic.selection();
              setSubTab('analytics');
            }}
          >
            <Text style={[styles.segText, subTab === 'analytics' && styles.segTextActive]}>
              用量趋势
            </Text>
          </PressableScale>
        </View>

        {subTab === 'accounts' ? (
          <View>
            <View style={styles.rowBetween}>
              <Text style={styles.sectionTitle}>{accounts.length} 个账号</Text>
              <View style={styles.rowCenter}>
                <PressableScale
                  style={styles.miniBtn}
                  onPress={() => accountAction('quota.refresh', {})}
                >
                  <Text style={styles.miniBtnText}>刷新</Text>
                </PressableScale>
                <PressableScale
                  style={[styles.miniBtn, { backgroundColor: ui.primary }]}
                  onPress={() => setShowAddForm(!showAddForm)}
                >
                  <Text style={[styles.miniBtnText, { color: ui.onPrimary }]}>
                    {showAddForm ? '取消' : '添加账号'}
                  </Text>
                </PressableScale>
              </View>
            </View>

            {showAddForm && (
              <Animated.View entering={enterUp(0)} style={styles.card}>
                <Text style={styles.cardTitle}>添加 API 账号</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 6 }}>
                  <View style={styles.rowCenter}>
                    {agents.map((ag) => (
                      <PressableScale
                        key={ag.id}
                        style={[
                          styles.miniBtn,
                          addingAgentId === ag.id && { borderColor: ui.primary, borderWidth: 1 },
                        ]}
                        onPress={() => setAddingAgentId(ag.id)}
                      >
                        <Text style={styles.miniBtnText}>{ag.shortLabel}</Text>
                      </PressableScale>
                    ))}
                  </View>
                </ScrollView>
                <TextInput
                  style={styles.input}
                  value={newLabel}
                  onChangeText={setNewLabel}
                  placeholder="账号名称"
                  placeholderTextColor={ui.textMuted}
                />
                <TextInput
                  style={styles.input}
                  value={newApiKey}
                  onChangeText={setNewApiKey}
                  placeholder="API Key"
                  placeholderTextColor={ui.textMuted}
                  secureTextEntry
                  autoCapitalize="none"
                />
                <TextInput
                  style={styles.input}
                  value={newBaseUrl}
                  onChangeText={setNewBaseUrl}
                  placeholder="Base URL（可选）"
                  placeholderTextColor={ui.textMuted}
                  autoCapitalize="none"
                />
                <PressableScale style={styles.primaryFullBtn} scaleTo={0.98} onPress={handleAddApiKeySlot}>
                  <Text style={{ color: ui.onPrimary, fontWeight: '700' }}>保存</Text>
                </PressableScale>
              </Animated.View>
            )}

            {agents.map((ag, agIdx) => {
              const agAccounts = accounts.filter((a) => a.agentId === ag.id);
              const policy = snapshot?.poolPolicies.find((p) => p.agentId === ag.id);
              const autoFallback = policy?.autoFallbackOnLimit ?? false;

              return (
                <Animated.View key={ag.id} entering={enterUp(agIdx)} style={styles.card}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.cardTitle}>{ag.displayName}</Text>
                    {(ag.id === 'claude' || ag.id === 'codex') && (
                      <PressableScale
                        style={styles.miniBtn}
                        onPress={() => handleImportMacLogin(ag.id)}
                      >
                        <Text style={styles.miniBtnText}>导入本机账号</Text>
                      </PressableScale>
                    )}
                  </View>

                  {agAccounts.length > 1 && (
                    <View style={[styles.rowBetween, { marginTop: 8 }]}>
                      <Text style={{ color: ui.textMuted, fontSize: 13 }}>
                        限额后自动切换默认账号
                      </Text>
                      <Switch
                        value={autoFallback}
                        onValueChange={(val) =>
                          accountAction('account.setPoolPolicy', {
                            agentId: ag.id,
                            autoFallbackOnLimit: val,
                            orderedSlotIds: agAccounts.map((x) => x.slotId),
                          })
                        }
                      />
                    </View>
                  )}

                  {agAccounts.length === 0 ? (
                    <Text style={{ color: ui.textMuted, fontSize: 13, marginTop: 8 }}>
                      使用电脑当前账号
                    </Text>
                  ) : (
                    agAccounts.map((slot) => (
                      <View
                        key={slot.slotId}
                        style={[
                          styles.slotBox,
                          slot.isDefaultActive && agAccounts.length > 1 && { borderColor: ui.primary },
                        ]}
                      >
                        <View style={styles.rowBetween}>
                          <View style={{ flexShrink: 1 }}>
                            <Text style={styles.slotName} numberOfLines={2}>
                              {slot.isDefaultActive && agAccounts.length > 1 ? '默认 · ' : ''}
                              {slot.slotId === ag.id + '_sys_default' ? '本机账号' : slot.label}
                            </Text>
                            <Text style={styles.slotHint}>
                              {slot.healthStatus === 'rate_limited' ? '已限额 · ' : ''}
                              {slot.accountHint || (slot.authType === 'api_key_env' ? 'API Key' : '本机登录')}
                              {slot.pinnedSessionCount > 0 ? ' · ' + slot.pinnedSessionCount + ' 个会话' : ''}
                              {slot.lastProbeLatencyMs != null
                                ? slot.healthStatus === 'auth_expired'
                                  ? ' · 配置缺失'
                                  : ' · 配置可用'
                                : ''}
                            </Text>
                          </View>
                          <View style={styles.rowCenter}>
                            {!slot.isDefaultActive && (
                              <PressableScale
                                style={[styles.miniBtn, { backgroundColor: ui.primary }]}
                                onPress={() =>
                                  accountAction('account.hotSwapDefault', {
                                    agentId: ag.id,
                                    slotId: slot.slotId,
                                  })
                                }
                              >
                                <Text style={[styles.miniBtnText, { color: ui.onPrimary }]}>设为默认</Text>
                              </PressableScale>
                            )}
                            <PressableScale
                              style={styles.miniBtn}
                              onPress={() => accountAction('account.probe', { slotId: slot.slotId })}
                            >
                              <Text style={styles.miniBtnText}>检查配置</Text>
                            </PressableScale>
                          </View>
                        </View>

                        {!slot.quotaWindows.length && <Text style={styles.slotHint}>暂无额度数据</Text>}
                        {slot.quotaWindows.map((w, wIdx) => {
                          const remainPct = Math.min(100, Math.max(0, 100 - w.usedPercent));
                          const barColor =
                            w.usedPercent >= 85
                              ? ui.danger
                              : w.usedPercent >= 65
                                ? ui.warning
                                : ui.success;
                          return (
                            <View key={w.windowKey} style={{ marginTop: 8 }}>
                              <View style={styles.rowBetween}>
                                <Text style={styles.winLabel}>
                                  {w.label} · 剩余 {Math.max(0, 100 - w.usedPercent).toFixed(0)}%
                                </Text>
                                <Text style={styles.winReset}>{formatCountdown(w.resetsAt)}</Text>
                              </View>
                              <View style={styles.progressTrack}>
                                <AnimatedBar
                                  percent={remainPct}
                                  color={barColor}
                                  delay={wIdx * 50}
                                  style={styles.progressFill}
                                />
                              </View>
                            </View>
                          );
                        })}
                      </View>
                    ))
                  )}
                </Animated.View>
              );
            })}
          </View>
        ) : (
          <View>
            {/* 周期切换胶囊 */}
            <View style={styles.rowBetween}>
              <View style={styles.rowCenter}>
                {(['today', '7d', '30d'] as UsagePeriod[]).map((p) => (
                  <PressableScale
                    key={p}
                    style={[
                      styles.miniBtn,
                      period === p && { backgroundColor: ui.primary },
                    ]}
                    onPress={() => {
                      if (period !== p) haptic.selection();
                      setPeriod(p);
                      setSelectedDate(undefined);
                    }}
                  >
                    <Text style={[styles.miniBtnText, period === p && { color: ui.onPrimary }]}>
                      {p === 'today' ? '今日' : p === '7d' ? '近 7 天' : '近 30 天'}
                    </Text>
                  </PressableScale>
                ))}
              </View>
              <View style={styles.rowCenter}>
                {analyticsLoading && <ActivityIndicator size="small" color={ui.primary} />}
                {selectedDate && (
                  <PressableScale onPress={() => setSelectedDate(undefined)}>
                    <Text style={{ color: ui.accentText, fontSize: 13, fontWeight: '700' }}>
                      {selectedDate} ×
                    </Text>
                  </PressableScale>
                )}
              </View>
            </View>

            {/* 核心四宫格 KPI */}
            <View style={styles.kpiGrid}>
              <View style={styles.kpiCard}>
                <Text style={styles.kpiLabel}>Token 用量</Text>
                <Text style={styles.kpiValue}>
                  {formatCompactTokens(
                    (analytics?.totals.inputTokens ?? 0) +
                      (analytics?.totals.outputTokens ?? 0) +
                      (analytics?.totals.cacheReadTokens ?? 0),
                  )}
                </Text>
              </View>
              <View style={styles.kpiCard}>
                <Text style={styles.kpiLabel}>缓存命中率</Text>
                <Text style={[styles.kpiValue, { color: ui.success }]}>
                  {analytics?.totals.cacheHitRatePercent ?? 0}%
                </Text>
              </View>
              <View style={styles.kpiCard}>
                <Text style={styles.kpiLabel}>估算费用</Text>
                <Text style={styles.kpiValue}>${analytics?.totals.equivalentCostUsd ?? 0}</Text>
              </View>
              <View style={styles.kpiCard}>
                <Text style={styles.kpiLabel}>对话轮数</Text>
                <Text style={styles.kpiValue}>{analytics?.totals.turns ?? 0}</Text>
              </View>
            </View>

            {/* 按日柱状趋势图（支持点按单根日期柱下钻当日明细） */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>每日用量</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 12 }}>
                <View style={styles.barsRow}>
                  {(analytics?.dailyBars ?? []).map((bar, idx) => {
                    const pct = Math.max(6, Math.round((bar.totalTokens / maxDailyTokens) * 100));
                    const isSel = selectedDate === bar.date;
                    return (
                      <PressableScale
                        key={bar.date}
                        style={styles.barCol}
                        onPress={() => setSelectedDate(isSel ? undefined : bar.date)}
                      >
                        <View style={styles.barTrack}>
                          <AnimatedBar
                            axis="height"
                            delay={idx * 20}
                            percent={pct}
                            color={isSel ? ui.warning : ui.primary}
                            style={styles.barRect}
                          />
                        </View>
                        <Text numberOfLines={1} style={styles.barDate}>
                          {bar.date.slice(5)}
                        </Text>
                      </PressableScale>
                    );
                  })}
                </View>
              </ScrollView>
            </View>

            {!!analytics?.byProject.length && (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>项目排行</Text>
                {analytics.byProject.map((proj, idx) => (
                  <View key={proj.projectName} style={styles.rankItem}>
                    <View style={styles.rankRow}>
                      <Text numberOfLines={2} style={styles.rankName}>
                        {proj.projectName}
                      </Text>
                      <Text style={styles.rankVal}>
                        {formatCompactTokens(proj.tokens)} · ${proj.costUsd}
                      </Text>
                    </View>
                    <View style={styles.progressTrack}>
                      <AnimatedBar
                        percent={Math.max(4, Math.round((proj.tokens / maxProjectTokens) * 100))}
                        color={ui.primary}
                        delay={idx * 30}
                        style={styles.progressFill}
                      />
                    </View>
                  </View>
                ))}
              </View>
            )}

            {!!analytics?.byModel.length && (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>模型排行</Text>
                {analytics.byModel.map((m, idx) => (
                  <View key={m.model} style={styles.rankItem}>
                    <View style={styles.rankRow}>
                      <Text numberOfLines={2} style={styles.rankName}>
                        {m.model}
                      </Text>
                      <Text style={styles.rankVal}>
                        {formatCompactTokens(m.tokens)} · ${m.costUsd}
                      </Text>
                    </View>
                    <View style={styles.progressTrack}>
                      <AnimatedBar
                        percent={Math.max(4, Math.round((m.tokens / maxModelTokens) * 100))}
                        color={ui.accentText}
                        delay={idx * 30}
                        style={styles.progressFill}
                      />
                    </View>
                  </View>
                ))}
              </View>
            )}
          </View>
        )}
      </Pressable>
    </ScrollView>
  );
}

const createStyles = (ui: UiColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: ui.bg },
    scrollContent: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 30 },
    title: { ...TYPOGRAPHY.pageTitle, color: ui.text },
    segBar: {
      flexDirection: 'row',
      marginVertical: 14,
      backgroundColor: ui.surfaceElevated,
      borderRadius: 11,
      padding: 3,
      borderWidth: 1,
      borderColor: ui.border,
    },
    segBtn: {
      flex: 1,
      minHeight: 44,
      justifyContent: 'center',
      paddingVertical: 8,
      alignItems: 'center',
      borderRadius: 9,
    },
    segBtnActive: { backgroundColor: ui.surface },
    segText: { ...TYPOGRAPHY.bodyMedium, color: ui.textSecondary },
    segTextActive: { color: ui.accentText },
    sectionTitle: { ...TYPOGRAPHY.sectionTitle, color: ui.text },
    rowBetween: {
      flexWrap: 'wrap',
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 8,
    },
    rowCenter: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    miniBtn: {
      minHeight: 44,
      justifyContent: 'center',
      backgroundColor: ui.surfaceElevated,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 8,
    },
    miniBtnText: { color: ui.text, fontSize: 13, fontWeight: '700' },
    card: {
      backgroundColor: ui.surface,
      borderRadius: RADIUS.lg,
      padding: 14,
      marginTop: 12,
      ...cardElevation(ui),
    },
    cardTitle: { ...TYPOGRAPHY.cardTitle, color: ui.text, flexShrink: 1 },
    input: {
      minHeight: 48,
      backgroundColor: ui.bg,
      borderColor: ui.border,
      borderWidth: 1,
      borderRadius: 9,
      paddingHorizontal: 10,
      paddingVertical: 8,
      color: ui.text,
      fontSize: 16,
      marginTop: 7,
    },
    primaryFullBtn: {
      backgroundColor: ui.primary,
      paddingVertical: 10,
      borderRadius: 10,
      alignItems: 'center',
      marginTop: 10,
    },
    slotBox: {
      backgroundColor: ui.bg,
      borderColor: ui.border,
      borderWidth: 1,
      borderRadius: 11,
      padding: 11,
      marginTop: 10,
    },
    slotName: { color: ui.text, fontSize: 14, fontWeight: '700' },
    slotHint: { color: ui.textMuted, fontSize: 13, marginTop: 2 },
    winLabel: { color: ui.codeText, fontSize: 13, fontWeight: '600' },
    winReset: { color: ui.textMuted, fontSize: 13 },
    progressTrack: {
      height: 6,
      backgroundColor: ui.surfaceElevated,
      borderRadius: 3,
      marginTop: 4,
      overflow: 'hidden',
    },
    progressFill: { height: '100%', borderRadius: 3 },
    kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
    kpiCard: {
      flexGrow: 1,
      flexBasis: '46%',
      backgroundColor: ui.surface,
      borderRadius: RADIUS.md,
      padding: 12,
      ...cardElevation(ui),
    },
    kpiLabel: { color: ui.textMuted, fontSize: 13 },
    kpiValue: { color: ui.text, fontSize: 20, fontWeight: '800', marginTop: 4 },
    barsRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 4, minHeight: 122 },
    barCol: { alignItems: 'center', justifyContent: 'flex-end', minWidth: 40, minHeight: 44 },
    barTrack: { height: 96, justifyContent: 'flex-end', alignItems: 'center' },
    barRect: { width: 18, borderRadius: 5 },
    barDate: { color: ui.textMuted, fontSize: 13, fontVariant: ['tabular-nums'], marginTop: 6 },
    rankItem: {
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: ui.border,
    },
    rankRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginBottom: 4,
    },
    rankName: { flex: 1, color: ui.text, fontSize: 13, fontWeight: '600' },
    rankVal: { marginLeft: 10, color: ui.accentText, fontSize: 13, fontFamily: MONO_FONT },
  });
