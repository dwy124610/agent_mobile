import { AgentIcon } from './AgentIcon';
import * as Clipboard from 'expo-clipboard';
import React, { useMemo, useRef, useState } from 'react';
import { Keyboard, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { parseTerminalChat, type ChatBlock } from '../terminalChat';
import { MONO_FONT, useAppTheme } from '../theme';
import { AppIcon } from './AppIcons';

export const AgentViewSwitch = React.memo(function AgentViewSwitch({ chat, onChange }: { chat: boolean; onChange: (value: boolean) => void }) {
  const { ui } = useAppTheme();
  return <View style={[styles.switch, { backgroundColor: ui.surfaceElevated, borderColor: ui.borderDivider }]}>
    {['终端', '对话'].map((label, i) => {
      const selected = chat === !!i;
      return <Pressable key={label} testID={i ? 'view-chat' : 'view-terminal'} accessibilityRole="button"
        accessibilityLabel={label + '视图'} accessibilityState={{ selected }} hitSlop={{ top: 6, bottom: 6 }}
        style={[styles.option, selected && { backgroundColor: ui.surface, borderColor: ui.border }]}
        onPress={() => { if (!selected) { Keyboard.dismiss(); onChange(!!i); } }}>
        <Text style={{ color: selected ? ui.accentText : ui.textMuted, fontWeight: selected ? '600' : '500', fontSize: 12.5 }}>{label}</Text>
      </Pressable>;
    })}
  </View>;
});

function Message({ block, name, agentId }: { agentId: string; block: ChatBlock; name: string }) {
  const { ui } = useAppTheme();
  const [open, setOpen] = useState(false);
  if (block.kind === 'user') {
    return <View style={[styles.bubble, { backgroundColor: ui.surfaceElevated }]}>
      <Text selectable style={[styles.body, { color: ui.text }]}>{block.text}</Text>
    </View>;
  }
  if (block.kind === 'assistant') {
    return <View style={{ gap: 5 }}>
      <View style={styles.row}>
        <AgentIcon id={agentId} size={17} />
        <Text style={[styles.label, { color: ui.textSecondary }]}>{name}</Text>
      </View>
      <Text selectable style={[styles.body, { color: ui.text }]}>{block.text}</Text>
    </View>;
  }
  if (block.kind === 'summary' || block.kind === 'status') {
    return <View style={styles.row}>
      {block.kind === 'summary' && <AgentIcon id={agentId} />}
      <Text selectable style={{flex:1,color:ui.textSecondary,fontSize:13,lineHeight:19}}>
        {block.kind === 'summary' ? name + ' · ' + block.text.split('\n').join(' · ') : block.text}
      </Text>
    </View>;
  }
  const tool = block.kind === 'tool';
  const title = tool ? block.text.split('\n', 1)[0]! : block.language || '代码';
  const body = tool ? block.text.slice(title.length + 1) : block.text;
  return <View style={[styles.panel, { backgroundColor: tool ? ui.surface : ui.codeBg, borderColor: ui.border }]}>
    {tool ? <Pressable style={[styles.row, { minHeight: 44 }]} accessibilityRole="button"
      accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)}>
      <AppIcon name="terminal" size={16} color={ui.textMuted} />
      <Text numberOfLines={open ? undefined : 1} style={[styles.label, { flex: 1, color: ui.textSecondary }]}>{title}</Text>
      <AppIcon name={open ? 'chevronDown' : 'chevronRight'} size={16} color={ui.textMuted} />
    </Pressable> : block.kind === 'code' ? <View style={[styles.row,{justifyContent:'space-between',height:40}]}>
      <Text style={[styles.label,{color:ui.textMuted}]}>{title}</Text>
      <Pressable hitSlop={10} onPress={async () => { await Clipboard.setStringAsync(body); setOpen(true); }}>
        <Text style={{color:ui.accentText}}>{open ? '已复制' : '复制'}</Text>
      </Pressable>
    </View> : <View style={{height:10}} />}
    {!!body && (!tool || open) && <Text selectable style={[styles.mono, { color: ui.codeText }]}>{body}</Text>}
  </View>;
}

export function AgentChat({ frame, name, agentId, readOnly = false, move }: {
  frame: string; name: string; agentId: string; readOnly?: boolean; move: (step: -1 | 1) => void;
}) {
  const { ui } = useAppTheme();
  const blocks = useMemo(() => parseTerminalChat(frame, agentId), [frame, agentId]);
  const keys = useMemo(() => {
    const counts = new Map<string, number>();
    return blocks.map(b => {
      const base = b.kind + ':' + b.text.slice(0, 32).split('\n')[0];
      const n = counts.get(base) ?? 0;
      counts.set(base, n + 1);
      return base + ':' + n;
    });
  }, [blocks]);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const follow = useRef(true);
  const [away, setAway] = useState(false);
  const followLatest = () => { if (follow.current) scroll.current?.scrollToEnd({ animated: false }); };
  const swipe = Gesture.Pan().activeOffsetX([-24, 24]).failOffsetY([-16, 16]).runOnJS(true)
    .onEnd(e => {
      if (Math.abs(e.translationX) >= 56 && Math.abs(e.translationX) > 1.6 * Math.abs(e.translationY)) {
        Keyboard.dismiss();
        move(e.translationX < 0 ? 1 : -1);
      }
    });

  return <GestureDetector gesture={swipe}>
    <View style={[StyleSheet.absoluteFill, { backgroundColor: ui.surface }]} testID="chat-canvas">
      <ScrollView ref={scroll} contentContainerStyle={styles.thread} keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled" onContentSizeChange={followLatest} onLayout={followLatest}
        scrollEventThrottle={64} onScroll={({ nativeEvent: e }) => {
          follow.current = e.contentSize.height - e.layoutMeasurement.height - e.contentOffset.y < 36;
          setAway(!follow.current);
        }}>
        {blocks.length ? blocks.map((block, index) =>
          <Message key={keys[index]}
            block={block} name={name} agentId={agentId} />)
          : <View style={styles.empty}>
            <View style={[styles.circle, { backgroundColor: ui.surfaceElevated }]}>
              <AppIcon name="sessions" size={27} color={ui.text} />
            </View>
            <Text style={{ color: ui.text, fontSize: 19, fontWeight: '600' }}>{readOnly ? name + ' · 只读观察' : '开始与 ' + name + ' 聊天'}</Text>
            <Text style={{ color: ui.textMuted, fontSize: 14 }}>{readOnly ? '等待电脑端输出' : '让它检查代码、解释输出或进行修改'}</Text>
          </View>}
      </ScrollView>
      {away && <Pressable accessibilityRole="button" style={[styles.latest, { backgroundColor: ui.text }]}
        onPress={() => { follow.current = true; followLatest(); setAway(false); }}>
        <Text style={{ color: ui.surface }}>回到底部 ↓</Text>
      </Pressable>}
    </View>
  </GestureDetector>;
}

const styles = StyleSheet.create({
  switch: { flexDirection: 'row', padding: 2, borderRadius: 9, borderWidth: 1, marginHorizontal: 4 },
  option: { minHeight: 30, minWidth: 44, paddingHorizontal: 6, borderRadius: 7, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'transparent' },
  thread: { flexGrow: 1, alignSelf: 'center', width: '100%', maxWidth: 760, padding: 16, gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  label: { fontSize: 13, fontWeight: '600' },
  bubble: { alignSelf: 'flex-end', maxWidth: '88%', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14 },
  body: { fontSize: 15.5, lineHeight: 23 },
  panel: { paddingHorizontal: 12, borderRadius: 10, borderWidth: 1 },
  mono: { fontFamily: MONO_FONT, fontSize: 13, lineHeight: 20, paddingBottom: 12 },
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 },
  circle: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  latest: { position: 'absolute', bottom: 12, alignSelf: 'center', paddingHorizontal: 16, paddingVertical: 10, borderRadius: 999 },
});
