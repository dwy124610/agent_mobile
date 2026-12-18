import React, { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { DURATION, EASE } from '../motion';
import { RADIUS, SPACING, TYPOGRAPHY, useAppTheme } from '../theme';
import { AppIcon } from './AppIcons';
import { PressableScale, PulseDot } from './motion';

export type SessionSectionKey = 'phone' | 'desktop' | 'history';

export function CollapsibleSessionSection({
  id, title, count, expanded, onToggle, separated = false, children,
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
  const reduced = useReducedMotion();
  const height = useSharedValue(0);
  const progress = useSharedValue(expanded ? 1 : 0);

  useEffect(() => {
    const target = expanded ? 1 : 0;
    progress.value = reduced
      ? target
      : withTiming(target, { duration: DURATION.base, easing: EASE.standard });
  }, [expanded, progress, reduced]);

  const clipStyle = useAnimatedStyle(() => ({
    height: height.value * progress.value,
    overflow: height.value > 0 && progress.value >= 1 ? 'visible' : 'hidden',
  }));
  const chevronStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${interpolate(progress.value, [0, 1], [-90, 0])}deg` }],
  }));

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
        scaleTo={0.985}
        haptic="light"
        onPress={onToggle}
      >
        <View style={styles.titleGroup}>
          {id === 'desktop' && count > 0 && <PulseDot color={ui.success} size={7} active />}
          <Text style={[TYPOGRAPHY.sectionTitle, { color: ui.text, flexShrink: 1 }]}>{title}</Text>
        </View>
        <Text style={[styles.count, {
          backgroundColor: id === 'desktop' && count > 0 ? ui.successSoft : ui.surfaceElevated,
          color: id === 'desktop' && count > 0 ? ui.success : ui.textMuted,
        }]}>{count}</Text>
        <Animated.View style={chevronStyle} pointerEvents="none">
          <AppIcon name="chevronDown" size={19} color={ui.textSecondary} />
        </Animated.View>
      </PressableScale>
      <Animated.View
        style={clipStyle}
        pointerEvents={expanded ? 'auto' : 'none'}
        accessibilityElementsHidden={!expanded}
        importantForAccessibility={expanded ? 'auto' : 'no-hide-descendants'}
      >
        <View style={styles.inner} onLayout={event => { height.value = event.nativeEvent.layout.height; }}
          testID={`session-section-${id}-content`}>
          {children}
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  separated: { marginTop: SPACING.md },
  heading: {
    minHeight: 44,
    paddingVertical: SPACING.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  titleGroup: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6 },
  count: {
    ...TYPOGRAPHY.caption,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
    overflow: 'hidden',
  },
  // Measure the intrinsic content, not the height of its clipping parent.
  inner: { position: 'absolute', top: 0, left: 0, right: 0, paddingTop: SPACING.xs, paddingBottom: SPACING.sm },
});
