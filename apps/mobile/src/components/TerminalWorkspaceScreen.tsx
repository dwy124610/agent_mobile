import { terminalChrome, terminalViewportProps } from './terminalChrome';
import { ModelRouteHint } from './ModelRoutingScreen';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  Image,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import Animated from 'react-native-reanimated';
import Svg, { Ellipse, Line, Circle } from 'react-native-svg';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import WebView, { type WebViewMessageEvent, type WebViewProps } from 'react-native-webview';

type TerminalWebViewHandle = { reload: () => void; postMessage: (data: string) => void };
const RNWebView = WebView as unknown as React.ComponentType<
  WebViewProps & { ref?: React.Ref<TerminalWebViewHandle> }
>;
import { trimTerminalReplayPrefix } from '@agent-mobile/protocol';
import type {
  AgentAccountSlot,
  PtyStreamChunk,
  SimulatorDeviceItem,
  TerminalSessionSummary,
} from '@agent-mobile/protocol';
import { enterUp, haptic } from '../motion';
import { EMPTY_PROMPT_QUEUE, useAgentMobileStore } from '../store';
import { useStableSafeAreaInsets, useTerminalKeyboardMotion } from '../layoutHooks';
import { formatReadableSessionTitle } from '../sessionFormat';
import { buildOfflineTerminalHtml } from '../terminalHtml';
import { useAppTheme, type UiColors, resolveTerminalPalette, MONO_FONT, TYPOGRAPHY } from '../theme';
import { AgentChat, AgentViewSwitch } from './AgentChat';
import { Commands } from './Commands';
import { AgentIcon } from './AgentIcon';
import { AppIcon } from './AppIcons';
import { PressableScale, Sheet } from './motion';

const QUICK_VIRTUAL_KEYS: Array<{ label: string; seq: string; highlight?: boolean }> = [
  { label: 'Esc', seq: '\x1b' },
  { label: 'Tab', seq: '\t' },
  { label: '⇧Tab', seq: '\x1b[Z', highlight: true },
  { label: '↑', seq: '\x1b[A' },
  { label: '↓', seq: '\x1b[B' },
  { label: '←', seq: '\x1b[D' },
  { label: '→', seq: '\x1b[C' },
  { label: 'Enter', seq: '\r' },
  { label: 'Ctrl+C', seq: '\x03' },
  { label: 'Ctrl+O', seq: '\x0f' },
];

export function TerminalWorkspaceScreen({
  session,
  onClose,
  onOpenHandoff,
  onOpenSkillExtract,
  onOpenGitDiff,
}: {
  session: TerminalSessionSummary;
  onClose: () => void;
  onOpenHandoff: (session: TerminalSessionSummary) => void;
  onOpenSkillExtract: (session: TerminalSessionSummary) => void;
  onOpenGitDiff: (session: TerminalSessionSummary) => void;
}) {
  const { ui, isDark } = useAppTheme();
  const insets = useStableSafeAreaInsets();
  const keyboardMotion = useTerminalKeyboardMotion(insets.bottom);
  const styles = useMemo(() => createStyles(ui), [ui]);
  const [showTools, setShowTools] = useState(false);
  const nextTool = useRef<(() => void) | null>(null);
  const runTool = () => {
    const action = nextTool.current;
    nextTool.current = null;
    action?.();
  };
  const snapshot = useAgentMobileStore((s) => s.snapshot);
  const hostOnline = useAgentMobileStore(s => s.hostOnline);
  const hostEpoch = useAgentMobileStore(s => s.hostEpoch);
  const [outputReady, setOutputReady] = useState(false);
  const callRpc = useAgentMobileStore((s) => s.callRpc);
  const subscribePty = useAgentMobileStore((s) => s.subscribePtyListener);
  const queuedPrompts = useAgentMobileStore(s => s.queuedPrompts[session.sessionId]) ?? EMPTY_PROMPT_QUEUE;
  const enqueuePrompt = useAgentMobileStore((s) => s.enqueuePromptForSession);
  const removeQueuedPrompt = useAgentMobileStore((s) => s.removeQueuedPrompt);
  const pendingEchoText = useAgentMobileStore((s) => s.pendingEchoText);
  const openSessionWorkspace = useAgentMobileStore((s) => s.openSessionWorkspace);
  const upsertSessionSummary = useAgentMobileStore((s) => s.upsertSessionSummary);
  const simPaneOpen = useAgentMobileStore((s) => s.simPaneOpen);
  const setSimPaneOpen = useAgentMobileStore((s) => s.setSimPaneOpen);
  const simPaneLayout = useAgentMobileStore((s) => s.simPaneLayout);
  const setSimPaneLayout = useAgentMobileStore((s) => s.setSimPaneLayout);
  const simTouchEnabled = useAgentMobileStore((s) => s.simTouchEnabled);
  const setSimTouchEnabled = useAgentMobileStore((s) => s.setSimTouchEnabled);
  const selectedSimDeviceId = useAgentMobileStore((s) => s.selectedSimDeviceId);
  const selectSimDevice = useAgentMobileStore((s) => s.selectSimDevice);
  const latestSimFrame = useAgentMobileStore((s) => s.latestSimFrame);
  const recentSimActions = useAgentMobileStore((s) => s.recentSimActions);

  const terminalTheme = useAgentMobileStore((s) => s.terminalTheme);
  const defaultFontSize = useAgentMobileStore((s) => s.defaultFontSize);

  const webViewRef = useRef<TerminalWebViewHandle>(null);
  const composerInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const measuredDimsRef = useRef<{ cols: number; rows: number } | null>(null);
  const loadFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const webViewReadyRef = useRef(false);
  const pendingChunksRef = useRef<PtyStreamChunk[]>([]);
  const [webEpoch, setWebEpoch] = useState(0);
  const initialReplayRef = useRef(false);
  const earlyChunksRef = useRef<PtyStreamChunk[]>([]);
  const deliveredOffsetRef = useRef<number | undefined>(undefined);
  const [webViewReady, setWebViewReady] = useState(false);
  const [inputText, setInputText] = useState('');
  const [readerMode, setReaderMode] = useState(false);
  const isAgent = session.agentId !== 'shell';
  const { width } = useWindowDimensions();
  const compactHeader = isAgent && width < 440;
  const compactTools = isAgent && width < 375;
  const chat = useAgentMobileStore(s => s.agentChatView) && isAgent;
  const updatePrefs = useAgentMobileStore(s => s.updateUiPrefs);
  const [chatFrame, setChatFrame] = useState('');

  const [showKeys, setShowKeys] = useState(false);
  const [showModel, setShowModel] = useState(false);
  const [rawKeyboardMode, setRawKeyboardMode] = useState(false);
  const [showAccountSwapBar, setShowAccountSwapBar] = useState(false);
  const [marking, setMarking] = useState(false);
  const [mark, setMark] = useState<{ x: number; y: number; w: number; h: number }>();
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const [simCanvasLayout, setSimCanvasLayout] = useState({ w: 180, h: 360 });

  const palette = resolveTerminalPalette(terminalTheme, isDark);
  // Keep a single document for the session. A new HTML source would wipe the scrollback.
  const [webSource] = useState(() => ({ html: buildOfflineTerminalHtml(palette, defaultFontSize) }));

  const agentProfile = snapshot?.agents.find((a) => a.id === session.agentId);
  const slashChips =
    agentProfile?.quickSlashCommands ??
    (session.agentId === 'shell' ? ['git status', 'ls -la', 'clear'] : ['/model', '/compact', '/clear']);

  const allActiveSessions = (snapshot?.sessions ?? []).filter((s) => s.status !== 'exited');
  const currentIdx = allActiveSessions.findIndex((s) => s.sessionId === session.sessionId);

  const sameAgentAccounts = (snapshot?.accounts ?? []).filter((a) => a.agentId === session.agentId);
  const boundAccount =
    sameAgentAccounts.find((a) => a.slotId === session.pinnedAccountSlotId) ??
    sameAgentAccounts.find((a) => a.isDefaultActive);

  const simulators = snapshot?.simulators ?? [];
  const activeSim: SimulatorDeviceItem | undefined =
    simulators.find((d) => d.deviceId === selectedSimDeviceId) ?? simulators[0];

  const postToTerminal = (payload: Record<string, unknown>) => {
    webViewRef.current?.postMessage(JSON.stringify(payload));
  };

  const queueTerminalChunk = (chunk: PtyStreamChunk) => {
    if (!webViewReadyRef.current) {
      pendingChunksRef.current.push(chunk);
      return;
    }
    postTerminalChunk(chunk);
  };
  const postTerminalChunk = (chunk: PtyStreamChunk) => {
    const last = deliveredOffsetRef.current;
    if (last !== undefined && !chunk.isSnapshotReset && chunk.endOffset <= last) return;
    if (last !== undefined && !chunk.isSnapshotReset && chunk.startOffset < last) {
      // Duplicate replay overlap must not be decoded twice. Retain only new bytes.
      chunk = { ...chunk, startOffset: last, dataBase64: trimTerminalReplayPrefix(chunk.dataBase64, last - chunk.startOffset) };
    }
    if (last !== undefined && !chunk.isSnapshotReset && chunk.startOffset > last && chunk.dataBase64) {
      // A reconnect response and live frames may race. Wait for a fresh replay
      // rather than feeding a broken escape or UTF-8 continuation to the screen.
      webViewReadyRef.current = false;
      setWebViewReady(false);
      setWebEpoch(epoch => epoch + 1);
      return;
    }
    deliveredOffsetRef.current = chunk.endOffset;
    postToTerminal({
      type: 'ptyChunk',
      isSnapshotReset: chunk.isSnapshotReset,
      dataBase64: chunk.dataBase64,
      endOffset: chunk.endOffset,
    });
  };

  useEffect(() => {
    let disposed = false;
    pendingChunksRef.current = [];
    earlyChunksRef.current = [];
    initialReplayRef.current = false;
    deliveredOffsetRef.current = undefined;

    const unsub = subscribePty(session.sessionId, (chunk: PtyStreamChunk) => {
      if (disposed) return;
      if (!initialReplayRef.current) earlyChunksRef.current.push(chunk);
      else queueTerminalChunk(chunk);
    });

    return () => { disposed = true; unsub(); };
  }, [session.sessionId, webEpoch]);

  useEffect(() => {
    setOutputReady(false);
    initialReplayRef.current = false;
    earlyChunksRef.current = [];
    if (!hostOnline) return;
    let disposed = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    async function attach(attempt = 0) {
      try {
        const dims = measuredDimsRef.current;
        const { replayChunk } = await callRpc<{ replayChunk: PtyStreamChunk }>('pty.attach', {
          sessionId: session.sessionId, lastKnownOffset: deliveredOffsetRef.current,
          cols: dims?.cols, rows: dims?.rows,
        });
        if (disposed || !replayChunk) return;
        queueTerminalChunk(replayChunk);
        initialReplayRef.current = true;
        const waiting = earlyChunksRef.current;
        earlyChunksRef.current = [];
        for (const chunk of waiting) queueTerminalChunk(chunk);
        setOutputReady(true);
      } catch {
        if (!disposed && attempt < 2) retry = setTimeout(() => { void attach(attempt + 1); }, 650 * (attempt + 1));
      }
    }
    void attach();
    return () => { disposed = true; clearTimeout(retry); };
  }, [session.sessionId, webEpoch, hostOnline, hostEpoch, callRpc]);

  useEffect(() => {
    webViewReadyRef.current = webViewReady;
    if (!webViewReady) return;
    const queued = pendingChunksRef.current;
    pendingChunksRef.current = [];
    for (const chunk of queued) postTerminalChunk(chunk);
  }, [webViewReady, webEpoch]);

  useEffect(() => {
    return () => {
      if (loadFallbackTimerRef.current) clearTimeout(loadFallbackTimerRef.current);
    };
  }, []);

  useEffect(() => {
    let prev = AppState.currentState;
    const timers: Array<ReturnType<typeof setTimeout>> = [];
    const sub = AppState.addEventListener('change', (next) => {
      if (prev !== 'active' && next === 'active' && webViewReady) {
        postToTerminal({ type: 'resyncViewport' });
        timers.push(setTimeout(() => postToTerminal({ type: 'resyncViewport' }), 200));
      }
      prev = next;
    });
    return () => {
      sub.remove();
      timers.forEach((t) => clearTimeout(t));
    };
  }, [webViewReady]);

  useEffect(() => {
    if (webViewReady) postToTerminal({ type: 'setPalette', id: palette.id });
  }, [webViewReady, palette.id]);

  useEffect(() => {
    if (!webViewReady) return;
    postToTerminal({ type: 'setChat', enabled: chat });
    // Keep the last sampled frame until the terminal publishes its next paint.
  }, [webViewReady, chat, webEpoch]);

  const changeView = (agentChatView: boolean) => {
    if (readerMode) {
      setReaderMode(false);
      postToTerminal({ type: 'setReaderMode', enabled: false });
    }
    if (rawKeyboardMode) {
      setRawKeyboardMode(false);
      postToTerminal({ type: 'setRawKeyboard', enabled: false });
    }
    setShowAccountSwapBar(false);
    setShowKeys(false);
    void updatePrefs({ agentChatView });
  };
  const move = (direction: -1 | 1) => {
    const next = currentIdx >= 0 ? allActiveSessions[currentIdx + direction] : undefined;
    if (next) {
      Keyboard.dismiss();
      openSessionWorkspace(next.sessionId);
    }
  };
  const agentName = session.agentId === 'codex' ? 'Codex' : agentProfile?.displayName ?? session.agentId;
  const modelCommand = slashChips.find(cmd => cmd === '/model' || cmd === '/models');
  const stageCommand = (command: string) => {

    setShowModel(false);
    if (inputText.trim() && inputText !== command) {
      Alert.alert('替换草稿？', '将当前输入替换为 ' + command + '，点击发送后执行。', [
        { text: '取消', style: 'cancel' },
        { text: '替换', onPress: () => setInputText(command) },
      ]);
    } else setInputText(command);
  };
  const keysEnabled = hostOnline && outputReady && session.status !== 'exited';
  const handleSendText = (forceNow = false) => {
    if (!keysEnabled) return;
    const trimmed = inputText;
    if (!trimmed.trim()) return;
    haptic.light();

    if (session.status === 'working' && !forceNow && session.agentId !== 'shell') {
      enqueuePrompt(session.sessionId, trimmed);
      setInputText('');
      return;
    }

    setInputText('');
    if (chat && modelCommand && trimmed.trim() === modelCommand) {
      Keyboard.dismiss();
      setShowKeys(true);
    }
    void callRpc('pty.input', {
      sessionId: session.sessionId,
      text: trimmed,
      submit: true,
      bracketedPaste: true,
    }).catch((err) => {
      Alert.alert('发送失败', err instanceof Error ? err.message : '');
    });
  };

  const handleSendRawKey = (seq: string) => {
    if (!hostOnline) return;
    callRpc('pty.key', { sessionId: session.sessionId, sequence: seq }).catch(() => {});
  };

  const handleUploadFileToPath = async () => {
    try {
      const picked = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
      if (picked.canceled || !picked.assets?.[0]) return;
      const asset = picked.assets[0];
      const file = new File(asset.uri);
      if (file.size > 800 * 1024) throw new Error('单帧附件上限 800 KiB，请先缩小图片');
      const b64 = await file.base64();
      const res = await callRpc<{ promptRef: string }>('file.upload', {
        sessionId: session.sessionId,
        fileName: asset.name || 'upload.png',
        dataBase64: b64,
      });
      setInputText((prev) => `${prev ? `${prev} ` : ''}${res.promptRef} `);
    } catch (err) {
      Alert.alert('文件加密投递失败', err instanceof Error ? err.message : '');
    }
  };

  useEffect(() => {
    setMark(undefined);
    setMarking(false);
    touchStart.current = null;
  }, [selectedSimDeviceId, simPaneOpen]);

  const handleSimCaptureToInput = async () => {
    if (!activeSim) return;
    try {
      const res = await callRpc<{ promptSnippet: string }>('sim.captureToSession', {
        deviceId: activeSim.deviceId,
        platform: activeSim.platform,
        sessionId: session.sessionId,
        highlightNormRect: mark,
      });
      setMark(undefined);
      setMarking(false);
      setInputText((prev) => `${prev ? `${prev}\n` : ''}${res.promptSnippet}`);
    } catch (err) {
      Alert.alert('模拟器截帧失败', err instanceof Error ? err.message : '');
    }
  };

  const handleMidSessionAccountSwap = async (slot: AgentAccountSlot) => {
    setShowAccountSwapBar(false);
    try {
      const res = await callRpc<{ newSession: TerminalSessionSummary }>(
        'account.switchSessionAccount',
        {
          sessionId: session.sessionId,
          targetSlotId: slot.slotId,
        },
      );
      upsertSessionSummary(res.newSession);
      openSessionWorkspace(res.newSession.sessionId);
    } catch (err) {
      Alert.alert('热切账号失败', err instanceof Error ? err.message : '');
    }
  };

  const latestOverlay = recentSimActions.find((action) => action.deviceId === selectedSimDeviceId);
  // resizeMode=contain leaves letterboxing. Normalize touches against the image itself.
  const ratio = latestSimFrame ? latestSimFrame.width / latestSimFrame.height : 1 / 2;
  const imageW = Math.min(simCanvasLayout.w, simCanvasLayout.h * ratio);
  const imageH = imageW / ratio;
  const offsetX = (simCanvasLayout.w - imageW) / 2;
  const offsetY = (simCanvasLayout.h - imageH) / 2;
  const position = (e: { locationX: number; locationY: number }) => ({
    x: (e.locationX - offsetX) / imageW, y: (e.locationY - offsetY) / imageH,
  });
  const clamped = (v: number) => Math.min(1, Math.max(0, v));
  const updateMark = (end: { x: number; y: number }) => {
    const start = touchStart.current;
    if (!start) return;
    const x = clamped(end.x), y = clamped(end.y);
    setMark({ x: Math.min(start.x, x), y: Math.min(start.y, y), w: Math.abs(x - start.x), h: Math.abs(y - start.y) });
  };

  const renderSimulatorDock = () => {
    if (!simPaneOpen) return null;
    const isPip = simPaneLayout === 'pip';

    return (
      <View style={isPip ? styles.simPipContainer : styles.simSplitContainer}>
        <View style={styles.simHeaderBar}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }}>
            <View style={styles.rowCenter}>
              {simulators.length === 0 ? (
                <Text style={{ color: ui.textMuted, fontSize: 13 }}>未检测到模拟器</Text>
              ) : (
                simulators.map((dev) => (
                  <PressableScale
                    key={dev.deviceId}
                    style={[
                      styles.simDevPill,
                      activeSim?.deviceId === dev.deviceId && styles.simDevPillActive,
                    ]}
                    onPress={() => {
                      selectSimDevice(dev.deviceId);
                      if (dev.state !== 'booted') {
                        callRpc('sim.bootDevice', {
                          deviceId: dev.deviceId,
                          platform: dev.platform,
                        }).catch(() => {});
                      }
                    }}
                  >
                    <Text style={styles.simDevText}>
                      {dev.state === 'booted' ? '● ' : '○ '}
                      {dev.name}
                    </Text>
                  </PressableScale>
                ))
              )}
            </View>
          </ScrollView>

          <View style={styles.rowCenter}>
            <PressableScale
              style={[styles.simToolBtn, simTouchEnabled && { backgroundColor: ui.primarySoft }]}
              onPress={() => { setMarking(false); setMark(undefined); setSimTouchEnabled(!simTouchEnabled); }}
            >
              <Text style={styles.simToolText}>触控</Text>
            </PressableScale>
            <PressableScale style={[styles.simToolBtn, marking && { backgroundColor: ui.primarySoft }]}
              onPress={() => { setSimTouchEnabled(false); setMark(undefined); setMarking(!marking); }}>
              <Text style={styles.simToolText}>圈选</Text>
            </PressableScale>
            <PressableScale style={styles.simToolBtn} onPress={handleSimCaptureToInput}>
              <Text style={styles.simToolText}>截帧</Text>
            </PressableScale>
            <PressableScale
              style={styles.simToolBtn}
              onPress={() => setSimPaneLayout(isPip ? 'split' : 'pip')}
            >
              <Text style={styles.simToolText}>{isPip ? '分屏' : '小窗'}</Text>
            </PressableScale>
          </View>
        </View>

        <View
          style={styles.simScreenArea}
          onLayout={(e) =>
            setSimCanvasLayout({
              w: Math.max(80, e.nativeEvent.layout.width),
              h: Math.max(120, e.nativeEvent.layout.height),
            })
          }
          onStartShouldSetResponder={() => (marking || simTouchEnabled) && !!activeSim && !!latestSimFrame}
          onResponderGrant={(e) => {
            const p = position(e.nativeEvent);
            touchStart.current = p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1 ? p : null;
          }}
          onResponderMove={(e) => { if (marking) updateMark(position(e.nativeEvent)); }}
          onResponderRelease={(e) => {
            const start = touchStart.current;
            if (!activeSim || !start) return;
            const end = position(e.nativeEvent);
            if (marking) updateMark(end);
            else if (simTouchEnabled) {
              const swipe = Math.hypot((end.x - start.x) * imageW, (end.y - start.y) * imageH) > 8;
              callRpc('sim.interact', {
                deviceId: activeSim.deviceId, platform: activeSim.platform,
                kind: swipe ? 'swipe' : 'tap', normX: start.x, normY: start.y,
                endNormX: clamped(end.x), endNormY: clamped(end.y),
              }).catch((err) => Alert.alert('触控失败', err.message));
            }
            touchStart.current = null;
          }}
        >
          {latestSimFrame ? (
            <Image
              source={{ uri: `data:${latestSimFrame.mimeType};base64,${latestSimFrame.imageBase64}` }}
              style={styles.simImage}
              resizeMode="contain"
            />
          ) : (
            <View style={styles.simPlaceholder}>
              <Text style={{ color: ui.textMuted, fontSize: 12 }}>
                {activeSim
                  ? activeSim.state === 'booted'
                    ? '正在载入画面'
                    : `点击上方 ${activeSim.name} 远程启动模拟器`
                  : '暂无可用模拟器'}
              </Text>
            </View>
          )}

          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <Svg width="100%" height="100%">
              {mark && <Ellipse cx={offsetX + (mark.x + mark.w / 2) * imageW}
                cy={offsetY + (mark.y + mark.h / 2) * imageH} rx={mark.w * imageW / 2}
                ry={mark.h * imageH / 2} stroke="#ff4136" strokeWidth={2} fill="none" />}
              {latestOverlay?.kind === 'swipe' && <>
                <Line x1={offsetX + (latestOverlay.normX ?? 0) * imageW} y1={offsetY + (latestOverlay.normY ?? 0) * imageH}
                  x2={offsetX + (latestOverlay.endNormX ?? 0) * imageW} y2={offsetY + (latestOverlay.endNormY ?? 0) * imageH}
                  stroke="#60A5FA" strokeWidth={3} />
                <Circle cx={offsetX + (latestOverlay.endNormX ?? 0) * imageW}
                  cy={offsetY + (latestOverlay.endNormY ?? 0) * imageH} r={4} fill="#60A5FA" />
              </>}
            </Svg>
          </View>
          {/* AI 操控模拟器的实时点击涟漪圆环与底部轨迹字幕（对标 Orca orca-emulator） */}
          {latestOverlay && latestOverlay.normX !== undefined && latestOverlay.normY !== undefined && (
            <View
              pointerEvents="none"
              style={[
                styles.aiTapRipple,
                {
                  left: offsetX + latestOverlay.normX * imageW - 16,
                  top: offsetY + latestOverlay.normY * imageH - 16,
                },
              ]}
            />
          )}
          {latestOverlay && (
            <View pointerEvents="none" style={styles.aiActionCaption}>
              <Text style={styles.aiActionCaptionText} numberOfLines={1}>
                {latestOverlay.caption}
              </Text>
            </View>
          )}
        </View>
      </View>
    );
  };

  const queued = session.status === 'working' && isAgent;
  const input = <TextInput
    ref={composerInputRef} onFocus={keyboardMotion.onComposerFocus} testID="terminal-input"
    style={chat ? styles.chatInput : styles.composerInput} value={inputText} onChangeText={setInputText}
    placeholder={queued ? '输入下一条指令' : chat ? '发消息给 ' + agentName + '，/ 使用命令' : '输入指令'}
    placeholderTextColor={ui.textMuted} multiline maxLength={32000}
  />;
  const showNavigation = session.status === 'waiting_input' && !session.pendingApproval;
  const hasPrevious = currentIdx > 0;
  const hasNext = currentIdx >= 0 && currentIdx + 1 < allActiveSessions.length;
  const tools = [
    ...(compactHeader && hasPrevious ? [{ label: '上一个会话', action: () => move(-1) }] : []),
    ...(compactHeader && hasNext ? [{ label: '下一个会话', action: () => move(1) }] : []),
    ...(compactTools ? [{ label: simPaneOpen ? '收起模拟器' : '模拟器', action: () => setSimPaneOpen(!simPaneOpen) }] : []),
    ...(session.agentId === 'shell' ? [] : [{ label: '转移会话', action: () => onOpenHandoff(session) }]),
    { label: '提取技能', action: () => onOpenSkillExtract(session) },
    { label: '查看代码变更', action: () => onOpenGitDiff(session) },
    ...(chat ? [] : [{ label: readerMode ? '返回终端视图' : '阅读模式', action: () => {
      setReaderMode(!readerMode);
      postToTerminal({ type: 'setReaderMode', enabled: !readerMode });
    } },
    { label: rawKeyboardMode ? '关闭键盘直通' : '键盘直通', action: () => {
      setRawKeyboardMode(!rawKeyboardMode);
      postToTerminal({ type: 'setRawKeyboard', enabled: !rawKeyboardMode });
    } }]),
  ];

  const displayTitle = formatReadableSessionTitle(
    session.title,
    session.cwd,
    agentProfile?.shortLabel ?? (session.agentId === 'shell' ? 'Shell' : undefined),
  );

  return (
    <Animated.View style={[styles.root, keyboardMotion.layout]}>
      <View style={styles.topBar}>
        <PressableScale
          accessibilityLabel="返回列表"
          style={styles.icon}
          onPress={() => {
            Keyboard.dismiss();
            onClose();
          }}
        >
          <AppIcon name="chevronLeft" color={ui.text} size={22} />
        </PressableScale>
        <Pressable accessible={false} style={styles.sessionSwitcher} onPress={Keyboard.dismiss}>
          {!compactHeader && hasPrevious && <PressableScale accessibilityLabel="上一个会话" style={styles.icon}
            onPress={() => openSessionWorkspace(allActiveSessions[currentIdx - 1]!.sessionId)}>
            <AppIcon name="chevronLeft" color={ui.textMuted} />
          </PressableScale>}
          <Text style={styles.topTitle} numberOfLines={1}>{displayTitle}</Text>
          {!compactHeader && hasNext &&
            <PressableScale accessibilityLabel="下一个会话" style={styles.icon}
              onPress={() => openSessionWorkspace(allActiveSessions[currentIdx + 1]!.sessionId)}>
              <AppIcon name="chevronRight" color={ui.textMuted} />
            </PressableScale>}
        </Pressable>
        {isAgent && <AgentViewSwitch chat={chat} onChange={changeView} />}
        {!compactTools && <PressableScale accessibilityLabel="模拟器" style={styles.icon} onPress={() => { Keyboard.dismiss(); setSimPaneOpen(!simPaneOpen); }}>
          <AppIcon name="phone" color={simPaneOpen ? ui.accentText : ui.textSecondary} size={21} />
        </PressableScale>}
        <PressableScale accessibilityLabel="更多操作" style={styles.icon} onPress={() => { Keyboard.dismiss(); setShowTools(true); }}>
          <AppIcon name="more" color={ui.text} size={23} />
        </PressableScale>
      </View>
      {!chat && isAgent && session.modelLaunch && (
        <View style={{ paddingHorizontal: 12 }}>
          <ModelRouteHint agentId={session.agentId} model={session.modelLaunch} compact />
        </View>
      )}
      <Sheet
        variant="bottom"
        visible={showTools}
        onClose={() => setShowTools(false)}
        onDismiss={runTool}
        contentStyle={[styles.tools, { paddingBottom: Math.max(insets.bottom, 12) }]}
      >
        <ScrollView>
          {tools.map(tool => (
            <PressableScale
              key={tool.label}
              style={styles.tool}
              scaleTo={0.98}
              onPress={() => {
                nextTool.current = tool.action;
                setShowTools(false);
                if (Platform.OS !== 'ios') requestAnimationFrame(runTool);
              }}
            >
              <Text style={[TYPOGRAPHY.body, { color: ui.text }]}>{tool.label}</Text>
            </PressableScale>
          ))}
          <PressableScale style={styles.tool} scaleTo={0.98} onPress={() => setShowTools(false)}>
            <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.accentText }]}>取消</Text>
          </PressableScale>
        </ScrollView>
      </Sheet>

      {/* 第 2 层（分屏态）：贴靠在终端上方的远程手机模拟器面板 */}
      {simPaneOpen && simPaneLayout === 'split' && renderSimulatorDock()}

      {(!hostOnline || !outputReady) && <Text testID="terminal-connection-state"
        style={{ ...TYPOGRAPHY.caption, color: ui.textSecondary, paddingHorizontal: 12, paddingBottom: 4 }}>
        {hostOnline ? '正在恢复终端输出…' : '连接中断 · 保留上次画面，恢复后继续'}
      </Text>}

      {/* 第 3 层：高保真离线 TrueColor 终端 TUI 主视口 */}
      <View style={[styles.terminalWrap, { backgroundColor: palette.bg }]}>
        <RNWebView
          key={webEpoch}
          ref={webViewRef}
          testID="terminal-detail"
          accessibilityElementsHidden={chat}
          importantForAccessibility={chat ? 'no-hide-descendants' : 'auto'}
          originWhitelist={['*']}
          source={webSource}
          style={{ flex: 1, backgroundColor: palette.bg }}
          {...terminalViewportProps}
          keyboardDisplayRequiresUserAction={false}
          onLoadStart={() => {
            if (loadFallbackTimerRef.current) clearTimeout(loadFallbackTimerRef.current);
            measuredDimsRef.current = null;
            setWebViewReady(false);
          }}
          onLoad={() => {
            if (loadFallbackTimerRef.current) clearTimeout(loadFallbackTimerRef.current);
            loadFallbackTimerRef.current = setTimeout(() => setWebViewReady(true), 120);
          }}
          onContentProcessDidTerminate={() => {
            if (loadFallbackTimerRef.current) clearTimeout(loadFallbackTimerRef.current);
            measuredDimsRef.current = null;
            webViewReadyRef.current = false;
            setWebViewReady(false);
            setWebEpoch(epoch => epoch + 1);
          }}
          onRenderProcessGone={() => {
            if (loadFallbackTimerRef.current) clearTimeout(loadFallbackTimerRef.current);
            measuredDimsRef.current = null;
            webViewReadyRef.current = false;
            setWebViewReady(false);
            setWebEpoch(epoch => epoch + 1);
          }}
          onMessage={(ev: WebViewMessageEvent) => {
            try {
              const msg = JSON.parse(ev.nativeEvent.data) as {
                type: string;
                cols?: number;
                rows?: number;
                body?: string;
                ackOffset?: number;
                sequence?: string;
                direction?: -1 | 1;
              };
              if (msg.type === 'ready' && msg.cols && msg.rows) {
                if (loadFallbackTimerRef.current) clearTimeout(loadFallbackTimerRef.current);
                measuredDimsRef.current = { cols: msg.cols, rows: msg.rows };
                setWebViewReady(true);
                if (msg.cols !== session.cols || msg.rows !== session.rows) {
                  callRpc('pty.resize', {
                    sessionId: session.sessionId,
                    cols: msg.cols,
                    rows: msg.rows,
                  }).catch(() => {});
                }
              } else if (msg.type === 'switchSession' && (msg.direction === 1 || msg.direction === -1)) {
                move(msg.direction);
              } else if (msg.type === 'chatFrame' && chat && typeof msg.body === 'string') {
                setChatFrame(msg.body);
              } else if (msg.type === 'tapViewport') {
                composerInputRef.current?.blur();
                Keyboard.dismiss();
              } else if (msg.type === 'resize' && msg.cols && msg.rows) {
                measuredDimsRef.current = { cols: msg.cols, rows: msg.rows };
                callRpc('pty.resize', {
                  sessionId: session.sessionId,
                  cols: msg.cols,
                  rows: msg.rows,
                }).catch(() => {});
              } else if (msg.type === 'ack' && typeof msg.ackOffset === 'number') {
                callRpc('pty.ack', {
                  sessionId: session.sessionId,
                  ackOffset: msg.ackOffset,
                }).catch(() => {});
              } else if (msg.type === 'rawKey' && msg.sequence) {
                handleSendRawKey(msg.sequence);
              }
            } catch {
              // ignore
            }
          }}
        />
        {chat && <AgentChat frame={chatFrame} name={agentName} agentId={session.agentId} move={move} />}
        {/* 悬浮画中画态（PiP）模拟器小窗 */}
        {simPaneOpen && simPaneLayout === 'pip' && renderSimulatorDock()}
      </View>

      {/* 动态审批大按钮条（当 TUI 卡在权限确认框时自动展开） */}
      {session.status === 'waiting_input' && session.pendingApproval && (
        <Animated.View entering={enterUp(0)} style={styles.approvalBar}>
          <Text style={styles.approvalSummary} numberOfLines={1}>
            待确认 · {session.pendingApproval.summary}
          </Text>
          <View style={styles.rowCenter}>
            {session.pendingApproval.quickActions.map((act) => (
              <PressableScale
                key={act.label}
                style={[
                  styles.approvalBtn,
                  act.style === 'primary'
                    ? { backgroundColor: ui.success }
                    : act.style === 'danger'
                      ? { backgroundColor: ui.danger }
                      : { backgroundColor: ui.surfaceElevated },
                ]}
                disabled={!keysEnabled}
                onPress={() => handleSendRawKey(act.keysToSend)}
              >
                <Text style={[styles.approvalBtnText, { color: act.style === 'primary' || act.style === 'danger' ? (ui.isDark ? ui.bg : ui.onPrimary) : ui.text }]}>{act.label}</Text>
              </PressableScale>
            ))}
          </View>
        </Animated.View>
      )}

      {/* 运行中待发指令队列条（Queue）与弱网预测回显胶囊 */}
      {(queuedPrompts.length > 0 || pendingEchoText) && (
        <ScrollView style={styles.queueStrip} contentContainerStyle={{ gap: 4 }} keyboardShouldPersistTaps="handled">
          {pendingEchoText && (
            <Text style={styles.echoPill} numberOfLines={1}>
              发送中 · {pendingEchoText}
            </Text>
          )}
          {queuedPrompts.map((q, idx) => (
            <PressableScale
              key={`${idx}_${q}`}
              style={styles.queueChip}
              onPress={() => removeQueuedPrompt(session.sessionId, idx)}
            >
              <Text style={styles.queueChipText} numberOfLines={1}>
                排队 {idx + 1} · {q} ✕
              </Text>
            </PressableScale>
          ))}
        </ScrollView>
      )}

      {/* Orca 式会话中途免重登账号热切微条 */}
      {showAccountSwapBar && sameAgentAccounts.length > 0 && (
        <View style={styles.swapAccountBar}>
          <Text style={{ color: ui.textMuted, fontSize: 13 }}>切换账号</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            <View style={styles.rowCenter}>
              {sameAgentAccounts.map((slot) => (
                <PressableScale
                  key={slot.slotId}
                  style={styles.swapSlotChip}
                  onPress={() => handleMidSessionAccountSwap(slot)}
                >
                  <Text style={{ color: ui.text, fontSize: 13, fontWeight: '600' }}>
                    {slot.label} (已用 {slot.quotaWindows[0] ? slot.quotaWindows[0].usedPercent + '%' : '暂无数据'})
                  </Text>
                </PressableScale>
              ))}
            </View>
          </ScrollView>
        </View>
      )}

      {/* 第 4 层：账号额度微胶囊 + 虚拟快捷键 & 斜杠命令横滑栏 */}
      {(!chat || showKeys || showNavigation) && <View style={styles.shortcutStrip}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <View style={styles.rowCenter}>
            {boundAccount && (
              <PressableScale
                style={[
                  styles.quotaMiniChip,
                  (boundAccount.quotaWindows[0]?.usedPercent ?? 0) >= 80 && {
                    borderColor: ui.warning,
                  },
                ]}
                onPress={() => setShowAccountSwapBar(!showAccountSwapBar)}
              >
                <Text style={styles.quotaMiniText}>
                  {boundAccount.label.slice(0, 6)} · {boundAccount.quotaWindows[0] ? boundAccount.quotaWindows[0].usedPercent + '%' : '暂无数据'}
                </Text>
              </PressableScale>
            )}

            {(chat ? [
              { label: '上一项', seq: '\x1b[A' }, { label: '下一项', seq: '\x1b[B' },
              { label: '确认', seq: '\r', highlight: true }, { label: '取消', seq: '\x1b' },
              { label: 'Tab', seq: '\t' },
            ] : QUICK_VIRTUAL_KEYS).map((k) => (
              <PressableScale
                key={k.label}
                haptic="selection"
                style={[styles.vKey, k.highlight && styles.vKeyHighlight]}
                disabled={!keysEnabled}
                onPress={() => handleSendRawKey(k.seq)}
              >
                <Text style={styles.vKeyText}>{k.label}</Text>
              </PressableScale>
            ))}

            {!chat && slashChips.map((cmd) => (
              <PressableScale
                key={cmd}
                style={styles.slashChip}
                onPress={() =>
                  callRpc('pty.input', {
                    sessionId: session.sessionId,
                    text: cmd,
                    submit: true,
                    bracketedPaste: false,
                  }).catch(() => {})
                }
              >
                <Text style={styles.slashChipText}>{cmd}</Text>
              </PressableScale>
            ))}
          </View>
        </ScrollView>
      </View>}

      {chat && <Sheet variant="bottom" visible={showModel} onClose={() => setShowModel(false)}
        contentStyle={[styles.tools, { paddingBottom: Math.max(insets.bottom, 12) }]}>
        <Text style={[TYPOGRAPHY.cardTitle, { color: ui.text, paddingVertical: 10 }]}>{agentName} · 模型</Text>
        <ModelRouteHint agentId={session.agentId} model={session.modelLaunch} />
        {modelCommand && <PressableScale style={styles.tool} accessibilityRole="button"
          onPress={() => stageCommand(modelCommand)}>
          <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.accentText }]}>填入 {modelCommand}，发送后选择模型</Text>
        </PressableScale>}
        <PressableScale style={styles.tool} onPress={() => setShowModel(false)}>
          <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.textSecondary }]}>关闭</Text>
        </PressableScale>
      </Sheet>}

      <Animated.View testID="terminal-composer" style={[chat ? styles.chatFooter : styles.composerBar, keyboardMotion.composer]}>
        {isAgent && <Commands sessionId={session.sessionId} agentId={session.agentId} text={inputText} select={setInputText} />}
        <View style={chat ? styles.chatCard : { minHeight: 44 }}>
          {chat && input}
          <View style={chat ? styles.chatButtons : [styles.inline,{flex:undefined}]}>
            <PressableScale accessibilityLabel="添加文件" style={chat ? styles.icon : styles.attachBtn} onPress={handleUploadFileToPath}>
              <AppIcon name="plus" color={ui.text} size={21} />
            </PressableScale>
            {chat ? <>
              {isAgent && <PressableScale accessibilityLabel="快捷指令" style={styles.icon}
                onPress={() => { stageCommand('/'); composerInputRef.current?.focus(); }}>
                <Text style={{ fontSize: 21, color: ui.textSecondary }}>/</Text>
              </PressableScale>}
              <PressableScale accessibilityLabel="终端按键" style={styles.icon} accessibilityState={{ expanded: showKeys || showNavigation }}
                onPress={() => { if (showNavigation) Keyboard.dismiss(); else setShowKeys(!showKeys); }}>
                <AppIcon name="terminal" size={19} color={showKeys || showNavigation ? ui.accentText : ui.textSecondary} />
              </PressableScale>
              <PressableScale accessibilityLabel="查看模型路由" accessibilityRole="button" style={styles.model}
                onPress={() => { Keyboard.dismiss(); setShowModel(true); }}>
                <AgentIcon id={session.agentId} size={17} />
                <Text numberOfLines={1} style={{ color: ui.textSecondary, fontSize: 13, flexShrink: 1 }}>
                  {session.modelLaunch?.confirmed?.id ?? session.modelLaunch?.selected ?? session.modelLaunch?.configured ?? agentName}
                </Text>
                <AppIcon name="chevronDown" size={14} color={ui.textMuted} />
              </PressableScale>
            </> : input}
            <PressableScale accessibilityRole="button" accessibilityLabel={queued ? '排队' : '发送'}
              style={[chat ? styles.chatSend : styles.sendBtn, (!inputText.trim() || !keysEnabled) && { opacity: 0.4 }]}
              disabled={!inputText.trim() || !keysEnabled}
              onPress={() => handleSendText(false)} onLongPress={() => handleSendText(true)}>
              <Text style={chat ? [styles.arrow, queued && { fontSize: 13 }] : styles.sendText}>
                {queued ? '排队' : chat ? '↑' : '发送'}
              </Text>
            </PressableScale>
          </View>
        </View>
        {chat && <View style={styles.context}>
          <AppIcon name="folder" size={14} color={ui.textMuted} />
          <Text numberOfLines={1} style={styles.contextText}>{session.cwd.split('/').filter(Boolean).pop() || '/'}</Text>
          {!!session.gitBranch && <>
            <AppIcon name="branch" size={14} color={ui.textMuted} />
            <Text numberOfLines={1} style={styles.contextText}>{session.gitBranch}</Text>
          </>}
          <Text style={{
            marginLeft: 'auto',
            color:
              session.status === 'waiting_input'
                ? ui.warning
                : session.status === 'exited' && session.exitCode
                  ? ui.danger
                  : session.status === 'working'
                    ? ui.accentText
                    : ui.textMuted,
            fontSize: 12,
            fontWeight: session.status === 'waiting_input' || (session.status === 'exited' && session.exitCode) ? '700' : '500',
          }}>
            {session.status === 'waiting_input'
              ? '待审核'
              : session.status === 'exited' && session.exitCode
                ? `异常 · 退出码 ${session.exitCode}`
                : ({ working: '执行中', idle: '就绪', exited: '已结束' }[session.status])}
          </Text>
        </View>}
      </Animated.View>
    </Animated.View>
  );
}

const createStyles = (ui: UiColors) => StyleSheet.create({
  ...terminalChrome(ui),
  tools: { maxHeight: '82%', backgroundColor: ui.surface, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 20, paddingTop: 4 },
  tool: { minHeight: 52, paddingVertical: 10, justifyContent: 'center', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderColor: ui.border },

  // 内嵌手机模拟器样式（上下分屏 & 悬浮小窗）
  simSplitContainer: {
    height: 250,
    backgroundColor: ui.codeBg,
    borderBottomWidth: 1,
    borderBottomColor: ui.border,
  },
  simPipContainer: {
    position: 'absolute',
    right: 10,
    top: 10,
    width: 235,
    height: 290,
    backgroundColor: ui.codeBg,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: ui.primary,
    overflow: 'hidden',
    zIndex: 30,
  },
  simHeaderBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 5,
    backgroundColor: ui.surface,
    borderBottomWidth: 1,
    borderBottomColor: ui.border,
    gap: 6,
  },
  simDevPill: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: ui.bg,
  },
  simDevPillActive: { backgroundColor: ui.primarySoft },
  simDevText: { color: ui.text, fontSize: 13, fontWeight: '600' },
  simToolBtn: {
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: ui.surfaceElevated,
  },
  simToolText: { color: ui.text, fontSize: 13, fontWeight: '700' },
  simScreenArea: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  simImage: { width: '100%', height: '100%' },
  simPlaceholder: { padding: 14, alignItems: 'center' },
  aiTapRipple: {
    position: 'absolute',
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(59,130,246,0.36)',
    borderWidth: 2,
    borderColor: ui.accentText,
  },
  aiActionCaption: {
    position: 'absolute',
    bottom: 6,
    alignSelf: 'center',
    backgroundColor: ui.surface,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: ui.primary,
  },
  aiActionCaptionText: { color: ui.accentText, fontSize: 13, fontWeight: '700' },

  approvalBar: {
    backgroundColor: ui.warningSoft,
    borderTopWidth: 1,
    borderTopColor: ui.warning,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 6,
  },
  approvalSummary: { color: ui.warning, fontSize: 13, fontWeight: '600' },
  approvalBtn: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  approvalBtnText: { color: '#fff', fontSize: 13, fontWeight: '800' },

  queueStrip: {
    maxHeight: 122,
    backgroundColor: ui.surface,
    paddingHorizontal: 10,
    paddingVertical: 5,
    gap: 4,
    borderTopWidth: 1,
    borderTopColor: ui.border,
  },
  echoPill: { color: ui.accentText, fontSize: 13, fontFamily: MONO_FONT },
  queueChip: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center',
    backgroundColor: ui.primarySoft,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  queueChipText: { color: ui.accentText, fontSize: 13 },

  swapAccountBar: {
    backgroundColor: ui.surfaceElevated,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 5,
    borderTopWidth: 1,
    borderTopColor: ui.border,
  },
  swapSlotChip: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center',
    backgroundColor: ui.surface,
    borderColor: ui.primary,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },

  shortcutStrip: {
    backgroundColor: ui.surface,
    borderTopWidth: 1,
    borderTopColor: ui.border,
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  rowCenter: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  quotaMiniChip: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center',
    backgroundColor: ui.bg,
    borderColor: ui.border,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 7,
  },
  quotaMiniText: { color: ui.accentText, fontSize: 13, fontWeight: '700' },
  vKey: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center',
    backgroundColor: ui.surfaceElevated,
    borderColor: ui.border,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 7,
  },
  vKeyHighlight: { borderColor: ui.accentText, backgroundColor: ui.primarySoft },
  vKeyText: { color: ui.text, fontSize: 13, fontWeight: '700', fontFamily: MONO_FONT },
  slashChip: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center',
    backgroundColor: ui.bg,
    borderColor: ui.border,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 7,
  },
  slashChipText: { color: ui.accentText, fontSize: 13, fontFamily: MONO_FONT },

  chatFooter: {
    backgroundColor: ui.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: ui.borderDivider,
    paddingHorizontal: 12,
    paddingTop: 6,
    paddingBottom: 6,
  },
  chatCard: {
    borderRadius: 14,
    borderColor: ui.borderStrong,
    borderWidth: 1,
    backgroundColor: ui.surface,
    padding: 5,
  },
  chatInput: { paddingHorizontal: 10, paddingVertical: 8, minHeight: 44, maxHeight: 112, fontSize: 15.5, color: ui.text },
  chatButtons: { flexDirection: 'row', alignItems: 'center' },
  model: { flex: 1, flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', paddingHorizontal: 8, gap: 4, minHeight: 42 },
  chatSend: { backgroundColor: ui.primary, borderRadius: 10, minWidth: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  arrow: { fontWeight: '600', color: ui.onPrimary, fontSize: 18 },
  context: { flexDirection: 'row', alignItems: 'center', paddingTop: 6, gap: 6, paddingHorizontal: 6 },
  contextText: { color: ui.textMuted, fontSize: 12, flexShrink: 1 },
  inline: { flex: 1, flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  composerBar: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: ui.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: ui.borderDivider,
  },
  attachBtn: {
    width: 42,
    height: 42,
    borderRadius: 8,
    backgroundColor: ui.surfaceElevated,
    borderWidth: 1,
    borderColor: ui.borderDivider,
    alignItems: 'center',
    justifyContent: 'center',
  },
  composerInput: {
    flex: 1,
    minHeight: 42,
    maxHeight: 112,
    backgroundColor: ui.surface,
    borderColor: ui.borderStrong,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 11,
    paddingVertical: 8,
    color: ui.text,
    fontSize: 15.5,
  },
  sendBtn: {
    minHeight: 42,
    paddingHorizontal: 15,
    borderRadius: 8,
    backgroundColor: ui.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendText: { color: '#fff', fontSize: 15, fontWeight: '600' },
});
