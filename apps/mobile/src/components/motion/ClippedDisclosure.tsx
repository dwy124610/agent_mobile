import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { DURATION, EASE } from '../../motion';

export const ClippedDisclosure = React.memo(function ClippedDisclosure({
  expanded,
  reducedMotion,
  testID,
  contentStyle,
  children,
}: {
  expanded: boolean;
  reducedMotion: boolean;
  testID?: string;
  contentStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  const height = useSharedValue(0);
  // Only the clip height changes (180ms yt-erp collapsible contract).
  const progress = useDerivedValue(() => {
    const target = expanded ? 1 : 0;
    return reducedMotion
      ? target
      : withTiming(target, { duration: DURATION.base, easing: EASE.standard });
  });
  const animatedClip = useAnimatedStyle(() => ({
    height: height.value * progress.value,
    opacity: progress.value,
  }));
  return (
    <Animated.View
      style={[styles.clip, animatedClip]}
      pointerEvents={expanded ? 'auto' : 'none'}
      accessibilityElementsHidden={!expanded}
      importantForAccessibility={expanded ? 'auto' : 'no-hide-descendants'}
    >
      <View
        style={[styles.measure, contentStyle]}
        testID={testID}
        onLayout={(event) => {
          const next = event.nativeEvent.layout.height;
          if (Math.abs(height.value - next) > 0.5) {
            height.value = next;
          }
        }}
      >
        {children}
      </View>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  measure: { position: 'absolute', top: 0, left: 0, right: 0 },
});
