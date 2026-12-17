import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import Svg, { Ellipse, Line, Circle } from 'react-native-svg';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import WebView, { type WebViewMessageEvent, type WebViewProps } from 'react-native-webview';

type TerminalWebViewHandle = { postMessage: (data: string) => void };
const RNWebView = WebView as unknown as React.ComponentType<
  WebViewProps & { ref?: React.Ref<TerminalWebViewHandle> }
>;
import type {
  AgentAccountSlot,
  PtyStreamChunk,
  SimulatorDeviceItem,
  TerminalSessionSummary,
} from '@agent-mobile/protocol';
import { useAgentMobileStore } from '../store';
import { buildOfflineTerminalHtml } from '../terminalHtml';
import { DARK_UI, TERMINAL_THEMES } from '../theme';

const QUICK_VIRTUAL_KEYS: Array<{ label: string; seq: string; highlight?: boolean }> = [
  { label: 'Esc', seq: '\x1b' },
  { label: 'Tab', seq: '\t' },
  { label: '⇧Tab 模式', seq: '\x1b[Z', highlight: true },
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
  const snapshot = useAgentMobileStore((s) => s.snapshot);
  const callRpc = useAgentMobileStore((s) => s.callRpc);
  const subscribePty = useAgentMobileStore((s) => s.subscribePtyListener);
  const queuedPrompts = useAgentMobileStore((s) => s.queuedPrompts[session.sessionId] ?? []);
  const enqueuePrompt = useAgentMobileStore((s) => s.enqueuePromptForSession);
  const removeQueuedPrompt = useAgentMobileStore((s) => s.removeQueuedPrompt);
  const pendingEchoText = useAgentMobileStore((s) => s.pendingEchoText);
  const openSessionWorkspace = useAgentMobileStore((s) => s.openSessionWorkspace);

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
  const [webViewReady, setWebViewReady] = useState(false);
  const [inputText, setInputText] = useState('');
  const [readerMode, setReaderMode] = useState(false);
  const [rawKeyboardMode, setRawKeyboardMode] = useState(false);
  const [showAccountSwapBar, setShowAccountSwapBar] = useState(false);
  const [marking, setMarking] = useState(false);
  const [mark, setMark] = useState<{ x: number; y: number; w: number; h: number }>();
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const [simCanvasLayout, setSimCanvasLayout] = useState({ w: 180, h: 360 });

  const palette = TERMINAL_THEMES[terminalTheme];
  const htmlSource = useMemo(
    () => buildOfflineTerminalHtml(palette, defaultFontSize),
    [palette.id, defaultFontSize],
  );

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

  useEffect(() => {
    if (!webViewReady) return;
    postToTerminal({ type: 'reset' });

    const unsub = subscribePty(session.sessionId, (chunk: PtyStreamChunk) => {
      postToTerminal({
        type: 'ptyChunk',
        isSnapshotReset: chunk.isSnapshotReset,
        dataBase64: chunk.dataBase64,
        endOffset: chunk.endOffset,
      });
    });

    // A reset WebView has no previous screen. Only a live view reconnecting in
    // store.ts can use lastKnownOffset; reopening a tab needs the full ring.
    let disposed = false;
    callRpc<{ replayChunk: PtyStreamChunk }>('pty.attach', { sessionId: session.sessionId })
      .then(({ replayChunk }) => {
        if (disposed || !replayChunk) return;
        useAgentMobileStore.setState((st) => ({
          sessionOffsets: { ...st.sessionOffsets, [session.sessionId]: replayChunk.endOffset },
        }));
        if (replayChunk.dataBase64) postToTerminal({ type: 'ptyChunk', ...replayChunk });
      })
      .catch(() => {});

    return () => {
      disposed = true;
      unsub();
    };
  }, [session.sessionId, webViewReady]);

  const handleSendText = async (forceNow = false) => {
    const trimmed = inputText;
    if (!trimmed.trim()) return;

    if (session.status === 'working' && !forceNow && session.agentId !== 'shell') {
      enqueuePrompt(session.sessionId, trimmed);
      setInputText('');
      return;
    }

    setInputText('');
    try {
      await callRpc('pty.input', {
        sessionId: session.sessionId,
        text: trimmed,
        submit: true,
        bracketedPaste: true,
      });
    } catch (err) {
      Alert.alert('发送失败', err instanceof Error ? err.message : '');
    }
  };

  const handleSendRawKey = (seq: string) => {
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
                <Text style={{ color: DARK_UI.textMuted, fontSize: 11 }}>未检测到模拟器</Text>
              ) : (
                simulators.map((dev) => (
                  <TouchableOpacity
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
                      {dev.state === 'booted' ? '🟢 ' : '⚪ '}
                      {dev.name}
                    </Text>
                  </TouchableOpacity>
                ))
              )}
            </View>
          </ScrollView>

          <View style={styles.rowCenter}>
            <TouchableOpacity
              style={[styles.simToolBtn, simTouchEnabled && { backgroundColor: DARK_UI.primary }]}
              onPress={() => { setMarking(false); setMark(undefined); setSimTouchEnabled(!simTouchEnabled); }}
            >
              <Text style={styles.simToolText}>触控</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.simToolBtn, marking && { backgroundColor: DARK_UI.primary }]}
              onPress={() => { setSimTouchEnabled(false); setMark(undefined); setMarking(!marking); }}>
              <Text style={styles.simToolText}>圈选</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.simToolBtn} onPress={handleSimCaptureToInput}>
              <Text style={styles.simToolText}>截帧</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.simToolBtn}
              onPress={() => setSimPaneLayout(isPip ? 'split' : 'pip')}
            >
              <Text style={styles.simToolText}>{isPip ? '分屏' : '小窗'}</Text>
            </TouchableOpacity>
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
              <Text style={{ color: DARK_UI.textMuted, fontSize: 12 }}>
                {activeSim
                  ? activeSim.state === 'booted'
                    ? '正在接收模拟器加密差分画面流 (静止时 0fps 省流)...'
                    : `点击上方 ${activeSim.name} 远程启动模拟器`
                  : '宿主机暂无可用 iOS Simulator / Android Emulator'}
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
                🤖 {latestOverlay.caption}
              </Text>
            </View>
          )}
        </View>
      </View>
    );
  };

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {/* 第 1 层：紧凑顶栏（会话快切 + 模拟器贴靠开关 + OC 一键转移 + 技能/Diff） */}
      <View style={styles.topBar}>
        <TouchableOpacity style={styles.backBtn} onPress={onClose}>
          <Text style={styles.backText}>‹ 列表</Text>
        </TouchableOpacity>

        <View style={styles.sessionSwitcher}>
          {allActiveSessions.length > 1 && currentIdx > 0 && (
            <TouchableOpacity
              onPress={() => openSessionWorkspace(allActiveSessions[currentIdx - 1]!.sessionId)}
            >
              <Text style={styles.switchArrow}>◀</Text>
            </TouchableOpacity>
          )}
          <Text style={styles.topTitle} numberOfLines={1}>
            {session.title}
          </Text>
          {allActiveSessions.length > 1 && currentIdx < allActiveSessions.length - 1 && (
            <TouchableOpacity
              onPress={() => openSessionWorkspace(allActiveSessions[currentIdx + 1]!.sessionId)}
            >
              <Text style={styles.switchArrow}>▶</Text>
            </TouchableOpacity>
          )}
        </View>

        <TouchableOpacity
          style={[styles.topPill, simPaneOpen && styles.topPillActive]}
          onPress={() => setSimPaneOpen(!simPaneOpen)}
        >
          <Text style={styles.topPillText}>📱模拟器</Text>
        </TouchableOpacity>

        {session.agentId !== 'shell' && (
          <TouchableOpacity style={styles.topPill} onPress={() => onOpenHandoff(session)}>
            <Text style={styles.topPillText}>⇄转移</Text>
          </TouchableOpacity>
        )}

        <TouchableOpacity
          style={styles.topPill}
          onPress={() => {
            Alert.alert(session.title, '选择会话增强操作', [
              { text: '✦ 提取为 SKILL.md 技能 (对标 OC)', onPress: () => onOpenSkillExtract(session) },
              { text: '📝 查看工作区 Git Diff 并批注', onPress: () => onOpenGitDiff(session) },
              {
                text: readerMode ? '切回高保真 TUI 终端视图' : '切为纯文本自适应阅读流',
                onPress: () => {
                  const next = !readerMode;
                  setReaderMode(next);
                  postToTerminal({ type: 'setReaderMode', enabled: next });
                },
              },
              {
                text: rawKeyboardMode ? '关闭直通全键盘模式' : '开启直通键盘 (操控 vim/htop)',
                onPress: () => {
                  const next = !rawKeyboardMode;
                  setRawKeyboardMode(next);
                  postToTerminal({ type: 'setRawKeyboard', enabled: next });
                },
              },
              { text: '取消', style: 'cancel' },
            ]);
          }}
        >
          <Text style={styles.topPillText}>⋯</Text>
        </TouchableOpacity>
      </View>

      {/* 第 2 层（分屏态）：贴靠在终端上方的远程手机模拟器面板 */}
      {simPaneOpen && simPaneLayout === 'split' && renderSimulatorDock()}

      {/* 第 3 层：高保真离线 TrueColor 终端 TUI 主视口 */}
      <View style={[styles.terminalWrap, { backgroundColor: palette.bg }]}>
        <RNWebView
          ref={webViewRef}
          originWhitelist={['*']}
          source={{ html: htmlSource }}
          style={{ flex: 1, backgroundColor: palette.bg }}
          scrollEnabled={true}
          showsVerticalScrollIndicator={true}
          keyboardDisplayRequiresUserAction={false}
          onLoadEnd={() => setWebViewReady(true)}
          onMessage={(ev: WebViewMessageEvent) => {
            try {
              const msg = JSON.parse(ev.nativeEvent.data) as {
                type: string;
                cols?: number;
                rows?: number;
                ackOffset?: number;
                sequence?: string;
              };
              if (msg.type === 'resize' && msg.cols && msg.rows) {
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
        {/* 悬浮画中画态（PiP）模拟器小窗 */}
        {simPaneOpen && simPaneLayout === 'pip' && renderSimulatorDock()}
      </View>

      {/* 动态审批大按钮条（当 TUI 卡在权限确认框时自动展开） */}
      {session.status === 'waiting_input' && session.pendingApproval && (
        <View style={styles.approvalBar}>
          <Text style={styles.approvalSummary} numberOfLines={1}>
            ⚠️ 待确认: {session.pendingApproval.summary}
          </Text>
          <View style={styles.rowCenter}>
            {session.pendingApproval.quickActions.map((act) => (
              <TouchableOpacity
                key={act.label}
                style={[
                  styles.approvalBtn,
                  act.style === 'primary'
                    ? { backgroundColor: DARK_UI.success }
                    : act.style === 'danger'
                      ? { backgroundColor: DARK_UI.danger }
                      : { backgroundColor: DARK_UI.surfaceElevated },
                ]}
                onPress={() => handleSendRawKey(act.keysToSend)}
              >
                <Text style={styles.approvalBtnText}>{act.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      )}

      {/* 运行中待发指令队列条（Queue）与弱网预测回显胶囊 */}
      {(queuedPrompts.length > 0 || pendingEchoText) && (
        <View style={styles.queueStrip}>
          {pendingEchoText && (
            <Text style={styles.echoPill} numberOfLines={1}>
              ⚡ 正在送达终端: {pendingEchoText}
            </Text>
          )}
          {queuedPrompts.map((q, idx) => (
            <TouchableOpacity
              key={`${idx}_${q}`}
              style={styles.queueChip}
              onPress={() => removeQueuedPrompt(session.sessionId, idx)}
            >
              <Text style={styles.queueChipText} numberOfLines={1}>
                ⏳ 排队 #{idx + 1}: {q} ✕
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      {/* Orca 式会话中途免重登账号热切微条 */}
      {showAccountSwapBar && sameAgentAccounts.length > 0 && (
        <View style={styles.swapAccountBar}>
          <Text style={{ color: DARK_UI.textMuted, fontSize: 11 }}>无缝热切当前会话至账号:</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={styles.rowCenter}>
              {sameAgentAccounts.map((slot) => (
                <TouchableOpacity
                  key={slot.slotId}
                  style={styles.swapSlotChip}
                  onPress={() => handleMidSessionAccountSwap(slot)}
                >
                  <Text style={{ color: DARK_UI.text, fontSize: 12, fontWeight: '600' }}>
                    {slot.label} (已用 {slot.quotaWindows[0] ? slot.quotaWindows[0].usedPercent + '%' : '暂无数据'})
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </ScrollView>
        </View>
      )}

      {/* 第 4 层：账号额度微胶囊 + 虚拟快捷键 & 斜杠命令横滑栏 */}
      <View style={styles.shortcutStrip}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View style={styles.rowCenter}>
            {boundAccount && (
              <TouchableOpacity
                style={[
                  styles.quotaMiniChip,
                  (boundAccount.quotaWindows[0]?.usedPercent ?? 0) >= 80 && {
                    borderColor: DARK_UI.warning,
                  },
                ]}
                onPress={() => setShowAccountSwapBar(!showAccountSwapBar)}
              >
                <Text style={styles.quotaMiniText}>
                  🪪 {boundAccount.label.slice(0, 6)} · {boundAccount.quotaWindows[0] ? boundAccount.quotaWindows[0].usedPercent + '%' : '暂无数据'}
                </Text>
              </TouchableOpacity>
            )}

            {QUICK_VIRTUAL_KEYS.map((k) => (
              <TouchableOpacity
                key={k.label}
                style={[styles.vKey, k.highlight && styles.vKeyHighlight]}
                onPress={() => handleSendRawKey(k.seq)}
              >
                <Text style={styles.vKeyText}>{k.label}</Text>
              </TouchableOpacity>
            ))}

            {slashChips.map((cmd) => (
              <TouchableOpacity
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
              </TouchableOpacity>
            ))}
          </View>
        </ScrollView>
      </View>

      {/* 第 5 层：底部 React Native 原生多行中文输入合成栏（100% 根治 WebView 输入法乱码吞字） */}
      <View style={styles.composerBar}>
        <TouchableOpacity style={styles.attachBtn} onPress={handleUploadFileToPath}>
          <Text style={styles.attachText}>＋</Text>
        </TouchableOpacity>

        <TextInput
          style={styles.composerInput}
          value={inputText}
          onChangeText={setInputText}
          placeholder={
            session.status === 'working' && session.agentId !== 'shell'
              ? 'Agent 运行中，输入可排队（长按发送强插）...'
              : `向 ${session.title} 发送中文指令或粘贴代码...`
          }
          placeholderTextColor={DARK_UI.textMuted}
          multiline
          maxLength={32000}
        />

        <TouchableOpacity
          style={[
            styles.sendBtn,
            session.status === 'working' && session.agentId !== 'shell' && { backgroundColor: '#6366F1' },
            !inputText.trim() && { opacity: 0.45 },
          ]}
          disabled={!inputText.trim()}
          onPress={() => handleSendText(false)}
          onLongPress={() => handleSendText(true)}
        >
          <Text style={styles.sendText}>
            {session.status === 'working' && session.agentId !== 'shell' ? '排队' : '发送'}
          </Text>
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: DARK_UI.bg },
  topBar: {
    height: 46,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    gap: 6,
    backgroundColor: DARK_UI.surface,
    borderBottomWidth: 1,
    borderBottomColor: DARK_UI.border,
  },
  backBtn: { paddingRight: 4, paddingVertical: 6 },
  backText: { color: DARK_UI.primary, fontSize: 15, fontWeight: '700' },
  sessionSwitcher: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  switchArrow: { color: DARK_UI.textMuted, fontSize: 12, paddingHorizontal: 4 },
  topTitle: { color: DARK_UI.text, fontSize: 14, fontWeight: '700', maxWidth: 165 },
  topPill: {
    backgroundColor: DARK_UI.surfaceElevated,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8,
  },
  topPillActive: {
    backgroundColor: 'rgba(59,130,246,0.22)',
    borderColor: DARK_UI.primary,
  },
  topPillText: { color: DARK_UI.text, fontSize: 11, fontWeight: '700' },
  terminalWrap: { flex: 1, position: 'relative' },

  // 内嵌手机模拟器样式（上下分屏 & 悬浮小窗）
  simSplitContainer: {
    height: 250,
    backgroundColor: '#05080F',
    borderBottomWidth: 1,
    borderBottomColor: DARK_UI.border,
  },
  simPipContainer: {
    position: 'absolute',
    right: 10,
    top: 10,
    width: 235,
    height: 290,
    backgroundColor: '#05080F',
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: DARK_UI.primary,
    overflow: 'hidden',
    zIndex: 30,
  },
  simHeaderBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 5,
    backgroundColor: DARK_UI.surface,
    borderBottomWidth: 1,
    borderBottomColor: DARK_UI.border,
    gap: 6,
  },
  simDevPill: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: DARK_UI.bg,
  },
  simDevPillActive: { backgroundColor: 'rgba(59,130,246,0.24)' },
  simDevText: { color: DARK_UI.text, fontSize: 10, fontWeight: '600' },
  simToolBtn: {
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: DARK_UI.surfaceElevated,
  },
  simToolText: { color: '#fff', fontSize: 10, fontWeight: '700' },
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
    borderColor: '#60A5FA',
  },
  aiActionCaption: {
    position: 'absolute',
    bottom: 6,
    alignSelf: 'center',
    backgroundColor: 'rgba(15,23,42,0.88)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#3B82F6',
  },
  aiActionCaptionText: { color: '#93C5FD', fontSize: 11, fontWeight: '700' },

  approvalBar: {
    backgroundColor: 'rgba(245,158,11,0.16)',
    borderTopWidth: 1,
    borderTopColor: DARK_UI.warning,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 6,
  },
  approvalSummary: { color: '#FDE68A', fontSize: 12, fontWeight: '600' },
  approvalBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  approvalBtnText: { color: '#fff', fontSize: 12, fontWeight: '800' },

  queueStrip: {
    backgroundColor: DARK_UI.surface,
    paddingHorizontal: 10,
    paddingVertical: 5,
    gap: 4,
    borderTopWidth: 1,
    borderTopColor: DARK_UI.border,
  },
  echoPill: { color: '#60A5FA', fontSize: 11, fontFamily: 'Menlo' },
  queueChip: {
    backgroundColor: 'rgba(99,102,241,0.2)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  queueChipText: { color: '#C7D2FE', fontSize: 11 },

  swapAccountBar: {
    backgroundColor: DARK_UI.surfaceElevated,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 5,
    borderTopWidth: 1,
    borderTopColor: DARK_UI.border,
  },
  swapSlotChip: {
    backgroundColor: DARK_UI.surface,
    borderColor: DARK_UI.primary,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },

  shortcutStrip: {
    backgroundColor: DARK_UI.surface,
    borderTopWidth: 1,
    borderTopColor: DARK_UI.border,
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  rowCenter: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  quotaMiniChip: {
    backgroundColor: DARK_UI.bg,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 7,
  },
  quotaMiniText: { color: '#93C5FD', fontSize: 11, fontWeight: '700' },
  vKey: {
    backgroundColor: DARK_UI.surfaceElevated,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 7,
  },
  vKeyHighlight: { borderColor: '#60A5FA', backgroundColor: 'rgba(59,130,246,0.18)' },
  vKeyText: { color: DARK_UI.text, fontSize: 12, fontWeight: '700', fontFamily: 'Menlo' },
  slashChip: {
    backgroundColor: DARK_UI.bg,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 7,
  },
  slashChipText: { color: '#A5B4FC', fontSize: 12, fontFamily: 'Menlo' },

  composerBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: DARK_UI.surface,
    borderTopWidth: 1,
    borderTopColor: DARK_UI.border,
  },
  attachBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: DARK_UI.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  attachText: { color: DARK_UI.text, fontSize: 20, fontWeight: '600' },
  composerInput: {
    flex: 1,
    minHeight: 38,
    maxHeight: 112,
    backgroundColor: DARK_UI.bg,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    borderRadius: 11,
    paddingHorizontal: 11,
    paddingVertical: 8,
    color: DARK_UI.text,
    fontSize: 14,
  },
  sendBtn: {
    height: 38,
    paddingHorizontal: 15,
    borderRadius: 10,
    backgroundColor: DARK_UI.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendText: { color: '#fff', fontSize: 14, fontWeight: '800' },
});
