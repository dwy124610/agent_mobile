import React, { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { DURATION, EASE } from '../motion';
import { RADIUS, SPACING, TYPOGRAPHY, useAppReducedMotion, useAppTheme } from '../theme';
import { AppIcon } from './AppIcons';
import { ClippedDisclosure } from './motion/ClippedDisclosure';
import { PressableScale, PulseDot } from './motion';

export type SessionSectionKey = 'phone' | 'desktop' | 'history';

export const CollapsibleSessionSection = React.memo(function CollapsibleSessionSection({
  id,
  title,
  count,
  expanded,
  onToggle,
  separated = false,
  children,
}: {
  id: SessionSectionKey;
  title: string;
  count: number;
  expanded: boolean;
  onToggle: () => void;
  separated?: boolean;
  children: React.ReactNode;
}) {
  const { ui } = useAppTheme();
  const reduced = useAppReducedMotion();
  const progress = useSharedValue(expanded ? 1 : 0);

  useEffect(() => {
    const target = expanded ? 1 : 0;
    progress.value = reduced
      ? target
      : withTiming(target, { duration: DURATION.base, easing: EASE.standard });
  }, [expanded, progress, reduced]);

  const chevronStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${interpolate(progress.value, [0, 1], [-90, 0])}deg` }],
  }));

  const isActiveDesktop = id === 'desktop' && count > 0;

  return (
    <View style={separated && styles.separated}>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityValue={{ text: `${count} 项` }}
        accessibilityState={{ expanded }}
        accessibilityHint={expanded ? '收起这一组' : '展开这一组'}
        testID={`session-section-${id}-toggle`}
        style={styles.heading}
        scaleTo={0.99}
        haptic="light"
        onPress={onToggle}
      >
        <View style={styles.titleGroup}>
          {isActiveDesktop ? (
            <PulseDot color={ui.success} size={7} active />
          ) : (
            <View
              style={[
                styles.sectionMarker,
                { backgroundColor: id === 'history' ? ui.borderStrong : ui.primary },
              ]}
            />
          )}
          <Text style={[TYPOGRAPHY.sectionTitle, { color: ui.text, flexShrink: 1 }]}>{title}</Text>
        </View>
        <View
          style={[
            styles.countBadge,
            {
              backgroundColor: isActiveDesktop ? ui.successSoft : ui.surfaceElevated,
              borderColor: isActiveDesktop ? ui.successBorder : ui.borderDivider,
            },
          ]}
        >
          <Text
            style={[
              styles.countText,
              { color: isActiveDesktop ? ui.success : ui.textMuted },
            ]}
          >
            {count}
          </Text>
        </View>
        <Animated.View style={chevronStyle} pointerEvents="none">
          <AppIcon name="chevronDown" size={17} color={ui.textMuted} />
        </Animated.View>
      </PressableScale>
      <ClippedDisclosure
        expanded={expanded}
        reducedMotion={reduced}
        contentStyle={styles.spacing}
        testID={`session-section-${id}-content`}
      >
        {children}
      </ClippedDisclosure>
    </View>
  );
});

const styles = StyleSheet.create({
  separated: { marginTop: SPACING.md },
  heading: {
    minHeight: 42,
    paddingVertical: SPACING.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  titleGroup: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 },
  sectionMarker: {
    width: 3.5,
    height: 15,
    borderRadius: RADIUS.pill,
  },
  countBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  countText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  spacing: { paddingTop: SPACING.xs, paddingBottom: SPACING.sm },
});
