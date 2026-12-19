import { Commands } from './Commands';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, TextInput, AppState, BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import WebView from 'react-native-webview';
import type { DesktopObservationFrame, DesktopObservationList } from '@agent-mobile/protocol';
import { useAgentMobileStore } from '../store';
import { resolveTerminalPalette, useAppTheme } from '../theme';
import { buildOfflineTerminalHtml } from '../terminalHtml';
import { AgentChat, AgentViewSwitch } from './AgentChat';
import { AppIcon } from './AppIcons';
import { terminalChrome, terminalViewportProps } from './terminalChrome';

type Notice = 'connecting' | 'offline' | 'retrying' | 'disabled' | 'revoked' | 'closed' | 'unsupported';
const notices: Record<Notice, string> = {
  connecting: '正在重新验证原终端并同步画面…',
  offline: '连接中断 · 已隐藏旧画面，重连后自动恢复。',
  retrying: '暂时无法读取原终端，正在重试…',
  disabled: '电脑端已关闭观察权限，已停止读取。',
  revoked: '电脑不再授权此配对，已停止自动重连。',
  closed: '无法继续验证原会话，已停止读取。不会打开其他终端。',
  unsupported: '电脑宿主版本过旧，请更新后再试。',
};

export function DesktopObservationScreen({ initialPane, paneIds, agentId, onClose }: {
  initialPane: string;
  paneIds: string[];
  agentId: string;
  onClose: () => void;
}) {
  const { ui, isDark } = useAppTheme();
  const styles = useMemo(() => terminalChrome(ui), [ui]);
  const callRpc = useAgentMobileStore(s => s.callRpc);
  const hostOnline = useAgentMobileStore(s => s.hostOnline);
  const hostEpoch = useAgentMobileStore(s => s.hostEpoch);
  const revoked = useAgentMobileStore(s => s.lastConnectionError?.startsWith('电脑不再授权此配对') ?? false);
  const chat = useAgentMobileStore(s => s.agentChatView);
  const updatePrefs = useAgentMobileStore(s => s.updateUiPrefs);
  const name = useAgentMobileStore(s => s.snapshot?.agents.find(a => a.id === agentId)?.displayName) ?? agentId;
  const preference = useAgentMobileStore(s => s.terminalTheme);
  const fontSize = useAgentMobileStore(s => s.defaultFontSize);
  const palette = resolveTerminalPalette(preference, isDark);
  const [webSource] = useState(() => ({ html: buildOfflineTerminalHtml(palette, fontSize, 'observe') }));
  const web = useRef<React.ComponentRef<typeof WebView>>(null);
  const [webReady, setWebReady] = useState(false);
  const [webEpoch, setWebEpoch] = useState(0);
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const [notice, setNotice] = useState<Notice | null>('connecting');
  const [locked, setLocked] = useState<Notice | null>(null);
  const [panes, setPanes] = useState<DesktopObservationList['panes']>([]);
  const [selected, setSelected] = useState(initialPane);
  const [display, setDisplay] = useState<{ id: string; body: string; epoch: number }>();
  const allowed = useMemo(() => [...new Set([initialPane, ...paneIds])].slice(0, 26), [initialPane, paneIds]);
  const index = panes.findIndex(p => p.id === selected);
  const pane = panes[index];

  useEffect(() => {
    const sub = AppState.addEventListener('change', state => setForeground(state === 'active'));
    const back = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => { sub.remove(); back.remove(); };
  }, [onClose]);

  useEffect(() => {
    setDisplay(undefined);
    if (locked) { setNotice(locked); return; }
    if (!hostOnline || !foreground) { setNotice('offline'); return; }
    setNotice('connecting');
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let revision: string | undefined;
    let refreshedAt = 0;
    let misses = 0;
    let delay = 1000;
    let terminal = false;
    const stop = (next: Notice) => {
      terminal = true;
      setDisplay(undefined);
      setLocked(next);
      setNotice(next);
    };
    const poll = async () => {
      try {
        if (Date.now() - refreshedAt >= 14_000) {
          const result = await callRpc<DesktopObservationList>('observe.refresh', { agentId, ids: allowed });
          if (stopped) return;
          if (result.status === 'disabled') { stop('disabled'); return; }
          if (result.status !== 'ready') throw new Error('Observation temporarily unavailable');
          const current = allowed.flatMap(id => result.panes.filter(p => p.id === id));
          setPanes(current);
          if (!current.some(p => p.id === selected)) {
            if (++misses >= 2) { stop('closed'); return; }
            setDisplay(undefined);
            setNotice('connecting');
            return;
          }
          misses = 0;
          refreshedAt = Date.now();
        }

        const state = await callRpc<DesktopObservationFrame>('observe.frame', { id: selected, knownRevision: revision });
        if (stopped) return;
        if (state.status === 'frame') {
          revision = state.revision;
          setDisplay({ id: selected, body: state.body, epoch: hostEpoch });
          setNotice(null);
          delay = 1000;
        } else if (state.status === 'unchanged' && revision) {
          setNotice(null);
          delay = 1000;
        } else {
          // An expired grant is recoverable only through revalidating the original ID.
          revision = undefined;
          refreshedAt = 0;
          setDisplay(undefined);
          setNotice('retrying');
        }
      } catch (error) {
        if (stopped) return;
        if ((error as { code?: string })?.code === 'UNKNOWN_METHOD') { stop('unsupported'); return; }
        revision = undefined;
        refreshedAt = 0;
        setDisplay(undefined);
        setNotice('retrying');
        delay = Math.min(4500, Math.round(delay * 1.5));
      } finally {
        if (!stopped && !terminal) timer = setTimeout(poll, delay);
      }
    };
    void poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [agentId, allowed, callRpc, foreground, hostEpoch, hostOnline, locked, selected]);

  const visible = foreground && hostOnline && !notice && display?.id === selected && display.epoch === hostEpoch
    ? display.body : undefined;
  useEffect(() => {
    if (!webReady) return;
    web.current?.postMessage(JSON.stringify({ type: 'setPalette', id: palette.id }));
  }, [palette.id, webEpoch, webReady]);
  useEffect(() => {
    if (!webReady) return;
    web.current?.postMessage(JSON.stringify({ type: 'observeSnapshot', body: visible ?? '' }));
  }, [visible, webEpoch, webReady]);

  const [token,setToken] = useState('');
  const [draft,setDraft] = useState('');
  const [pending,setPending] = useState(false);
  const [activity,setActivity] = useState(0);
  const sequence = useRef(0);
  const generation = useRef(0);
  const available = visible !== undefined;
  useEffect(()=>{
    setToken(''); setPending(false); setDraft('');
    return ()=>{ generation.current++; };
  },[selected,hostEpoch,available]);
  useEffect(()=>{
    if (!token) return;
    return ()=>{ void callRpc('observe.releaseControl',{id:selected,token}).catch(()=>{}); };
  },[token,selected,callRpc]);
  useEffect(()=>{
    if (!token) return;
    const timeout = setTimeout(()=>setToken(''),115000);
    return ()=>clearTimeout(timeout);
  },[token,activity]);
  const edit = async () => {
    if (token) {setToken(''); return;}
    const current = generation.current;
    setPending(true);
    try {
      const res = await callRpc<{token?:string;status:string}>('observe.acquireControl',{id:selected});
      if (current !== generation.current) {
        if (res.token) void callRpc('observe.releaseControl',{id:selected,token:res.token}).catch(()=>{});
        return;
      }
      if (res.token) {sequence.current=0; setToken(res.token);}
      else Alert.alert('暂时无法编辑',res.status==='disabled' ? '在 Mac 上运行 am edit enable，允许所有已配对手机编辑电脑终端。' :
        res.status==='busy' ? '另一台手机正在编辑。' : '原终端已发生变化，请重新进入。');
    } catch { Alert.alert('无法开启编辑','请确认电脑已连接并更新宿主。'); }
    finally { if (current===generation.current) setPending(false); }
  };
  const send = async (key?:string) => {
    if (!token || pending || !available || (!key && !draft.trim())) return;
    const current = generation.current;
    setPending(true);
    try {
      const result = await callRpc<{status:string}>('observe.input',{id:selected,token,sequence:++sequence.current,
        ...(key ? {key} : {text:draft})});
      if (current!==generation.current) return;
      if (result.status!=='ok') throw Error();
      if (!key) setDraft('');
      setActivity(Date.now());
    } catch {
      if (current===generation.current) { setToken(''); Alert.alert('已退出编辑','发送状态未确认，请核对电脑画面。不会自动重发。'); }
    } finally { if (current===generation.current) setPending(false); }
  };

  function move(offset: number) {
    if (!foreground || !hostOnline || index < 0 || visible === undefined || locked) return;
    const next = panes[index + offset];
    if (!next || !allowed.includes(next.id)) return;
    setNotice('connecting');
    setDisplay(undefined);
    setSelected(next.id);
    setWebReady(false);
    setWebEpoch(epoch => epoch + 1); // Do not reuse another pane's scroll position or DOM.
  }

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS==='ios' ? 'padding' : undefined}>
      <View style={styles.topBar}>
        <Pressable testID="observe-close" accessibilityRole="button" accessibilityLabel="退出观察"
          onPress={onClose} style={styles.icon}>
          <AppIcon name="chevronLeft" size={22} color={ui.text} />
        </Pressable>
        <View style={styles.sessionSwitcher}>
          <Text numberOfLines={1} style={styles.topTitle}>{pane?.title ?? '电脑终端'}</Text>
        </View>
        <AgentViewSwitch chat={chat} onChange={agentChatView => void updatePrefs({ agentChatView })} />
        <Pressable disabled={!available || pending} onPress={edit} testID="observe-edit" hitSlop={6}>
          <Text style={[local.badge,{color:ui.accentText,backgroundColor:ui.primarySoft}]}>{token ? '完成' : '编辑'}</Text>
        </Pressable>
      </View>
      <View style={[styles.terminalWrap, { backgroundColor: palette.bg }]} testID="observe-canvas">
        <WebView
          key={webEpoch}
          ref={web}
          testID="observe-frame"
          accessibilityElementsHidden={chat || visible === undefined}
          importantForAccessibility={chat || visible === undefined ? 'no-hide-descendants' : 'auto'}
          source={webSource}
          style={{ flex: 1, backgroundColor: palette.bg }}
          originWhitelist={['about:blank']}
          onShouldStartLoadWithRequest={request => request.url === 'about:blank'}
          {...terminalViewportProps}
          keyboardDisplayRequiresUserAction
          setSupportMultipleWindows={false}
          onLoad={() => setWebReady(true)}
          onContentProcessDidTerminate={() => {
            setWebReady(false);
            setWebEpoch(epoch => epoch + 1);
          }}
          onRenderProcessGone={() => {
            setWebReady(false);
            setWebEpoch(epoch => epoch + 1);
          }}
          onMessage={e => {
            try {
              const msg = JSON.parse(e.nativeEvent.data) as { type?: string; direction?: number };
              if (msg.type === 'ready') setWebReady(true);
              if (msg.type === 'switchSession' && (msg.direction === 1 || msg.direction === -1)) move(msg.direction);
            } catch { /* The observer cannot dispatch any terminal operations. */ }
          }}
        />
        {chat && visible !== undefined && <AgentChat key={selected} frame={visible} agentId={agentId}
          name={name} readOnly move={move} />}
        {visible === undefined && <View style={[local.cover, { backgroundColor: palette.bg }]}
          testID="observe-state">
          <Text style={[local.notice, { color: palette.fg }]}>{notices[locked ?? (revoked ? 'revoked' : !foreground || !hostOnline ? 'offline' : notice ?? 'connecting')]}</Text>
          {(locked === 'disabled' || locked === 'closed') && (
            <Pressable accessibilityRole="button" onPress={() => setLocked(null)} style={local.retry}>
              <Text style={{ color: palette.fg }}>重新验证</Text>
            </Pressable>
          )}
        </View>}
      </View>
      {token && available && <View style={{backgroundColor:ui.surface,padding:10}}>
        <Commands agentId={agentId} text={draft} select={setDraft} />
        <View style={{flexDirection:'row',justifyContent:'space-around'}}>
          {Object.entries({escape:'Esc',tab:'Tab',up:'↑',down:'↓',enter:'回车',interrupt:'中断'}).map(([key,label])=>
            <Pressable key={key} disabled={pending} onPress={()=>send(key)} style={{padding:10}}>
              <Text style={{color:ui.textSecondary}}>{label}</Text></Pressable>)}
        </View>
        <View style={{flexDirection:'row',alignItems:'center',gap:10}}>
          <TextInput style={{flex:1,maxHeight:110,minHeight:44,padding:10,color:ui.text,backgroundColor:ui.surfaceElevated,borderRadius:14}}
            multiline editable={!pending} maxLength={16000} value={draft} onChangeText={setDraft}
            placeholderTextColor={ui.textMuted} placeholder="直接发送到电脑终端" testID="desktop-input" />
          <Pressable disabled={pending || !draft.trim()} onPress={()=>send()} style={{padding:10}}>
            <Text style={{color:ui.accentText}}>发送</Text></Pressable>
        </View>
      </View>}
      {!token && (
        <View style={[local.footer, { backgroundColor: ui.surface, borderColor: ui.border }]}>
          <Pressable testID="observe-prev" accessibilityRole="button" accessibilityLabel="上一个观察会话"
            disabled={index <= 0 || visible === undefined} style={styles.icon} onPress={() => move(-1)}>
            <AppIcon name="chevronLeft" size={22} color={index <= 0 ? ui.textMuted : ui.text} />
          </Pressable>
          <Text style={{ color: ui.textSecondary }} testID="observe-read-only">
            {visible !== undefined && index >= 0 && panes.length>1 ? `${index + 1} / ${panes.length} · 只读观察` : '只读观察'}
          </Text>
          <Pressable testID="observe-next" accessibilityRole="button" accessibilityLabel="下一个观察会话"
            disabled={index === panes.length - 1 || visible === undefined} style={styles.icon} onPress={() => move(1)}>
            <AppIcon name="chevronRight" size={22} color={index === panes.length - 1 ? ui.textMuted : ui.text} />
          </Pressable>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

const local = StyleSheet.create({
  badge: { borderRadius: 12, overflow: 'hidden', marginRight: 7, paddingHorizontal: 9, paddingVertical: 4, fontSize: 12, fontWeight: '700' },
  cover: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 26 },
  notice: { textAlign: 'center', fontSize: 14, lineHeight: 21 },
  retry: { paddingHorizontal: 14, paddingVertical: 12 },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
});
