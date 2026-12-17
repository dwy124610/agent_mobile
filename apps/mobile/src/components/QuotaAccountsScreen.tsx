import React, { useEffect, useState } from 'react';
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
import type { UsagePeriod } from '@agent-mobile/protocol';
import { useAgentMobileStore } from '../store';
import { DARK_UI } from '../theme';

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
  const snapshot = useAgentMobileStore((s) => s.snapshot);
  const analytics = useAgentMobileStore((s) => s.usageAnalytics);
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
      loadUsageAnalytics(period, selectedDate);
    }
  }, [subTab, period, selectedDate]);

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
        label: `${agentId.toUpperCase()} 克隆槽位 #${accounts.filter((a) => a.agentId === agentId).length + 1}`,
      });
      Alert.alert('已固化为独立槽位', '现在你可以在宿主机切换登录另一个账号再次导入，实现免重登一键热切。');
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

  const maxDailyTokens = Math.max(1, ...(analytics?.dailyBars.map((b) => b.totalTokens) ?? [1]));

  return (
    <View style={styles.root}>
      {/* 顶部双分段：配额与多账号池 vs 消耗深度分析（参考 Orca Usage & Accounts） */}
      <View style={styles.segBar}>
        <TouchableOpacity
          style={[styles.segBtn, subTab === 'accounts' && styles.segBtnActive]}
          onPress={() => setSubTab('accounts')}
        >
          <Text style={[styles.segText, subTab === 'accounts' && styles.segTextActive]}>
            🪪 配额与多账号热切
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.segBtn, subTab === 'analytics' && styles.segBtnActive]}
          onPress={() => setSubTab('analytics')}
        >
          <Text style={[styles.segText, subTab === 'analytics' && styles.segTextActive]}>
            📊 消耗深度分析
          </Text>
        </TouchableOpacity>
      </View>

      {subTab === 'accounts' ? (
        <ScrollView style={styles.scroll} contentContainerStyle={{ paddingBottom: 30 }}>
          <View style={styles.rowBetween}>
            <Text style={styles.sectionTitle}>各 Agent 隔离账号池（免重登一键 Hot-Swap）</Text>
            <View style={styles.rowCenter}>
              <TouchableOpacity
                style={styles.miniBtn}
                onPress={() => callRpc('quota.refresh', {}).catch(() => {})}
              >
                <Text style={styles.miniBtnText}>↻ 刷新配额</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.miniBtn, { backgroundColor: DARK_UI.primary }]}
                onPress={() => setShowAddForm(!showAddForm)}
              >
                <Text style={[styles.miniBtnText, { color: '#fff' }]}>+ 新增密钥槽</Text>
              </TouchableOpacity>
            </View>
          </View>

          {showAddForm && (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>新增 API Key / 自定义网关隔离槽位</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 6 }}>
                <View style={styles.rowCenter}>
                  {agents.map((ag) => (
                    <TouchableOpacity
                      key={ag.id}
                      style={[
                        styles.miniBtn,
                        addingAgentId === ag.id && { borderColor: DARK_UI.primary, borderWidth: 1 },
                      ]}
                      onPress={() => setAddingAgentId(ag.id)}
                    >
                      <Text style={styles.miniBtnText}>{ag.shortLabel}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </ScrollView>
              <TextInput
                style={styles.input}
                value={newLabel}
                onChangeText={setNewLabel}
                placeholder="账号备注名，如 备用中转号 #2"
                placeholderTextColor={DARK_UI.textMuted}
              />
              <TextInput
                style={styles.input}
                value={newApiKey}
                onChangeText={setNewApiKey}
                placeholder="粘贴 API Key（端到端加密传输，中继不可见）"
                placeholderTextColor={DARK_UI.textMuted}
                secureTextEntry
                autoCapitalize="none"
              />
              <TextInput
                style={styles.input}
                value={newBaseUrl}
                onChangeText={setNewBaseUrl}
                placeholder="可选自定义 Base URL"
                placeholderTextColor={DARK_UI.textMuted}
                autoCapitalize="none"
              />
              <TouchableOpacity style={styles.primaryFullBtn} onPress={handleAddApiKeySlot}>
                <Text style={{ color: '#fff', fontWeight: '700' }}>保存账号槽位</Text>
              </TouchableOpacity>
            </View>
          )}

          {agents.map((ag) => {
            const agAccounts = accounts.filter((a) => a.agentId === ag.id);
            const policy = snapshot?.poolPolicies.find((p) => p.agentId === ag.id);
            const autoFallback = policy?.autoFallbackOnLimit ?? false;

            return (
              <View key={ag.id} style={styles.card}>
                <View style={styles.rowBetween}>
                  <Text style={styles.cardTitle}>
                    {ag.displayName} ({agAccounts.length} 个槽位)
                  </Text>
                  <TouchableOpacity
                    style={styles.miniBtn}
                    onPress={() => handleImportMacLogin(ag.id)}
                  >
                    <Text style={styles.miniBtnText}>+ 克隆本机当前登录态</Text>
                  </TouchableOpacity>
                </View>

                {agAccounts.length > 1 && (
                  <View style={[styles.rowBetween, { marginTop: 8 }]}>
                    <Text style={{ color: DARK_UI.textMuted, fontSize: 12 }}>
                      限额后自动切换默认账号
                    </Text>
                    <Switch
                      value={autoFallback}
                      onValueChange={(val) =>
                        callRpc('account.setPoolPolicy', {
                          agentId: ag.id,
                          autoFallbackOnLimit: val,
                          orderedSlotIds: agAccounts.map((x) => x.slotId),
                        })
                      }
                    />
                  </View>
                )}

                {agAccounts.length === 0 ? (
                  <Text style={{ color: DARK_UI.textMuted, fontSize: 12, marginTop: 8 }}>
                    尚未录入独立账号槽位，默认复用本机全局 CLI 登录凭证。
                  </Text>
                ) : (
                  agAccounts.map((slot) => (
                    <View
                      key={slot.slotId}
                      style={[
                        styles.slotBox,
                        slot.isDefaultActive && { borderColor: ag.accentColor },
                      ]}
                    >
                      <View style={styles.rowBetween}>
                        <View>
                          <Text style={styles.slotName}>
                            {slot.isDefaultActive ? '★ ' : ''}
                            {slot.label}
                          </Text>
                          <Text style={styles.slotHint}>
                            {slot.healthStatus === 'rate_limited' ? '已限额 · ' : ''}{slot.accountHint ?? slot.authType} · {slot.pinnedSessionCount} 个活跃会话使用中
                            {slot.lastProbeLatencyMs != null ? (slot.healthStatus === 'auth_expired' ? ' · 配置缺失' : ' · 配置可用') : ''}
                          </Text>
                        </View>
                        <View style={styles.rowCenter}>
                          {!slot.isDefaultActive && (
                            <TouchableOpacity
                              style={[styles.miniBtn, { backgroundColor: ag.accentColor }]}
                              onPress={() =>
                                callRpc('account.hotSwapDefault', {
                                  agentId: ag.id,
                                  slotId: slot.slotId,
                                })
                              }
                            >
                              <Text style={[styles.miniBtnText, { color: '#fff' }]}>设为默认</Text>
                            </TouchableOpacity>
                          )}
                          <TouchableOpacity
                            style={styles.miniBtn}
                            onPress={() => callRpc('account.probe', { slotId: slot.slotId })}
                          >
                            <Text style={styles.miniBtnText}>检查配置</Text>
                          </TouchableOpacity>
                        </View>
                      </View>

                      {!slot.quotaWindows.length && <Text style={styles.slotHint}>额度暂无数据</Text>}
                      {slot.quotaWindows.map((w) => (
                        <View key={w.windowKey} style={{ marginTop: 8 }}>
                          <View style={styles.rowBetween}>
                            <Text style={styles.winLabel}>
                              {w.label} · 已用 {w.usedPercent}%
                            </Text>
                            <Text style={styles.winReset}>{formatCountdown(w.resetsAt)}</Text>
                          </View>
                          <View style={styles.progressTrack}>
                            <View
                              style={[
                                styles.progressFill,
                                {
                                  width: `${Math.min(100, w.usedPercent)}%`,
                                  backgroundColor:
                                    w.usedPercent >= 85
                                      ? DARK_UI.danger
                                      : w.usedPercent >= 65
                                        ? DARK_UI.warning
                                        : DARK_UI.success,
                                },
                              ]}
                            />
                          </View>
                        </View>
                      ))}
                    </View>
                  ))
                )}
              </View>
            );
          })}
        </ScrollView>
      ) : (
        <ScrollView style={styles.scroll} contentContainerStyle={{ paddingBottom: 30 }}>
          {/* 周期切换胶囊 */}
          <View style={styles.rowBetween}>
            <View style={styles.rowCenter}>
              {(['today', '7d', '30d'] as UsagePeriod[]).map((p) => (
                <TouchableOpacity
                  key={p}
                  style={[
                    styles.miniBtn,
                    period === p && { backgroundColor: DARK_UI.primary },
                  ]}
                  onPress={() => {
                    setPeriod(p);
                    setSelectedDate(undefined);
                  }}
                >
                  <Text style={[styles.miniBtnText, period === p && { color: '#fff' }]}>
                    {p === 'today' ? '今日' : p === '7d' ? '近 7 天' : '近 30 天'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            {selectedDate && (
              <TouchableOpacity onPress={() => setSelectedDate(undefined)}>
                <Text style={{ color: DARK_UI.primary, fontSize: 12, fontWeight: '700' }}>
                  查看全部 ({selectedDate} 下钻中 ✕)
                </Text>
              </TouchableOpacity>
            )}
          </View>

          {/* 核心四宫格 KPI */}
          <View style={styles.kpiGrid}>
            <View style={styles.kpiCard}>
              <Text style={styles.kpiLabel}>总 Token 消耗</Text>
              <Text style={styles.kpiValue}>
                {formatCompactTokens(
                  (analytics?.totals.inputTokens ?? 0) +
                    (analytics?.totals.outputTokens ?? 0) +
                    (analytics?.totals.cacheReadTokens ?? 0),
                )}
              </Text>
            </View>
            <View style={styles.kpiCard}>
              <Text style={styles.kpiLabel}>缓存命中率 (Cache Hit)</Text>
              <Text style={[styles.kpiValue, { color: DARK_UI.success }]}>
                {analytics?.totals.cacheHitRatePercent ?? 0}%
              </Text>
            </View>
            <View style={styles.kpiCard}>
              <Text style={styles.kpiLabel}>等价 API 折算消耗</Text>
              <Text style={styles.kpiValue}>${analytics?.totals.equivalentCostUsd ?? 0}</Text>
            </View>
            <View style={styles.kpiCard}>
              <Text style={styles.kpiLabel}>模型交互回合数</Text>
              <Text style={styles.kpiValue}>{analytics?.totals.turns ?? 0}</Text>
            </View>
          </View>

          {/* 按日柱状趋势图（支持点按单根日期柱下钻当日明细） */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>按日消耗趋势（点按单日柱子下钻明细）</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 12 }}>
              <View style={styles.barsRow}>
                {(analytics?.dailyBars ?? []).map((bar) => {
                  const h = Math.max(6, Math.round((bar.totalTokens / maxDailyTokens) * 96));
                  const isSel = selectedDate === bar.date;
                  return (
                    <TouchableOpacity
                      key={bar.date}
                      style={styles.barCol}
                      onPress={() => setSelectedDate(isSel ? undefined : bar.date)}
                    >
                      <View
                        style={[
                          styles.barRect,
                          {
                            height: h,
                            backgroundColor: isSel ? DARK_UI.warning : DARK_UI.primary,
                          },
                        ]}
                      />
                      <Text style={styles.barDate}>{bar.date.slice(5)}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>
          </View>

          {/* 按本地项目仓库与模型消耗排行榜 */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>本地项目仓库消耗排行</Text>
            {(analytics?.byProject ?? []).length === 0 ? (
              <Text style={{ color: DARK_UI.textMuted, fontSize: 12, marginTop: 6 }}>
                当前周期暂无统计记录
              </Text>
            ) : (
              analytics?.byProject.map((proj) => (
                <View key={proj.projectName} style={styles.rankRow}>
                  <Text style={styles.rankName}>{proj.projectName}</Text>
                  <Text style={styles.rankVal}>
                    {formatCompactTokens(proj.tokens)} · ${proj.costUsd}
                  </Text>
                </View>
              ))
            )}
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>模型消耗分布</Text>
            {(analytics?.byModel ?? []).map((m) => (
              <View key={m.model} style={styles.rankRow}>
                <Text style={styles.rankName}>{m.model}</Text>
                <Text style={styles.rankVal}>
                  {formatCompactTokens(m.tokens)} · ${m.costUsd}
                </Text>
              </View>
            ))}
          </View>
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: DARK_UI.bg },
  segBar: {
    flexDirection: 'row',
    margin: 12,
    backgroundColor: DARK_UI.surface,
    borderRadius: 11,
    padding: 3,
    borderWidth: 1,
    borderColor: DARK_UI.border,
  },
  segBtn: { flex: 1, paddingVertical: 8, alignItems: 'center', borderRadius: 9 },
  segBtnActive: { backgroundColor: DARK_UI.surfaceElevated },
  segText: { color: DARK_UI.textMuted, fontSize: 13, fontWeight: '700' },
  segTextActive: { color: DARK_UI.text },
  scroll: { flex: 1, paddingHorizontal: 14 },
  sectionTitle: { color: DARK_UI.textMuted, fontSize: 12, fontWeight: '700' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  rowCenter: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  miniBtn: {
    backgroundColor: DARK_UI.surfaceElevated,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  miniBtnText: { color: DARK_UI.text, fontSize: 11, fontWeight: '700' },
  card: {
    backgroundColor: DARK_UI.surface,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    borderRadius: 14,
    padding: 13,
    marginTop: 12,
  },
  cardTitle: { color: DARK_UI.text, fontSize: 14, fontWeight: '800' },
  input: {
    backgroundColor: DARK_UI.bg,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: DARK_UI.text,
    fontSize: 13,
    marginTop: 7,
  },
  primaryFullBtn: {
    backgroundColor: DARK_UI.primary,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 10,
  },
  slotBox: {
    backgroundColor: DARK_UI.bg,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    borderRadius: 11,
    padding: 11,
    marginTop: 10,
  },
  slotName: { color: DARK_UI.text, fontSize: 14, fontWeight: '700' },
  slotHint: { color: DARK_UI.textMuted, fontSize: 11, marginTop: 2 },
  winLabel: { color: '#CBD5E1', fontSize: 11, fontWeight: '600' },
  winReset: { color: DARK_UI.textMuted, fontSize: 11 },
  progressTrack: {
    height: 6,
    backgroundColor: DARK_UI.surfaceElevated,
    borderRadius: 3,
    marginTop: 4,
    overflow: 'hidden',
  },
  progressFill: { height: '100%', borderRadius: 3 },
  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  kpiCard: {
    width: '48.5%',
    backgroundColor: DARK_UI.surface,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  kpiLabel: { color: DARK_UI.textMuted, fontSize: 11 },
  kpiValue: { color: DARK_UI.text, fontSize: 20, fontWeight: '800', marginTop: 4 },
  barsRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 10, height: 122, paddingTop: 10 },
  barCol: { alignItems: 'center', width: 34 },
  barRect: { width: 18, borderRadius: 5 },
  barDate: { color: DARK_UI.textMuted, fontSize: 10, marginTop: 4 },
  rankRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 7,
    borderBottomWidth: 1,
    borderBottomColor: DARK_UI.border,
  },
  rankName: { color: DARK_UI.text, fontSize: 13, fontWeight: '600' },
  rankVal: { color: '#93C5FD', fontSize: 12, fontFamily: 'Menlo' },
});
