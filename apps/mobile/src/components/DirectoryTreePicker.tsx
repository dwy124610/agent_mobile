import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { DirectoryListing } from '@agent-mobile/protocol';
import { useStableSafeAreaInsets } from '../layoutHooks';
import { haptic } from '../motion';
import { formatProjectLabel, formatShortPath } from '../sessionFormat';
import { useAgentMobileStore } from '../store';
import { RADIUS, SPACING, TYPOGRAPHY, modalElevation, useAppTheme, type UiColors } from '../theme';
import { AppIcon } from './AppIcons';
import { PressableScale, Sheet } from './motion';

// Shared directory listing cache across modals so expanding previously visited folders is instant
const listingCache = new Map<string, DirectoryListing>();

function normalizePath(p: string): string {
  const trimmed = p.trim();
  if (!trimmed || trimmed === '/') return trimmed || '~';
  return trimmed.replace(/\/+$/, '');
}

function ancestorChainBetween(rootPath: string, targetPath: string): string[] {
  const normRoot = normalizePath(rootPath);
  const normTarget = normalizePath(targetPath);
  if (normRoot === normTarget) return [normRoot];
  const prefix = normRoot === '/' ? '/' : `${normRoot}/`;
  if (!normTarget.startsWith(prefix)) return [normRoot];

  const rel = normTarget.slice(prefix.length).split('/').filter(Boolean);
  const chain: string[] = [normRoot];
  let acc = normRoot === '/' ? '' : normRoot;
  for (const part of rel) {
    acc = `${acc}/${part}`;
    chain.push(acc);
  }
  return chain;
}

export function DirectoryTreePicker({
  value,
  onChange,
  maxHeight = 250,
}: {
  value: string;
  onChange: (path: string) => void;
  maxHeight?: number;
}) {
  const { ui } = useAppTheme();
  const styles = useMemo(() => createStyles(ui), [ui]);
  const callRpc = useAgentMobileStore((s) => s.callRpc);
  const recentDirs = useAgentMobileStore((s) => s.snapshot?.recentDirs ?? []);

  const [rootPath, setRootPath] = useState<string>('');
  const [homePath, setHomePath] = useState<string>('');
  const [listings, setListings] = useState<Record<string, DirectoryListing>>(() => {
    const init: Record<string, DirectoryListing> = {};
    for (const [k, v] of listingCache) init[k] = v;
    return init;
  });
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [loadingPaths, setLoadingPaths] = useState<Record<string, boolean>>({});
  const [errorText, setErrorText] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchDir = useCallback(
    async (targetPath: string, force = false): Promise<DirectoryListing | null> => {
      const key = normalizePath(targetPath);
      if (!force && listingCache.has(key)) {
        const cached = listingCache.get(key)!;
        if (mountedRef.current) {
          setListings((prev) => (prev[cached.currentPath] ? prev : { ...prev, [cached.currentPath]: cached }));
        }
        return cached;
      }
      if (mountedRef.current) {
        setLoadingPaths((prev) => ({ ...prev, [key]: true }));
        setErrorText(null);
      }
      try {
        const res = await callRpc<DirectoryListing>('fs.listDirs', { basePath: targetPath });
        const normalized = normalizePath(res.currentPath);
        const stored: DirectoryListing = { ...res, currentPath: normalized };
        listingCache.set(normalized, stored);
        if (targetPath === '~') listingCache.set('~', stored);
        if (mountedRef.current) {
          setListings((prev) => ({ ...prev, [normalized]: stored }));
        }
        return stored;
      } catch (err) {
        if (mountedRef.current) {
          setErrorText(err instanceof Error ? err.message : '读取目录失败');
        }
        return null;
      } finally {
        if (mountedRef.current) {
          setLoadingPaths((prev) => {
            if (!prev[key]) return prev;
            const next = { ...prev };
            delete next[key];
            return next;
          });
        }
      }
    },
    [callRpc],
  );

  const revealPathInTree = useCallback(
    async (targetRaw: string, baseHome: string, forceRefresh = false) => {
      const targetListing = await fetchDir(targetRaw || baseHome, forceRefresh);
      const resolvedTarget = targetListing?.currentPath ?? normalizePath(baseHome);
      const normHome = normalizePath(baseHome);

      const underHome =
        resolvedTarget === normHome || resolvedTarget.startsWith(`${normHome}/`);
      const nextRoot = underHome ? normHome : (targetListing?.parentPath ? normalizePath(targetListing.parentPath) : resolvedTarget);

      if (mountedRef.current) {
        setRootPath(nextRoot);
      }

      const chain = ancestorChainBetween(nextRoot, resolvedTarget);
      await Promise.all(chain.map((p) => fetchDir(p, forceRefresh)));

      if (mountedRef.current) {
        setExpanded((prev) => {
          const next = { ...prev };
          for (const p of chain) next[p] = true;
          return next;
        });
      }
      return resolvedTarget;
    },
    [fetchDir],
  );

  // Initial load: resolve ~ first, then expand the path chain down to the selected value
  useEffect(() => {
    let active = true;
    (async () => {
      const homeListing = await fetchDir('~');
      if (!active || !homeListing) return;
      const resolvedHome = homeListing.currentPath;
      setHomePath(resolvedHome);
      const initialTarget = value && value !== '~' ? value : resolvedHome;
      const resolvedSelected = await revealPathInTree(initialTarget, resolvedHome);
      if (active && (!value || value === '~')) {
        onChange(resolvedSelected);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const selectedPath = normalizePath(
    value === '~' && homePath ? homePath : value || homePath || '~',
  );
  const selectedListing = listings[selectedPath];
  const rootListing = rootPath ? listings[rootPath] : undefined;

  const handleToggleExpand = async (dirPath: string) => {
    Keyboard.dismiss();
    const key = normalizePath(dirPath);
    const isOpen = Boolean(expanded[key]);
    if (isOpen) {
      setExpanded((prev) => ({ ...prev, [key]: false }));
      return;
    }
    setExpanded((prev) => ({ ...prev, [key]: true }));
    if (!listings[key]) {
      await fetchDir(key);
    }
  };

  const handleSelectFolder = async (dirPath: string, hasSubdirs?: boolean) => {
    Keyboard.dismiss();
    haptic.selection();
    const key = normalizePath(dirPath);
    onChange(key);
    if (hasSubdirs !== false) {
      setExpanded((prev) => ({ ...prev, [key]: true }));
      if (!listings[key]) {
        await fetchDir(key);
      }
    }
  };

  const handleQuickJump = async (targetPath: string) => {
    Keyboard.dismiss();
    haptic.selection();
    const base = homePath || '~';
    const resolved = await revealPathInTree(targetPath, base);
    onChange(resolved);
  };

  const handleGoRootParent = async () => {
    Keyboard.dismiss();
    if (!rootListing?.parentPath) return;
    const parent = normalizePath(rootListing.parentPath);
    await fetchDir(parent);
    setRootPath(parent);
    setExpanded((prev) => ({ ...prev, [parent]: true }));
  };

  const handleRefreshTree = async () => {
    Keyboard.dismiss();
    const base = homePath || '~';
    await revealPathInTree(selectedPath || base, base, true);
  };

  const quickShortcuts = useMemo(() => {
    const items: Array<{ label: string; path: string }> = [];
    const seen = new Set<string>();
    if (homePath) {
      seen.add(homePath);
      items.push({ label: '主目录', path: homePath });
    }
    for (const dir of recentDirs) {
      const norm = normalizePath(dir);
      if (!norm || seen.has(norm)) continue;
      seen.add(norm);
      items.push({ label: formatProjectLabel(norm), path: norm });
      if (items.length >= 8) break;
    }
    return items;
  }, [homePath, recentDirs]);

  const renderNode = (
    dirPath: string,
    label: string,
    depth: number,
    isGitRepo: boolean,
    hasSubdirs: boolean,
  ): React.ReactNode => {
    const key = normalizePath(dirPath);
    const isExpanded = Boolean(expanded[key]);
    const isSelected = key === selectedPath;
    const isLoading = Boolean(loadingPaths[key]);
    const nodeListing = listings[key];
    const children = nodeListing?.subdirs ?? [];
    const showExpandArrow = hasSubdirs || children.length > 0 || key === rootPath;

    return (
      <View key={key}>
        <View
          style={[
            styles.treeRow,
            { paddingLeft: 8 + Math.min(depth, 6) * 18 },
            isSelected && styles.treeRowSelected,
          ]}
        >
          <PressableScale
            accessibilityLabel={isExpanded ? `收起 ${label}` : `展开 ${label}`}
            disabled={!showExpandArrow}
            style={[styles.chevronHit, !showExpandArrow && { opacity: 0.2 }]}
            scaleTo={0.9}
            onPress={() => void handleToggleExpand(key)}
          >
            {isLoading ? (
              <ActivityIndicator size="small" color={ui.primary} />
            ) : (
              <AppIcon
                name={isExpanded ? 'chevronDown' : 'chevronRight'}
                size={14}
                color={isSelected ? ui.accentText : ui.textMuted}
              />
            )}
          </PressableScale>

          <PressableScale
            accessibilityRole="button"
            accessibilityState={{ selected: isSelected }}
            style={styles.folderMainHit}
            scaleTo={0.985}
            onPress={() => void handleSelectFolder(key, showExpandArrow)}
          >
            <AppIcon
              name={isGitRepo ? 'branch' : 'folder'}
              size={15}
              color={isSelected ? ui.accentText : isGitRepo ? ui.success : ui.textSecondary}
            />
            <Text
              numberOfLines={1}
              style={[
                styles.folderName,
                isSelected && { color: ui.accentText, fontWeight: '700' },
              ]}
            >
              {label}
            </Text>
            {isGitRepo && (
              <View style={styles.gitBadge}>
                <Text style={styles.gitBadgeText}>Git</Text>
              </View>
            )}
            {isSelected && <AppIcon name="check" size={15} color={ui.accentText} />}
          </PressableScale>
        </View>

        {isExpanded && (
          <View>
            {children.length === 0 && !isLoading ? (
              <Text style={[styles.emptyChildText, { paddingLeft: 36 + Math.min(depth + 1, 6) * 18 }]}>
                无子目录
              </Text>
            ) : (
              children.map((sub) =>
                renderNode(
                  sub.path,
                  sub.name,
                  depth + 1,
                  sub.isGitRepo,
                  sub.hasSubdirs !== false,
                ),
              )
            )}
          </View>
        )}
      </View>
    );
  };

  return (
    <View style={styles.container}>
      {/* 当前已选目录（只读展示，无需手动输入） */}
      <View style={styles.selectedBar}>
        <AppIcon
          name={selectedListing?.isGitRepo ? 'branch' : 'folder'}
          size={15}
          color={ui.accentText}
        />
        <Text numberOfLines={1} style={styles.selectedPathText}>
          {formatShortPath(selectedPath)}
        </Text>
        {selectedListing?.currentBranch ? (
          <View style={styles.branchPill}>
            <Text numberOfLines={1} style={styles.branchPillText}>
              {selectedListing.currentBranch}
            </Text>
          </View>
        ) : null}
        <PressableScale
          accessibilityLabel="刷新目录树"
          style={styles.iconMiniBtn}
          onPress={() => void handleRefreshTree()}
        >
          <AppIcon name="refresh" size={14} color={ui.textMuted} />
        </PressableScale>
      </View>

      {/* 常用/最近目录快捷定位 */}
      {quickShortcuts.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.quickRow}
        >
          {quickShortcuts.map((item) => {
            const active = normalizePath(item.path) === selectedPath;
            return (
              <PressableScale
                key={item.path}
                style={[styles.quickChip, active && styles.quickChipActive]}
                onPress={() => void handleQuickJump(item.path)}
              >
                <AppIcon
                  name="folder"
                  size={12}
                  color={active ? ui.accentText : ui.textMuted}
                />
                <Text
                  numberOfLines={1}
                  style={[styles.quickChipText, active && { color: ui.accentText, fontWeight: '700' }]}
                >
                  {item.label}
                </Text>
              </PressableScale>
            );
          })}
        </ScrollView>
      )}

      {/* 文件夹树主体 */}
      <View style={styles.treeCard}>
        <View style={styles.treeToolbar}>
          <Text numberOfLines={1} style={styles.treeRootHint}>
            目录树 · {rootPath ? formatShortPath(rootPath) : '加载中…'}
          </Text>
          {rootListing?.parentPath ? (
            <PressableScale style={styles.parentBtn} onPress={() => void handleGoRootParent()}>
              <AppIcon name="chevronLeft" size={13} color={ui.accentText} />
              <Text style={styles.parentBtnText}>上一级</Text>
            </PressableScale>
          ) : null}
        </View>

        <ScrollView
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          style={{ maxHeight }}
          showsVerticalScrollIndicator={true}
        >
          {!rootPath ? (
            <View style={styles.loadingBox}>
              <ActivityIndicator size="small" color={ui.primary} />
              <Text style={styles.loadingText}>{errorText ?? '正在加载目录树…'}</Text>
            </View>
          ) : (
            renderNode(
              rootPath,
              rootPath === homePath ? '主目录 (~)' : formatProjectLabel(rootPath),
              0,
              Boolean(rootListing?.isGitRepo),
              true,
            )
          )}
        </ScrollView>
      </View>
    </View>
  );
}

export function DirectoryTreeSheet({
  visible,
  value,
  title = '选择工作目录',
  onSelect,
  onClose,
}: {
  visible: boolean;
  value: string;
  title?: string;
  onSelect: (path: string) => void;
  onClose: () => void;
}) {
  const { ui } = useAppTheme();
  const insets = useStableSafeAreaInsets();
  const styles = useMemo(() => createStyles(ui), [ui]);
  const [draft, setDraft] = useState(value);

  useEffect(() => {
    if (visible) setDraft(value);
  }, [visible, value]);

  return (
    <Sheet
      variant="bottom"
      visible={visible}
      onClose={onClose}
      contentStyle={[styles.sheetCard, { paddingBottom: Math.max(SPACING.xl, insets.bottom) }]}
    >
      <View style={styles.sheetHeader}>
        <Text style={styles.sheetTitle}>{title}</Text>
        <PressableScale style={styles.closeBtn} onPress={onClose}>
          <AppIcon name="close" size={18} color={ui.textMuted} />
        </PressableScale>
      </View>

      <DirectoryTreePicker value={draft} onChange={setDraft} maxHeight={340} />

      <View style={styles.sheetActions}>
        <PressableScale style={styles.cancelBtn} onPress={onClose}>
          <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.textSecondary }]}>取消</Text>
        </PressableScale>
        <PressableScale
          style={[styles.confirmBtn, { backgroundColor: ui.primary }]}
          onPress={() => {
            onSelect(draft);
            onClose();
          }}
        >
          <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.onPrimary }]}>使用此目录</Text>
        </PressableScale>
      </View>
    </Sheet>
  );
}

const createStyles = (ui: UiColors) =>
  StyleSheet.create({
    container: { gap: SPACING.sm },
    selectedBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: ui.surface,
      borderColor: ui.borderStrong,
      borderWidth: 1,
      borderRadius: RADIUS.sm,
      paddingHorizontal: SPACING.md,
      minHeight: 42,
    },
    selectedPathText: {
      flex: 1,
      color: ui.text,
      fontSize: 13,
      fontWeight: '600',
    },
    branchPill: {
      backgroundColor: ui.primarySoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: ui.primaryBorder,
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: RADIUS.sm,
      maxWidth: 110,
    },
    branchPillText: { color: ui.accentText, fontSize: 11, fontWeight: '600' },
    iconMiniBtn: {
      width: 32,
      height: 32,
      alignItems: 'center',
      justifyContent: 'center',
    },
    quickRow: { gap: 6, paddingVertical: 2 },
    quickChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: ui.surface,
      borderColor: ui.borderStrong,
      borderWidth: 1,
      paddingHorizontal: 10,
      height: 30,
      borderRadius: RADIUS.pill,
      maxWidth: 150,
    },
    quickChipActive: {
      borderColor: ui.primaryBorder,
      backgroundColor: ui.primarySoft,
    },
    quickChipText: { color: ui.textSecondary, fontSize: 12, fontWeight: '500' },
    treeCard: {
      backgroundColor: ui.surface,
      borderColor: ui.border,
      borderWidth: 1,
      borderRadius: RADIUS.md,
      overflow: 'hidden',
    },
    treeToolbar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: SPACING.md,
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: ui.borderDivider,
      backgroundColor: ui.surfaceElevated,
    },
    treeRootHint: { ...TYPOGRAPHY.caption, color: ui.textMuted, flex: 1 },
    parentBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    parentBtnText: { color: ui.accentText, fontSize: 12, fontWeight: '600' },
    treeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 40,
      paddingRight: SPACING.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: ui.borderDivider,
    },
    treeRowSelected: {
      backgroundColor: ui.primarySoft,
    },
    chevronHit: {
      width: 30,
      height: 36,
      alignItems: 'center',
      justifyContent: 'center',
    },
    folderMainHit: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      minHeight: 38,
      paddingVertical: 4,
    },
    folderName: { flex: 1, color: ui.text, fontSize: 14, fontWeight: '500' },
    gitBadge: {
      backgroundColor: ui.successSoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: ui.successBorder,
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: 5,
    },
    gitBadgeText: { color: ui.success, fontSize: 11, fontWeight: '600' },
    emptyChildText: {
      color: ui.textMuted,
      fontSize: 12,
      paddingVertical: 8,
    },
    loadingBox: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      paddingVertical: 24,
    },
    loadingText: { ...TYPOGRAPHY.caption, color: ui.textMuted },
    sheetCard: {
      backgroundColor: ui.surface,
      borderTopLeftRadius: RADIUS.xl,
      borderTopRightRadius: RADIUS.xl,
      paddingHorizontal: SPACING.xl,
      paddingTop: 4,
      gap: SPACING.md,
      ...modalElevation(ui),
    },
    sheetHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    sheetTitle: { ...TYPOGRAPHY.cardTitle, fontSize: 17, color: ui.text },
    closeBtn: {
      width: 36,
      height: 40,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sheetActions: {
      flexDirection: 'row',
      gap: SPACING.sm,
      marginTop: SPACING.xs,
    },
    cancelBtn: {
      flex: 1,
      height: 44,
      borderRadius: RADIUS.md,
      backgroundColor: ui.surface,
      borderWidth: 1,
      borderColor: ui.borderStrong,
      alignItems: 'center',
      justifyContent: 'center',
    },
    confirmBtn: {
      flex: 1.5,
      height: 44,
      borderRadius: RADIUS.md,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
