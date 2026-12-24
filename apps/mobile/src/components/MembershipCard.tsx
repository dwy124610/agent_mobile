import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { useIAP, type Purchase } from 'expo-iap';
import { appAccountTokenForHost, normalizeRelayEndpoints } from '@agent-mobile/protocol';
import { useAgentMobileStore } from '../store';
import { haptic } from '../motion';
import { PressableScale } from './motion';
import { RADIUS, SPACING, TYPOGRAPHY, cardElevation, useAppTheme, type UiColors } from '../theme';

export const APPLE_PRO_PRODUCT_ID = 'agentmobile.pro.monthly';

export const MembershipCard = React.memo(function MembershipCard() {
  const { ui } = useAppTheme();
  const styles = useMemo(() => createStyles(ui), [ui]);
  const activeHost = useAgentMobileStore((s) => s.pairedHosts.find((h) => h.hostId === s.activeHostId));
  const [status, setStatus] = useState('免费计划 · 1 台设备');
  const [busy, setBusy] = useState(false);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [restoreRequested, setRestoreRequested] = useState(false);
  const verifyingTransactions = useRef(new Set<string>());
  const verifiedTransactions = useRef(new Set<string>());
  const verifyPurchaseRef = useRef<((purchase: Purchase) => Promise<boolean>) | null>(null);
  const {
    connected,
    subscriptions,
    availablePurchases,
    fetchProducts,
    requestPurchase,
    finishTransaction,
    restorePurchases,
  } = useIAP({
    onPurchaseSuccess: (purchase) => {
      void verifyPurchaseRef.current?.(purchase);
    },
    onPurchaseError: (error) => {
      setBusy(false);
      setStatus(error.message || '购买未完成');
    },
    onError: (error) => setStatus(error.message || 'App Store 暂不可用'),
  });

  useEffect(() => {
    if (Platform.OS === 'ios' && connected) {
      fetchProducts({ skus: [APPLE_PRO_PRODUCT_ID], type: 'subs' }).catch(() => {});
    }
  }, [connected, fetchProducts]);

  const verify = async (purchase: Purchase) => {
    if (!activeHost || purchase.productId !== APPLE_PRO_PRODUCT_ID || !purchase.transactionId) return false;
    if (verifiedTransactions.current.has(purchase.transactionId) || verifyingTransactions.current.has(purchase.transactionId)) {
      return true;
    }
    verifyingTransactions.current.add(purchase.transactionId);
    const purchaseToken = purchase.purchaseToken ?? undefined;
    if (!purchaseToken) {
      setStatus('未收到 Apple 交易凭据，请稍后恢复购买');
      return false;
    }
    setBusy(true);
    try {
      const endpoint = normalizeRelayEndpoints(activeHost.relayEndpoint);
      const response = await fetch(`${endpoint.httpBase}/v1/apple/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostId: activeHost.hostId,
          productId: purchase.productId,
          transactionId: purchase.transactionId,
          purchaseToken,
        }),
      });
      const data = await response.json().catch(() => null) as { ok?: boolean; expiresAt?: string; error?: string } | null;
      if (!response.ok || !data?.ok || !data.expiresAt) {
        throw new Error(data?.error === 'APPLE_VERIFICATION_NOT_CONFIGURED' ? '中继尚未配置 Apple 校验密钥' : 'Apple 交易校验失败');
      }
      setExpiresAt(data.expiresAt);
      setStatus(`Pro 会员 · 3 台设备 · 到期 ${new Date(data.expiresAt).toLocaleDateString()}`);
      await finishTransaction({ purchase, isConsumable: false });
      verifiedTransactions.current.add(purchase.transactionId);
      haptic.success();
      return true;
    } catch (error) {
      setStatus(error instanceof Error ? error.message : '会员开通失败');
      return false;
    } finally {
      verifyingTransactions.current.delete(purchase.transactionId);
      setBusy(false);
    }
  };

  verifyPurchaseRef.current = verify;

  useEffect(() => {
    if (!restoreRequested || !availablePurchases.length) return;
    const purchase = availablePurchases.find((item) => item.productId === APPLE_PRO_PRODUCT_ID);
    if (purchase) void verify(purchase).finally(() => setRestoreRequested(false));
  }, [availablePurchases, restoreRequested]);

  const price = useMemo(() => subscriptions.find((item) => item.id === APPLE_PRO_PRODUCT_ID)?.displayPrice ?? '¥6/月', [subscriptions]);
  const canBuy = Platform.OS === 'ios' && Boolean(activeHost) && connected && !busy;

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.titleRow}>
          <View style={styles.marker} />
          <Text style={styles.title}>中继会员</Text>
        </View>
        <View style={[styles.badge, expiresAt && styles.badgePro]}>
          <Text style={[styles.badgeText, expiresAt && styles.badgeTextPro]}>
            {expiresAt ? 'Pro' : '免费计划'}
          </Text>
        </View>
      </View>
      <Text style={styles.status}>{status}</Text>
      <Text style={styles.desc}>
        Pro 提供 3 台移动端或 PC 设备，无限流量。免费计划仅允许 1 台设备。
      </Text>
      <View style={styles.actions}>
        <PressableScale
          disabled={!canBuy}
          style={[styles.primaryBtn, !canBuy && styles.primaryBtnDisabled]}
          onPress={() => {
            if (!activeHost) return;
            void requestPurchase({
              request: { apple: { sku: APPLE_PRO_PRODUCT_ID, appAccountToken: appAccountTokenForHost(activeHost.hostId) } },
              type: 'subs',
            }).catch((error) => setStatus(error instanceof Error ? error.message : '无法发起购买'));
          }}
        >
          <Text style={[styles.primaryText, !canBuy && styles.primaryTextDisabled]}>
            {busy ? '校验中…' : `购买 ${price}`}
          </Text>
        </PressableScale>
        <PressableScale
          disabled={Platform.OS !== 'ios' || busy}
          style={styles.outlineBtn}
          onPress={() => {
            setRestoreRequested(true);
            void restorePurchases().catch((error) => {
              setRestoreRequested(false);
              Alert.alert('恢复购买失败', error instanceof Error ? error.message : '请稍后重试');
            });
          }}
        >
          <Text style={styles.outlineText}>恢复</Text>
        </PressableScale>
      </View>
      {expiresAt && (
        <PressableScale style={styles.manageLink} onPress={() => Linking.openURL('https://apps.apple.com/account/subscriptions').catch(() => {})}>
          <Text style={styles.manageLinkText}>管理 Apple 订阅</Text>
        </PressableScale>
      )}
      {Platform.OS !== 'ios' && <Text style={styles.platformNote}>会员购买入口将在 iOS App Store 版本启用。</Text>}
    </View>
  );
});

const createStyles = (ui: UiColors) =>
  StyleSheet.create({
    card: {
      backgroundColor: ui.surface,
      borderRadius: RADIUS.lg,
      padding: 14,
      ...cardElevation(ui),
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingBottom: 10,
      marginBottom: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: ui.borderDivider,
    },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    marker: { width: 3.5, height: 15, borderRadius: RADIUS.pill, backgroundColor: ui.primary },
    title: { ...TYPOGRAPHY.sectionTitle, color: ui.text },
    badge: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: RADIUS.pill,
      backgroundColor: ui.surfaceElevated,
      borderWidth: 1,
      borderColor: ui.borderDivider,
    },
    badgePro: {
      backgroundColor: ui.primarySoft,
      borderColor: ui.primaryBorder,
    },
    badgeText: { fontSize: 11.5, fontWeight: '600', color: ui.textMuted },
    badgeTextPro: { color: ui.accentText },
    status: { ...TYPOGRAPHY.caption, color: ui.textSecondary, fontWeight: '600' },
    desc: { ...TYPOGRAPHY.caption, color: ui.textMuted, marginTop: 4 },
    actions: { flexDirection: 'row', gap: 8, marginTop: 12 },
    primaryBtn: {
      flex: 1,
      minHeight: 40,
      borderRadius: RADIUS.sm,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: ui.primary,
    },
    primaryBtnDisabled: {
      backgroundColor: ui.surfaceElevated,
      borderWidth: 1,
      borderColor: ui.borderDivider,
    },
    primaryText: { ...TYPOGRAPHY.bodyMedium, color: ui.onPrimary },
    primaryTextDisabled: { color: ui.textMuted },
    outlineBtn: {
      minHeight: 40,
      paddingHorizontal: 14,
      borderRadius: RADIUS.sm,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: ui.surface,
      borderWidth: 1,
      borderColor: ui.borderStrong,
    },
    outlineText: { ...TYPOGRAPHY.bodyMedium, color: ui.text },
    manageLink: { marginTop: 10 },
    manageLinkText: { ...TYPOGRAPHY.caption, color: ui.accentText, fontWeight: '600' },
    platformNote: { ...TYPOGRAPHY.caption, color: ui.textMuted, marginTop: 8 },
  });
