import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { UsageQuery } from '@agent-mobile/protocol';
import { useAppTheme } from '../theme';
import { AppIcon } from './AppIcons';
import { PressableScale } from './motion';

const periods = [['today', '今日'], ['7d', '近 7 天'], ['30d', '近 30 天'], ['custom', '自定义']] as const;
const pad = (n: number) => String(n).padStart(2, '0');
function day(d: Date) {
  return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-');
}
const modelName = (id?: string) => id === 'unknown' ? '未识别' : id || '全部模型';

function Calendar({ query, apply }: { query: UsageQuery; apply: (start: string, end: string) => void }) {
  const { ui } = useAppTheme();
  const now = new Date();
  const [end, setEnd] = useState(query.end ?? day(now));
  const [start, setStart] = useState(query.start ?? day(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6)));
  const [first, setFirst] = useState(true);
  const [month, setMonth] = useState(new Date(start + 'T12:00:00'));
  const year = month.getFullYear();
  const m = month.getMonth();
  const offset = new Date(year, m, 1).getDay();
  const count = new Date(year, m + 1, 0).getDate();
  const move = (delta: number) => {
    const next = new Date(year, m + delta, 1);
    if (next <= now && next.getFullYear() >= 1970) setMonth(next);
  };
  return <>
    <View style={s.row}>
      {[start, end].map((date, i) => (
        <PressableScale key={i} onPress={() => { setFirst(!i); setMonth(new Date(date + 'T12:00:00')); }}
          style={[s.field, { backgroundColor: first === !i ? ui.primarySoft : ui.bg }]}>
          <Text style={{ color: first === !i ? ui.accentText : ui.text }}>{i ? '至' : '从'} {date}</Text>
        </PressableScale>
      ))}
    </View>
    <View style={s.row}>
      {[-12,-1,0,1,12].map((delta,i) => delta === 0
        ? <Text key={i} style={[s.title, { flex: 1, textAlign: 'center', color: ui.text }]}>{year} 年 {m+1} 月</Text>
        : <Pressable key={i} style={s.nav} accessibilityLabel={['上一年','上个月','','下个月','下一年'][i]}
            onPress={() => move(delta)}>
            <Text style={{ color: ui.accentText, fontSize: 22 }}>{['«','‹','','›','»'][i]}</Text>
          </Pressable>)}
    </View>
    <View style={s.grid}>
      {'日一二三四五六'.split('').map(w => <Text key={w} style={[s.week, { color: ui.textMuted }]}>{w}</Text>)}
      {Array.from({ length: offset + count }, (_, i) => {
        if (i < offset) return <View key={i} style={s.cell} />;
        const n = i - offset + 1;
        const date = day(new Date(year, m, n));
        const disabled = date > day(now);
        const selected = date === start || date === end;
        return <Pressable key={i} disabled={disabled} accessibilityLabel={date}
          style={[s.cell, { backgroundColor: selected ? ui.primary : date > start && date < end ? ui.primarySoft : undefined }]}
          onPress={() => {
            if (first) { setStart(date); if (date > end) setEnd(date); setFirst(false); }
            else { setEnd(date); if (date < start) setStart(date); }
          }}>
          <Text style={{ color: selected ? ui.onPrimary : disabled ? ui.textMuted : ui.text, opacity: disabled ? 0.35 : 1 }}>{n}</Text>
        </Pressable>;
      })}
    </View>
    <PressableScale style={[s.button, { backgroundColor: ui.primary }]} onPress={() => apply(start, end)}>
      <Text style={{ color: ui.onPrimary, fontWeight: '700' }}>应用日期范围</Text>
    </PressableScale>
  </>;
}

export function UsageFilters({ query, change, models }: {
  query: UsageQuery; change: (q: UsageQuery) => void; models: string[];
}) {
  const { ui } = useAppTheme();
  const [picker, setPicker] = useState<'date' | 'agent' | 'model'>();
  const close = () => setPicker(undefined);
  const agentName = query.agent === 'codex' ? 'Codex' : query.agent === 'claude' ? 'Claude' : '全部 Agent';
  const custom = query.period === 'custom';
  const sameYear = query.start?.slice(0, 4) === query.end?.slice(0, 4);
  const range = sameYear ? query.start + ' – ' + query.end?.slice(5) : query.start?.slice(2) + ' – ' + query.end?.slice(2);
  const options = picker === 'agent' ? ['', 'codex', 'claude'] : ['', ...models];
  return <View style={s.filters}>
    <View style={[s.row, { backgroundColor: ui.surfaceElevated, padding: 3, borderRadius: 13 }]}>
      {periods.map(([id, label]) => {
        const active = query.period === id;
        return <PressableScale key={id} accessibilityRole="button" accessibilityState={{ selected: active }}
          testID={'usage-' + id}
          style={[s.field, { flex: id === 'custom' && custom ? 2.6 : 1, backgroundColor: active ? ui.primary : undefined }]}
          onPress={() => id === 'custom' ? setPicker('date') : change({ period: id, agent: query.agent })}>
          <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: active ? ui.onPrimary : ui.text, fontWeight: '600', fontSize: 13 }}>
            {id === 'custom' && custom ? range : label}
          </Text>
        </PressableScale>;
      })}
    </View>
    <View style={s.row}>
      {(['agent','model'] as const).map(kind => <PressableScale key={kind} testID={'usage-' + kind}
        style={[s.field, { backgroundColor: query[kind] ? ui.primarySoft : ui.surfaceElevated, paddingHorizontal: 10 }]}
        onPress={() => setPicker(kind)}>
        <Text numberOfLines={1} style={{ color: query[kind] ? ui.accentText : ui.text, flex: 1, fontSize: 14 }}>
          {kind === 'agent' ? agentName : modelName(query.model)}
        </Text>
        <AppIcon name="chevronDown" color={ui.textMuted} size={15} />
      </PressableScale>)}
    </View>
    <Modal transparent visible={!!picker} animationType="fade" onRequestClose={close}>
      <View style={s.mask}>
        <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel="取消" />
        <View style={[s.sheet, { backgroundColor: ui.surface }]}>
          <View style={s.row}>
            <Text style={[s.title, { color: ui.text, flex: 1 }]}>
              {picker === 'date' ? '自定义日期' : picker === 'agent' ? '选择 Agent' : '选择模型'}
            </Text>
            <Pressable onPress={close} style={s.nav} accessibilityLabel="关闭">
              <AppIcon name="close" color={ui.textMuted} size={18} />
            </Pressable>
          </View>
          <ScrollView>
            {picker === 'date' ? <Calendar query={query} apply={(start, end) => {
              change({ period: 'custom', start, end, agent: query.agent }); close();
            }} /> : options.map(value => {
              const isAgent = picker === 'agent';
              const active = value === ((isAgent ? query.agent : query.model) ?? '');
              return <PressableScale key={value} style={[s.option, { borderColor: ui.border }]}
                onPress={() => {
                  change({ ...query, selectedDate: undefined, ...(isAgent
                    ? { agent: (value || undefined) as UsageQuery['agent'], model: undefined }
                    : { model: value || undefined }) });
                  close();
                }}>
                <Text style={{ flex: 1, color: active ? ui.accentText : ui.text }}>
                  {isAgent ? value === 'codex' ? 'Codex' : value === 'claude' ? 'Claude' : '全部 Agent' : modelName(value)}
                </Text>
                {active && <AppIcon name="check" color={ui.accentText} size={16} />}
              </PressableScale>;
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  </View>;
}
const s = StyleSheet.create({
  filters: { gap: 7, marginVertical: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  field: { flex: 1, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', minHeight: 40, borderRadius: 10 },
  mask: { flex: 1, backgroundColor: 'rgba(0,0,0,0.38)', justifyContent: 'center', alignItems: 'center', padding: 12 },
  sheet: { borderRadius: 20, padding: 16, paddingTop: 8, maxHeight: '85%', width: '100%', maxWidth: 420, gap: 8 },
  title: { fontSize: 16, fontWeight: '700' },
  option: { flexDirection: 'row', alignItems: 'center', minHeight: 48, borderTopWidth: StyleSheet.hairlineWidth },
  nav: { width: 36, height: 44, alignItems: 'center', justifyContent: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  week: { width: '14.28%', textAlign: 'center', marginVertical: 6 },
  cell: { width: '14.28%', height: 38, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  button: { minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 12, marginTop: 14 },
});
