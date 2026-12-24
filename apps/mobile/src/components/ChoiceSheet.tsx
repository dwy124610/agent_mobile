import { AgentIcon } from './AgentIcon';
import React from 'react';
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useStableSafeAreaInsets } from '../layoutHooks';
import { RADIUS, SPACING, TYPOGRAPHY, modalElevation, useAppTheme } from '../theme';
import { AppIcon, type AppIconName } from './AppIcons';
import { PressableScale, Sheet } from './motion';

type Choice = {
  id: string;
  label: string;
  agentId?: string;
  icon?: AppIconName;
  note?: string;
  badge?: number;
  badgeTone?: 'danger' | 'warning' | 'success' | 'primary';
  selected?: boolean;
  onPress: () => void;
};

export const ChoiceSheet = React.memo(function ChoiceSheet({
  visible,
  onClose,
  title,
  testID,
  choices,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  testID: string;
  choices: Choice[];
}) {
  const { ui } = useAppTheme();
  const insets = useStableSafeAreaInsets();
  const { height } = useWindowDimensions();
  return (
    <Sheet
      variant="bottom"
      backdrop="quiet"
      visible={visible}
      onClose={onClose}
      hideGrabber
      contentStyle={[
        styles.panel,
        modalElevation(ui),
        {
          backgroundColor: ui.surface,
          marginLeft: 12 + insets.left,
          marginRight: 12 + insets.right,
          marginBottom: Math.max(10, insets.bottom + 6),
          maxHeight: Math.max(0, height - insets.top - insets.bottom - 28),
        },
      ]}
    >
      <View testID={testID} accessibilityViewIsModal style={styles.content}>
        <View style={[styles.heading, { borderBottomColor: ui.borderDivider }]}>
          <Text accessibilityRole="header" style={[TYPOGRAPHY.cardTitle, { flex: 1, color: ui.text }]}>
            {title}
          </Text>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={'关闭' + title}
            testID={testID + '-close'}
            onPress={onClose}
            style={styles.close}
            scaleTo={0.95}
          >
            <AppIcon name="close" color={ui.textMuted} size={18} />
          </PressableScale>
        </View>
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.list}
          contentInsetAdjustmentBehavior="never"
          automaticallyAdjustContentInsets={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          {choices.map((item) => {
            const color = item.selected ? ui.accentText : ui.text;
            return (
              <PressableScale
                key={item.id}
                testID={item.id}
                accessibilityRole="button"
                accessibilityState={item.selected === undefined ? undefined : { selected: item.selected }}
                onPress={item.onPress}
                scaleTo={0.985}
                style={[
                  styles.row,
                  item.selected && {
                    backgroundColor: ui.primarySoft,
                    borderWidth: 1,
                    borderColor: ui.primaryBorder,
                  },
                ]}
              >
                {item.agentId && <AgentIcon id={item.agentId} />}
                {item.icon && (
                  <AppIcon
                    name={item.icon}
                    size={18}
                    color={item.selected ? ui.accentText : ui.textSecondary}
                  />
                )}
                <View style={styles.label}>
                  <Text style={[TYPOGRAPHY.bodyMedium, { color }]}>{item.label}</Text>
                  {item.note && (
                    <Text style={[TYPOGRAPHY.caption, { color: ui.textMuted }]}>{item.note}</Text>
                  )}
                </View>
                {!!item.badge && (() => {
                  const tone = item.badgeTone;
                  const fg =
                    tone === 'danger'
                      ? ui.danger
                      : tone === 'warning'
                        ? ui.warning
                        : tone === 'success'
                          ? ui.success
                          : ui.accentText;
                  const bg =
                    tone === 'danger'
                      ? ui.dangerSoft
                      : tone === 'warning'
                        ? ui.warningSoft
                        : tone === 'success'
                          ? ui.successSoft
                          : tone === 'primary'
                            ? ui.primarySoft
                            : undefined;
                  return (
                    <View style={bg ? [styles.badgePill, { backgroundColor: bg }] : undefined}>
                      <Text
                        style={[
                          TYPOGRAPHY.caption,
                          { color: fg, fontWeight: bg ? '700' : '500', fontVariant: ['tabular-nums'] },
                        ]}
                      >
                        {item.badge}
                      </Text>
                    </View>
                  );
                })()}
                {item.selected && <AppIcon name="check" size={17} color={ui.accentText} />}
              </PressableScale>
            );
          })}
        </ScrollView>
      </View>
    </Sheet>
  );
});

const styles = StyleSheet.create({
  panel: { flexShrink: 1, borderRadius: RADIUS.lg },
  content: { flexShrink: 1, paddingHorizontal: SPACING.md, paddingTop: SPACING.xs, paddingBottom: SPACING.md },
  heading: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: SPACING.sm,
    paddingBottom: 6,
    marginBottom: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: SPACING.sm,
  },
  close: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: RADIUS.pill },
  scroll: { flexGrow: 0, flexShrink: 1 },
  list: { gap: 3 },
  row: {
    minHeight: 46,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: 7,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  label: { flex: 1 },
  badgePill: {
    minWidth: 24,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
  },
});
