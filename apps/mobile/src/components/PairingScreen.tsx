import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, AppState, BackHandler, Image, Keyboard, Linking, Platform, Pressable,
  ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { isDevice } from 'expo-device';
import * as Clipboard from 'expo-clipboard';
import Animated from 'react-native-reanimated';
import { classifyRelayEndpoint } from '@agent-mobile/protocol';
import { useAgentMobileStore } from '../store';
import { useAndroidImeInset, useIosKeyboardPadding, useStableSafeAreaInsets } from '../layoutHooks';
import { enterUp } from '../motion';
import { readPairingCode } from '../pairing';
import { RADIUS, TYPOGRAPHY, cardElevation, useAppTheme, type UiColors } from '../theme';
import { AppIcon } from './AppIcons';
import { PressableScale } from './motion';

type Step = 'idle' | 'permission' | 'camera' | 'paste' | 'claim';

export function PairingScreen({ onCancel }: { onCancel?: () => void }) {
  const { ui, isDark } = useAppTheme();
  const insets = useStableSafeAreaInsets();
  const keyboardPadding = useIosKeyboardPadding(insets.bottom) + useAndroidImeInset(insets.bottom);
  const styles = useMemo(() => createStyles(ui), [ui]);
  const pair = useAgentMobileStore(s => s.pairWithUri);
  const update = useAgentMobileStore(s => s.updateUiPrefs);
  const [permission, requestPermission] = useCameraPermissions();
  const [step, setStep] = useState<Step>('idle');
  const [manual, setManual] = useState(false);
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [blocked, setBlocked] = useState(false);
  const mounted = useRef(true);
  const active = useRef<Step>('idle');
  const pending = useRef('');
  const onPaired = useRef(onCancel);
  onPaired.current = onCancel;

  // Native camera callbacks can arrive together before React commits a render.
  const move = useCallback((next: Step, message = '') => {
    active.current = next;
    setStep(next);
    setError(message);
  }, []);

  useEffect(() => {
    mounted.current = true;
    const listener = AppState.addEventListener('change', state => {
      if (state === 'background' && active.current === 'camera') move('idle');
    });
    return () => {
      mounted.current = false;
      pending.current = '';
      listener.remove();
    };
  }, [move]);

  useEffect(() => {
    if (Platform.OS !== 'android' || !['permission', 'camera'].includes(step)) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      move('idle');
      return true;
    });
    return () => sub.remove();
  }, [step, move]);

  // The camera has unmounted by this commit. Consume the URI once, including in Strict Mode.
  useEffect(() => {
    if (step !== 'claim' || !pending.current) return;
    const uri = pending.current;
    pending.current = '';
    void pair(uri).then(() => {
      if (mounted.current) onPaired.current?.();
    }).catch(err => {
      if (mounted.current) move('idle', err instanceof Error ? err.message : '配对失败，请重试');
    });
  }, [step, pair, move]);

  const submit = (text: string, source: Step) => {
    if (!mounted.current || active.current !== source) return;
    try {
      readPairingCode(text);
    } catch {
      move(source === 'camera' ? 'camera' : 'idle', '配对码无效，请使用电脑生成的配对码');
      return;
    }
    pending.current = text.trim();
    move('claim');
  };

  const openCamera = async () => {
    if (active.current !== 'idle') return;
    const requesting = () => active.current === 'permission';
    move('permission');
    setBlocked(false);
    try {
      if (!isDevice && Platform.OS === 'ios') return move('idle', '此设备无相机，请粘贴配对链接');
      const result = permission?.granted ? permission : await requestPermission();
      if (!mounted.current || !requesting()) return;
      if (!result.granted) {
        setBlocked(!result.canAskAgain);
        move('idle', '没有相机权限，可粘贴链接配对');
      } else if (mounted.current && AppState.currentState !== 'background') {
        move('camera');
      } else if (mounted.current) move('idle');
    } catch {
      if (mounted.current) move('idle', '相机不可用，请粘贴配对链接');
    }
  };

  const paste = async () => {
    if (active.current !== 'idle') return;
    move('paste');
    try {
      const value = await Clipboard.getStringAsync();
      if (!mounted.current) return;
      if (!value.trim()) {
        setManual(true);
        return move('idle', '没有读到配对链接，请手动粘贴');
      }
      submit(value, 'paste');
    } catch {
      if (mounted.current) {
        setManual(true);
        move('idle', '请手动粘贴配对链接');
      }
    }
  };
  const busy = step !== 'idle';
  const relayHint = useMemo(() => {
    if (!input.trim()) return null;
    try {
      const { payload } = readPairingCode(input);
      const info = classifyRelayEndpoint(payload.relay);
      return info.mode === 'official'
        ? '将通过官方中继连接'
        : info.mode === 'lan'
          ? `将通过局域网连接 · ${info.host}`
          : `将通过自定义中继连接 · ${info.host}`;
    } catch {
      return null;
    }
  }, [input]);
  return (
    <View style={[styles.root, { paddingBottom: keyboardPadding }]}>
      <View style={styles.top}>
        {onCancel && !busy ? <PressableScale accessibilityLabel="返回主机" onPress={onCancel} style={styles.icon}>
          <AppIcon name="chevronLeft" size={22} color={ui.text} />
        </PressableScale> : <View />}
        <PressableScale accessibilityLabel="切换主题" style={styles.icon} haptic="light"
          onPress={() => void update({ themeMode: isDark ? 'light' : 'dark' })}>
          <AppIcon name={isDark ? 'sun' : 'moon'} size={21} color={ui.text} />
        </PressableScale>
      </View>
      <ScrollView
        contentContainerStyle={[styles.content, keyboardPadding > 0 && { justifyContent: 'flex-start', paddingBottom: 24 }]}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
      >
        <Pressable accessible={false} style={{ width: '100%', alignItems: 'center' }} onPress={Keyboard.dismiss}>
        {step === 'camera' ? <View style={styles.column}>
          <Text style={styles.heading}>扫描配对码</Text>
          <View style={styles.preview}>
            <CameraView style={StyleSheet.absoluteFill} facing="back" mode="picture" mute
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={({ data }: BarcodeScanningResult) => submit(data, 'camera')}
              onMountError={() => {
                if (mounted.current && active.current === 'camera') move('idle', '相机启动失败，请粘贴链接');
              }} />
          </View>
          {!!error && <Text style={styles.error}>{error}</Text>}
          <PressableScale style={styles.secondary} onPress={() => move('idle')}>
            <Text style={styles.label}>取消扫码</Text>
          </PressableScale>
        </View> : <View style={styles.column}>
          <Animated.View entering={enterUp(0)}>
            <Image source={require('../../assets/icon.png')} style={styles.logo} />
          </Animated.View>
          <Animated.View entering={enterUp(1)}>
            <Text style={styles.heading}>Agent Mobile</Text>
          </Animated.View>
          <Animated.View entering={enterUp(2)}>
            <Text style={styles.hint}>在电脑上运行 <Text style={styles.command}>am start</Text> 或 <Text style={styles.command}>am pair</Text> 获取配对码</Text>
          </Animated.View>
          <Animated.View entering={enterUp(3)} style={{ gap: 12 }}>
            <PressableScale accessibilityRole="button" disabled={busy} style={styles.primary} haptic="light" onPress={openCamera}>
              {busy ? <ActivityIndicator color={ui.onPrimary} /> : <AppIcon name="camera" size={21} color={ui.onPrimary} />}
              <Text style={[styles.label, { color: ui.onPrimary }]}>{busy ? (step === 'claim' ? '正在配对' : '请稍候') : '扫描二维码'}</Text>
            </PressableScale>
            <PressableScale accessibilityRole="button" disabled={busy} style={styles.secondary} onPress={paste}>
              <AppIcon name="clipboard" size={20} color={ui.text} />
              <Text style={styles.label}>粘贴配对链接</Text>
            </PressableScale>
          </Animated.View>
          {manual ? <View style={{ gap: 8 }}>
            <View style={styles.form}>
              <TextInput accessibilityLabel="配对链接" style={styles.input} autoFocus autoCapitalize="none" autoCorrect={false}
                value={input} onChangeText={v => { setInput(v); setError(''); }} editable={!busy}
                placeholder="输入配对链接" placeholderTextColor={ui.textMuted} returnKeyType="go"
                onSubmitEditing={() => submit(input, 'idle')} />
              <PressableScale style={styles.icon} disabled={busy || !input.trim()} onPress={() => submit(input, 'idle')}>
                <Text style={{ ...TYPOGRAPHY.bodyMedium, color: input.trim() ? ui.accentText : ui.textMuted }}>连接</Text>
              </PressableScale>
            </View>
            {!!relayHint && <Text testID="pair-relay-kind" style={[TYPOGRAPHY.caption, { textAlign: 'center', color: ui.accentText }]}>{relayHint}</Text>}
          </View> : <PressableScale disabled={busy} style={styles.textButton} onPress={() => setManual(true)}>
            <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.accentText }]}>手动输入</Text>
          </PressableScale>}
          {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
          {blocked && <PressableScale style={styles.textButton} onPress={() => Linking.openSettings().catch(() => setError('请在系统设置中允许相机权限'))}>
            <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.accentText }]}>打开设置</Text>
          </PressableScale>}
        </View>}
        </Pressable>
      </ScrollView>
    </View>
  );
}

function createStyles(ui: UiColors) {
  const action = {
    minHeight: 48, borderRadius: RADIUS.md, flexDirection: 'row' as const, gap: 9,
    justifyContent: 'center' as const, alignItems: 'center' as const, paddingHorizontal: 14,
  };
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: ui.bg },
    top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingTop: 6 },
    icon: {
      width: 42, minHeight: 42, alignItems: 'center', justifyContent: 'center',
      borderRadius: RADIUS.pill, backgroundColor: ui.surfaceElevated, borderWidth: 1, borderColor: ui.borderDivider,
    },
    content: { flexGrow: 1, paddingHorizontal: 24, paddingTop: 16, paddingBottom: 64, justifyContent: 'center', alignItems: 'center' },
    column: { width: '100%', maxWidth: 380, gap: 12 },
    logo: {
      alignSelf: 'center', width: 84, height: 84, borderRadius: 20,
      borderColor: ui.border, borderWidth: 1, marginBottom: 8,
    },
    heading: { textAlign: 'center', fontSize: 28, fontWeight: '700', letterSpacing: -0.6, color: ui.text },
    hint: { textAlign: 'center', color: ui.textMuted, ...TYPOGRAPHY.body, marginBottom: 24 },
    command: { ...TYPOGRAPHY.mono, fontSize: 14, color: ui.accentText, fontWeight: '600' },
    primary: { ...action, backgroundColor: ui.primary },
    secondary: {
      ...action, backgroundColor: ui.surface, borderWidth: 1, borderColor: ui.borderStrong,
      ...cardElevation(ui),
    },
    textButton: { ...action, minHeight: 44 },
    label: { fontSize: 15.5, fontWeight: '600', color: ui.text },
    form: {
      flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8,
      backgroundColor: ui.surface, borderWidth: 1, borderColor: ui.borderStrong, borderRadius: RADIUS.md,
    },
    input: { flex: 1, minHeight: 48, fontSize: 16, paddingHorizontal: 8, color: ui.text },
    preview: {
      aspectRatio: 1, width: '100%', borderRadius: RADIUS.xl, overflow: 'hidden',
      backgroundColor: ui.surfaceElevated, borderWidth: 1, borderColor: ui.border, marginVertical: 12,
    },
    error: { textAlign: 'center', ...TYPOGRAPHY.bodyMedium, color: ui.danger },
  });
}
