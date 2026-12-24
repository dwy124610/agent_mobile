import { AgentIcon } from './AgentIcon';
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, AppState, BackHandler, ScrollView, StyleSheet, Text, View } from 'react-native';
import { modelComparison, modelRoutesSchema, type ModelLaunch, type ModelRoutes } from '@agent-mobile/protocol';
import { useAgentMobileStore } from '../store';
import { RADIUS, SPACING, TYPOGRAPHY, cardElevation, useAppTheme, type UiColors } from '../theme';
import { AppIcon } from './AppIcons';
import { PressableScale } from './motion';

const AGENT_NAMES: Record<string, string> = {
  claude: 'Claude Code', codex: 'Codex', agy: 'Antigravity', opencode: 'OpenCode', grok: 'Grok',
};
const requestLabel = (model?: ModelLaunch) => !model ? '旧会话未记录'
  : model.configured ?? '跟随 Agent 默认';

export function ModelRouteHint({ agentId, model, compact = false }: {
  agentId: string; model?: ModelLaunch; compact?: boolean;
}) {
  const { ui } = useAppTheme();
  const mismatch = modelComparison(agentId, model) === 'mismatch';
  if (agentId === 'shell') return null;
  const actual = model?.confirmed?.id;
  return <View style={{ gap: 2, paddingVertical: compact ? 4 : 6 }}
    testID={mismatch ? 'model-route-mismatch' : 'model-route-evidence'}>
    <Text style={[TYPOGRAPHY.caption, { color: ui.textSecondary }]} numberOfLines={compact ? 1 : undefined}>
      {model?.source === 'explicit' ? '请求' : '配置'}：{requestLabel(model)}
    </Text>
    {!!model?.selected && model.selected !== actual && <Text style={[TYPOGRAPHY.caption,{color:ui.accentText}]}>会话选择：{model.selected}</Text>}
    <Text style={[TYPOGRAPHY.caption, { color: mismatch ? ui.warning : ui.textSecondary }]}
      numberOfLines={compact ? 2 : undefined}>
      {actual ? `实际（最近响应）：${actual}` : '实际：尚未确认'}
      {mismatch ? ' · 与启动配置不同' : ''}
    </Text>
  </View>;
}

type RouteItem = ModelRoutes['routes'][number];
type ProjectGroup = { row: RouteItem; count: number };
function group(routes: RouteItem[]) {
  const byAgent = new Map<string, Map<string, Map<string, ProjectGroup>>>();
  for (const row of routes) {
    const model = row.model?.confirmed ? 'actual:' + row.model.confirmed.id : 'pending:' + (row.model?.selected ?? requestLabel(row.model));
    const agent = byAgent.get(row.agentId) ?? new Map<string, Map<string, ProjectGroup>>();
    const modelGroup = agent.get(model) ?? new Map<string, ProjectGroup>();
    const key = row.sessionId;
    const project = modelGroup.get(key) ?? { row, count: 0 };
    project.count += 1;
    modelGroup.set(key, project);
    agent.set(model, modelGroup);
    byAgent.set(row.agentId, agent);
  }
  return Array.from(byAgent, ([agentId, modelGroups]) => ({
    agentId,
    models: Array.from(modelGroups, ([key, projects]) => ({
      key, items: Array.from(projects.values()),
    })),
  }));
}

export function ModelRoutingScreen({ onClose }: { onClose: () => void }) {
  const { ui } = useAppTheme();
  const styles = useMemo(() => createStyles(ui), [ui]);
  const online = useAgentMobileStore(s => s.hostOnline);
  const hostId = useAgentMobileStore(s => s.activeHostId);
  const rpc = useAgentMobileStore(s => s.callRpc);
  const [foreground, setForeground] = useState(() => AppState.currentState === 'active');
  const [data, setData] = useState<ModelRoutes>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => setForeground(state === 'active'));
    return () => sub.remove();
  }, []);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => sub.remove();
  }, [onClose]);
  useEffect(() => {
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setData(undefined);
    setFailed(false);
    if (!online || !foreground || !hostId) return;
    const refresh = async () => {
      try {
        const parsed = modelRoutesSchema.safeParse(await rpc('host.modelRoutes', {}));
        if (!closed) { setData(parsed.success ? parsed.data : undefined); setFailed(!parsed.success); }
      } catch {
        if (!closed) { setData(undefined); setFailed(true); }
      }
      if (!closed) timer = setTimeout(refresh, 3250);
    };
    void refresh();
    return () => { closed = true; clearTimeout(timer); };
  }, [online, foreground, hostId, rpc]);
  const live = online && foreground ? data : undefined;
  const groups = useMemo(() => group(live?.routes ?? []), [live]);
  return <View style={styles.root} testID="model-routing-screen">
    <View style={styles.header}>
      <PressableScale style={styles.nav} onPress={onClose} accessibilityRole="button"
        accessibilityLabel="返回会话" testID="model-routing-close">
        <AppIcon name="chevronLeft" size={26} color={ui.text} />
      </PressableScale>
      <Text accessibilityRole="header" style={styles.heading}>模型路由</Text>
      <View style={styles.nav} />
    </View>
    <ScrollView style={styles.scroll} contentContainerStyle={styles.body}>
      {!online || !foreground ? <Text style={styles.empty} testID="model-routes-offline">电脑未连接，重连后恢复显示。</Text>
        : failed ? <Text style={styles.empty} testID="model-routes-unavailable">暂时读不到模型路由。若电脑宿主版本较旧，请先更新。</Text>
        : !live ? <ActivityIndicator color={ui.primary} style={{ marginTop: 16 }} />
        : !groups.length ? <Text style={styles.empty} testID="model-routes-empty">还没有可展示的活跃 Agent 会话。</Text>
        : <>
          <Text style={styles.caption}>{live.routes.length} 个活跃会话{live.omitted ? ` · 另有 ${live.omitted} 个未展示` : ''}</Text>
          {groups.map((entry) => <View style={styles.card} key={entry.agentId}>
            <View style={styles.agentRow}>
              <AgentIcon id={entry.agentId} size={24} />
              <Text style={styles.agent}>{AGENT_NAMES[entry.agentId] ?? '自定义 Agent'}</Text>
            </View>
            {entry.models.map(model => {
              const first = model.items[0]?.row.model;
              return <View style={styles.modelBlock} key={model.key}>
                <Text style={[styles.model, { color: first?.confirmed ? ui.success : ui.text }]} numberOfLines={2}>
                  {first?.confirmed?.id ?? first?.selected ?? first?.configured ?? '暂未识别'}
                </Text>
                <Text style={styles.caption}>{first?.confirmed ? '已确认实际模型' : first?.selected ? '会话选择' : first?.configured ? '启动配置' : '等待模型信息'}</Text>
                {model.items.map(({ row }) => {
                  const tone =
                    row.activity === 'waiting_input'
                      ? { label: '待审核', color: ui.warning, bg: ui.warningSoft }
                      : row.activity === 'working'
                        ? { label: '执行中', color: ui.primary, bg: ui.primarySoft }
                        : row.activity
                          ? { label: '空闲', color: ui.textSecondary, bg: ui.surface }
                          : { label: '已连接', color: ui.textSecondary, bg: ui.surface };
                  return (
                    <View style={styles.project} key={row.sessionId}>
                      <View style={styles.projectRow}>
                        <AppIcon name="folder" size={15} color={ui.textMuted} />
                        <Text style={styles.projectName} testID="model-route-project">{row.projectLabel}</Text>
                        <View style={[styles.statusBadge, { backgroundColor: tone.bg }]}>
                          <Text style={[styles.statusBadgeText, { color: tone.color }]}>
                            {row.origin === 'desktop' ? '电脑端' : '手机端'} · {tone.label}
                          </Text>
                        </View>
                      </View>
                      <Text style={styles.caption}>会话 {row.sessionId.slice(-6)}{row.model?.configured && (row.model.selected || row.model.confirmed) ? ' · 启动配置 ' + row.model.configured : ''}</Text>
                    </View>
                  );
                })}
              </View>;
            })}
          </View>)}
        </>}
    </ScrollView>
  </View>;
}

const createStyles = (ui: UiColors) => StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.bg },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    minHeight: 52, paddingHorizontal: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: ui.borderDivider,
  },
  nav: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  heading: { ...TYPOGRAPHY.cardTitle, color: ui.text },
  scroll: { flex: 1 },
  body: { padding: SPACING.lg, gap: SPACING.md },
  explainer: { gap: 7, paddingBottom: SPACING.xs },
  eyebrow: { ...TYPOGRAPHY.caption, color: ui.accentText, fontWeight: '700', letterSpacing: 0.9 },
  description: { ...TYPOGRAPHY.body, color: ui.textSecondary },
  caption: { ...TYPOGRAPHY.caption, color: ui.textMuted },
  empty: {
    ...TYPOGRAPHY.body, color: ui.textSecondary, padding: SPACING.lg,
    borderRadius: RADIUS.lg, backgroundColor: ui.surface, ...cardElevation(ui),
  },
  card: {
    borderRadius: RADIUS.lg, backgroundColor: ui.surface, overflow: 'hidden',
    padding: 14, gap: 10, ...cardElevation(ui),
  },
  agentRow: {
    flexDirection: 'row', alignItems: 'center', gap: SPACING.sm,
    paddingBottom: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: ui.borderDivider,
  },
  agentIndex: { ...TYPOGRAPHY.mono, color: ui.accentText, fontSize: 11 },
  agent: { ...TYPOGRAPHY.cardTitle, color: ui.text },
  modelBlock: { marginLeft: 8, paddingLeft: SPACING.sm, borderLeftWidth: 2, borderColor: ui.primaryBorder, gap: 4 },
  model: { ...TYPOGRAPHY.bodyMedium },
  project: {
    marginVertical: 3, borderRadius: RADIUS.sm, backgroundColor: ui.surfaceElevated,
    borderWidth: StyleSheet.hairlineWidth, borderColor: ui.borderDivider,
    paddingHorizontal: 10, paddingVertical: 8,
  },
  projectRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  projectName: { ...TYPOGRAPHY.bodyMedium, flex: 1, color: ui.text },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: RADIUS.pill },
  statusBadgeText: { fontSize: 11.5, fontWeight: '600' },
});
