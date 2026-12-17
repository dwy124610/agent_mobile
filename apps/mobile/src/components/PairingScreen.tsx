import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Clipboard from 'expo-clipboard';
import { DEFAULT_RELAY_DOMAIN } from '@agent-mobile/protocol';
import { useAgentMobileStore } from '../store';
import { DARK_UI } from '../theme';

export function PairingScreen({ onCancel }: { onCancel?: () => void }) {
  const pairWithUri = useAgentMobileStore((s) => s.pairWithUri);
  const [permission, requestPermission] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [manualUri, setManualUri] = useState('');
  const [busy, setBusy] = useState(false);

  const handlePair = async (uri: string) => {
    if (busy || !uri.trim()) return;
    setBusy(true);
    try {
      await pairWithUri(uri.trim());
      setScanning(false);
      onCancel?.();
    } catch (err) {
      Alert.alert('绑定失败', err instanceof Error ? err.message : '请检查配对码是否已过期');
    } finally {
      setBusy(false);
    }
  };

  const pasteAndPair = async () => {
    const clip = await Clipboard.getStringAsync();
    if (!clip) {
      Alert.alert('剪贴板为空', '请先在宿主机复制一次性配对链接');
      return;
    }
    setManualUri(clip);
    await handlePair(clip);
  };

  const openScanner = async () => {
    if (!permission?.granted) {
      const res = await requestPermission();
      if (!res.granted) {
        Alert.alert('需要相机权限', '请在系统设置中允许相机权限，或直接粘贴配对链接绑定。');
        return;
      }
    }
    setScanning(true);
  };

  return (
    <View style={styles.container}>
      <View style={styles.headerBlock}>
        <Text style={styles.badge}>E2EE · {DEFAULT_RELAY_DOMAIN}</Text>
        <Text style={styles.title}>Agent Mobile</Text>
        <Text style={styles.subtitle}>
          独立跨公网终端操控与多智能体编排中心。在你的 Mac / Linux 运行 am pair 获取一次性配对二维码。
        </Text>
      </View>

      {scanning ? (
        <View style={styles.cameraCard}>
          <CameraView
            style={styles.camera}
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={(res) => {
              if (res.data && !busy) {
                handlePair(res.data);
              }
            }}
          />
          <TouchableOpacity style={styles.closeScanBtn} onPress={() => setScanning(false)}>
            <Text style={styles.closeScanText}>关闭相机扫码</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={styles.card}>
          <TouchableOpacity style={styles.primaryBtn} onPress={openScanner} disabled={busy}>
            <Text style={styles.primaryBtnText}>📷 扫描宿主机配对二维码</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.secondaryBtn} onPress={pasteAndPair} disabled={busy}>
            <Text style={styles.secondaryBtnText}>📋 从剪贴板粘贴配对链接绑定</Text>
          </TouchableOpacity>

          <View style={styles.inputRow}>
            <TextInput
              style={styles.input}
              value={manualUri}
              onChangeText={setManualUri}
              placeholder="或手动粘贴配对链接..."
              placeholderTextColor={DARK_UI.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <TouchableOpacity
              style={[styles.goBtn, !manualUri.trim() && { opacity: 0.45 }]}
              disabled={busy || !manualUri.trim()}
              onPress={() => handlePair(manualUri)}
            >
              {busy ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.goText}>连接</Text>}
            </TouchableOpacity>
          </View>
        </View>
      )}

      {onCancel && (
        <TouchableOpacity style={styles.cancelLink} onPress={onCancel}>
          <Text style={{ color: DARK_UI.textMuted, fontSize: 14 }}>返回已绑定主机</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: DARK_UI.bg,
    paddingHorizontal: 22,
    justifyContent: 'center',
  },
  headerBlock: { marginBottom: 26 },
  badge: {
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(59,130,246,0.16)',
    color: '#60A5FA',
    fontSize: 12,
    fontWeight: '700',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    marginBottom: 10,
  },
  title: { color: DARK_UI.text, fontSize: 30, fontWeight: '800', letterSpacing: -0.5 },
  subtitle: { color: DARK_UI.textMuted, fontSize: 14, lineHeight: 21, marginTop: 8 },
  card: {
    backgroundColor: DARK_UI.surface,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    borderRadius: 18,
    padding: 18,
    gap: 12,
  },
  primaryBtn: {
    backgroundColor: DARK_UI.primary,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  secondaryBtn: {
    backgroundColor: DARK_UI.surfaceElevated,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: 'center',
  },
  secondaryBtnText: { color: DARK_UI.text, fontSize: 15, fontWeight: '600' },
  inputRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  input: {
    flex: 1,
    backgroundColor: DARK_UI.bg,
    borderColor: DARK_UI.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: DARK_UI.text,
    fontSize: 13,
  },
  goBtn: {
    backgroundColor: DARK_UI.primary,
    paddingHorizontal: 16,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  goText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  cameraCard: {
    height: 340,
    borderRadius: 18,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: DARK_UI.border,
  },
  camera: { flex: 1 },
  closeScanBtn: {
    backgroundColor: DARK_UI.surface,
    paddingVertical: 13,
    alignItems: 'center',
  },
  closeScanText: { color: DARK_UI.text, fontWeight: '600' },
  cancelLink: { marginTop: 20, alignItems: 'center' },
});
