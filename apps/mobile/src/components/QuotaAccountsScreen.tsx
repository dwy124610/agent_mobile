import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { UsageFilters } from './UsageFilters';
import type { UsageAnalyticsOverview, UsageQuery } from '@agent-mobile/protocol';
import { useAgentMobileStore } from '../store';
import {
  MONO_FONT,
  RADIUS,
  SPACING,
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

const DailyBarItem = React.memo(function DailyBarItem({
  date,
  pct,
  selected,
  multiYear,
  barColWidth,
  delay,
  primaryColor,
  selectedColor,
  textMuted,
  styles,
  onToggleDate,
}: {
  date: string;
  pct: number;
  selected: boolean;
  multiYear: boolean;
  barColWidth: number;
  delay: number;
  primaryColor: string;
  selectedColor: string;
  textMuted: string;
  styles: ReturnType<typeof createStyles>;
  onToggleDate: (date: string) => void;
}) {
  return (
    <PressableScale
      style={[styles.barCol, { width: barColWidth }]}
      scaleTo={0.96}
      onPress={() => onToggleDate(date)}
    >
      <View style={styles.barTrack}>
        <AnimatedBar
          axis="height"
          delay={delay}
          percent={pct}
          color={selected ? selectedColor : primaryColor}
          style={styles.barRect}
        />
      </View>
      <Text
        numberOfLines={1}
        style={[
          styles.barDate,
          { color: selected ? selectedColor : textMuted, fontWeight: selected ? '700' : '400' },
        ]}
      >
        {multiYear ? date : date.slice(5)}
      </Text>
    </PressableScale>
  );
});

export const QuotaAccountsScreen = React.memo(function QuotaAccountsScreen({
  pageHeader,
  isActive = true,
}: {
  pageHeader?: React.ReactNode;
  isActive?: boolean;
}) {
  const { ui } = useAppTheme();
  const styles = useMemo(() => createStyles(ui), [ui]);
  const analytics = useAgentMobileStore((s) => s.usageAnalytics);
  const analyticsLoading = useAgentMobileStore((s) => s.usageAnalyticsLoading);
  const loadUsageAnalytics = useAgentMobileStore((s) => s.loadUsageAnalytics);
  const [query, setQuery] = useState<UsageQuery>({ period: '7d' });
  const { selectedDate } = query;
  const error = useAgentMobileStore((s) => s.usageError);
  const online = useAgentMobileStore((s) => s.hostOnline);
  const host = useAgentMobileStore((s) => s.activeHostId);
  const hostEpoch = useAgentMobileStore((s) => s.hostEpoch);
  const barsListRef = useRef<FlatList<UsageAnalyticsOverview['dailyBars'][number]>>(null);
  const scrolledKeyRef = useRef('');
  const barsKey = [query.period, query.start ?? '', query.end ?? ''].join('-');
  const multiYear = Boolean(query.start && query.end && query.start.slice(0, 4) !== query.end.slice(0, 4));
  const barColWidth = multiYear ? 78 : 44;

  useEffect(() => {
    scrolledKeyRef.current = '';
  }, [barsKey]);

  useEffect(() => {
    if (online && isActive) void loadUsageAnalytics(query);
  }, [query, online, isActive, host, hostEpoch, loadUsageAnalytics]);

  const maxDailyTokens = useMemo(
    () => Math.max(1, ...(analytics?.dailyBars.map((b) => b.totalTokens) ?? [1])),
    [analytics?.dailyBars],
  );
  const maxProjectTokens = useMemo(
    () => Math.max(1, ...(analytics?.byProject.map((p) => p.tokens) ?? [1])),
    [analytics?.byProject],
  );
  const maxModelTokens = useMemo(
    () => Math.max(1, ...(analytics?.byModel.map((m) => m.tokens) ?? [1])),
    [analytics?.byModel],
  );

  const handleToggleDate = useCallback((date: string) => {
    setQuery((prev) => ({ ...prev, selectedDate: prev.selectedDate === date ? undefined : date }));
  }, []);

  const renderBarItem = useCallback(
    ({ item: bar, index: idx }: { item: UsageAnalyticsOverview['dailyBars'][number]; index: number }) => {
      const pct = Math.max(6, Math.round((bar.totalTokens / maxDailyTokens) * 100));
      return (
        <DailyBarItem
          date={bar.date}
          pct={pct}
          selected={selectedDate === bar.date}
          multiYear={multiYear}
          barColWidth={barColWidth}
          delay={idx < 6 ? idx * 20 : 0}
          primaryColor={ui.primary}
          selectedColor={ui.warning}
          textMuted={ui.textMuted}
          styles={styles}
          onToggleDate={handleToggleDate}
        />
      );
    },
    [maxDailyTokens, selectedDate, multiYear, barColWidth, ui.primary, ui.warning, ui.textMuted, styles, handleToggleDate],
  );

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
          {analyticsLoading && <ActivityIndicator color={ui.primary} style={{ marginVertical: 8 }} />}
          {!!error && (
            <PressableScale style={styles.card} onPress={() => void loadUsageAnalytics(query, true)}>
              <Text style={[styles.cardTitle, { color: ui.danger }]}>{error}</Text>
            </PressableScale>
          )}
          {analytics && (
            <>
              {/* yt-erp 4-KPI 摘要网格（纯白描边微影，等宽数字对齐） */}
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

              {/* 按日柱状趋势图（点按单柱下钻当日明细） */}
              <View style={styles.card}>
                <View style={styles.cardHeader}>
                  <View style={styles.cardTitleGroup}>
                    <View style={[styles.sectionMarker, { backgroundColor: ui.primary }]} />
                    <Text style={styles.cardTitle}>每日用量</Text>
                  </View>
                  {selectedDate && (
                    <PressableScale
                      style={styles.selectedDateChip}
                      onPress={() => setQuery({ ...query, selectedDate: undefined })}
                    >
                      <Text style={styles.selectedDateText}>{selectedDate} ×</Text>
                    </PressableScale>
                  )}
                </View>
                <FlatList
                  ref={barsListRef}
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.barsList}
                  key={barsKey}
                  data={analytics.dailyBars}
                  contentContainerStyle={styles.barsRow}
                  keyExtractor={(bar) => bar.date}
                  initialNumToRender={31}
                  removeClippedSubviews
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
                  renderItem={renderBarItem}
                />
              </View>

              {!!analytics?.byProject.length && (
                <View style={styles.card}>
                  <View style={styles.cardHeader}>
                    <View style={styles.cardTitleGroup}>
                      <View style={[styles.sectionMarker, { backgroundColor: ui.primary }]} />
                      <Text style={styles.cardTitle}>项目排行</Text>
                    </View>
                  </View>
                  {analytics.byProject.map((proj, idx) => (
                    <View
                      key={proj.cwd}
                      style={[
                        styles.rankItem,
                        idx < analytics.byProject.length - 1 && styles.rankItemDivider,
                      ]}
                    >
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
                          delay={idx < 5 ? idx * 25 : 0}
                          style={styles.progressFill}
                        />
                      </View>
                    </View>
                  ))}
                </View>
              )}

              {!!analytics?.byModel.length && (
                <View style={styles.card}>
                  <View style={styles.cardHeader}>
                    <View style={styles.cardTitleGroup}>
                      <View style={[styles.sectionMarker, { backgroundColor: ui.accentText }]} />
                      <Text style={styles.cardTitle}>模型排行</Text>
                    </View>
                  </View>
                  {analytics.byModel.map((m, idx) => (
                    <View
                      key={m.model === 'unknown' ? '未识别' : m.model}
                      style={[
                        styles.rankItem,
                        idx < analytics.byModel.length - 1 && styles.rankItemDivider,
                      ]}
                    >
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
                          delay={idx < 5 ? idx * 25 : 0}
                          style={styles.progressFill}
                        />
                      </View>
                    </View>
                  ))}
                </View>
              )}
            </>
          )}
        </View>
      </Pressable>
    </ScrollView>
  );
});

const createStyles = (ui: UiColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: ui.bg },
    scrollContent: { paddingHorizontal: SPACING.lg, paddingTop: SPACING.xs, paddingBottom: 32 },
    title: { ...TYPOGRAPHY.pageTitle, color: ui.text },
    card: {
      backgroundColor: ui.surface,
      borderRadius: RADIUS.lg,
      padding: 14,
      marginTop: 12,
      ...cardElevation(ui),
    },
    cardHeader: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 8,
      paddingBottom: 10,
      marginBottom: 6,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: ui.borderDivider,
    },
    cardTitleGroup: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      flex: 1,
    },
    sectionMarker: {
      width: 3.5,
      height: 15,
      borderRadius: RADIUS.pill,
    },
    cardTitle: { ...TYPOGRAPHY.cardTitle, color: ui.text, flexShrink: 1 },
    selectedDateChip: {
      paddingHorizontal: 9,
      paddingVertical: 3,
      borderRadius: RADIUS.pill,
      backgroundColor: ui.primarySoft,
      borderWidth: 1,
      borderColor: ui.primaryBorder,
    },
    selectedDateText: {
      color: ui.accentText,
      fontSize: 12,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
    progressTrack: {
      height: 6,
      backgroundColor: ui.surfaceElevated,
      borderRadius: 3,
      marginTop: 5,
      overflow: 'hidden',
    },
    progressFill: { height: '100%', borderRadius: 3 },
    kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 10 },
    kpiCard: {
      flexGrow: 1,
      flexBasis: '46%',
      backgroundColor: ui.surface,
      borderRadius: RADIUS.lg,
      paddingHorizontal: 14,
      paddingVertical: 12,
      ...cardElevation(ui),
    },
    kpiLabel: { color: ui.textMuted, fontSize: 12.5, fontWeight: '500' },
    kpiValue: {
      color: ui.text,
      fontSize: 21,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
      letterSpacing: -0.3,
      marginTop: 4,
    },
    barsList: { marginTop: 8, height: 126 },
    barsRow: { alignItems: 'flex-end', minHeight: 126 },
    barCol: { alignItems: 'center', justifyContent: 'flex-end', minHeight: 122, paddingHorizontal: 2 },
    barTrack: { height: 94, justifyContent: 'flex-end', alignItems: 'center' },
    barRect: { width: 18, borderRadius: 4 },
    barDate: { fontSize: 12, fontVariant: ['tabular-nums'], marginTop: 6 },
    rankItem: { paddingVertical: 9 },
    rankItemDivider: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: ui.borderDivider,
    },
    rankRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'baseline',
      gap: 8,
      marginBottom: 4,
    },
    rankName: { flex: 1, color: ui.text, fontSize: 13.5, fontWeight: '600' },
    rankVal: {
      color: ui.accentText,
      fontSize: 12.5,
      fontFamily: MONO_FONT,
      fontVariant: ['tabular-nums'],
    },
  });
