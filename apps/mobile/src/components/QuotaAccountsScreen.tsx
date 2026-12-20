import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, FlatList,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { UsageFilters } from './UsageFilters';
import type { UsageAnalyticsOverview, UsageQuery } from '@agent-mobile/protocol';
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

function formatCompactTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function QuotaAccountsScreen({ pageHeader }: { pageHeader?: React.ReactNode }) {
  const { ui } = useAppTheme();
  const styles = useMemo(() => createStyles(ui), [ui]);
  const analytics = useAgentMobileStore((s) => s.usageAnalytics);
  const analyticsLoading = useAgentMobileStore((s) => s.usageAnalyticsLoading);
  const loadUsageAnalytics = useAgentMobileStore((s) => s.loadUsageAnalytics);
  const [query, setQuery] = useState<UsageQuery>({ period: '7d' });
  const { selectedDate } = query;
  const error = useAgentMobileStore(s => s.usageError);
  const online = useAgentMobileStore(s => s.hostOnline);
  const host = useAgentMobileStore(s => s.activeHostId);
  const hostEpoch = useAgentMobileStore(s => s.hostEpoch);
  const barsListRef = useRef<FlatList<UsageAnalyticsOverview['dailyBars'][number]>>(null);
  const scrolledKeyRef = useRef('');
  const barsKey = [query.period, query.start ?? '', query.end ?? ''].join('-');
  const multiYear = Boolean(query.start && query.end && query.start.slice(0, 4) !== query.end.slice(0, 4));
  const barColWidth = multiYear ? 78 : 44;
  useEffect(() => {
    scrolledKeyRef.current = '';
  }, [barsKey]);
  useEffect(() => {
    if (online) void loadUsageAnalytics(query);
  }, [query, online, host, hostEpoch, loadUsageAnalytics]);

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
      {pageHeader}
      <Pressable accessible={false} onPress={Keyboard.dismiss}>
        <Text style={styles.title}>额度</Text>
          <View>
            <UsageFilters query={query} change={setQuery} models={analytics?.availableModels ?? []} />
            {analyticsLoading && <ActivityIndicator color={ui.primary} />}
            {!!error && <PressableScale style={styles.card} onPress={() => void loadUsageAnalytics(query, true)}>
              <Text style={styles.cardTitle}>{error}</Text>
            </PressableScale>}
            {analytics && <>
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
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle}>每日用量</Text>
                {selectedDate && <PressableScale onPress={() => setQuery({ ...query, selectedDate: undefined })}>
                  <Text style={{ color: ui.accentText }}>{selectedDate} ×</Text>
                </PressableScale>}
              </View>
              <FlatList
                ref={barsListRef}
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.barsList}
                key={barsKey}
                data={analytics.dailyBars}
                contentContainerStyle={styles.barsRow}
                keyExtractor={bar => bar.date}
                initialNumToRender={31}
                getItemLayout={(_, index) => ({
                  length: barColWidth,
                  offset: barColWidth * index,
                  index,
                })}
                onContentSizeChange={() => {
                  if (analytics.dailyBars.length > 7 && scrolledKeyRef.current !== barsKey) {
                    scrolledKeyRef.current = barsKey;
                    barsListRef.current?.scrollToEnd({ animated: false });
                  }
                }}
                renderItem={({ item: bar, index: idx }) => {
                    const pct = Math.max(6, Math.round((bar.totalTokens / maxDailyTokens) * 100));
                    const isSel = selectedDate === bar.date;
                    return (
                      <PressableScale
                        key={bar.date}
                        style={[styles.barCol, { width: barColWidth }]}
                        onPress={() => setQuery({ ...query, selectedDate: isSel ? undefined : bar.date })}
                      >
                        <View style={styles.barTrack}>
                          <AnimatedBar
                            axis="height"
                            delay={idx < 10 ? idx * 20 : 0}
                            percent={pct}
                            color={isSel ? ui.warning : ui.primary}
                            style={styles.barRect}
                          />
                        </View>
                        <Text numberOfLines={1} style={styles.barDate}>
                          {multiYear ? bar.date : bar.date.slice(5)}
                        </Text>
                      </PressableScale>
                    );
                }} />
            </View>

            {!!analytics?.byProject.length && (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>项目排行</Text>
                {analytics.byProject.map((proj, idx) => (
                  <View key={proj.cwd} style={styles.rankItem}>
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
                  <View key={m.model === 'unknown' ? '未识别' : m.model} style={styles.rankItem}>
                    <View style={styles.rankRow}>
                      <Text numberOfLines={2} style={styles.rankName}>
                        {m.model === 'unknown' ? '未识别' : m.model}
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
            </>}
          </View>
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
    barsList: { marginTop: 12, height: 126 },
    barsRow: { alignItems: 'flex-end', minHeight: 126 },
    barCol: { alignItems: 'center', justifyContent: 'flex-end', minHeight: 122, paddingHorizontal: 2 },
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
