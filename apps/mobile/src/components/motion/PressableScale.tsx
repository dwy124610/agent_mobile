import React, { useCallback } from 'react';
import {
  Pressable,
  type GestureResponderEvent,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { DURATION, EASE, haptic as hapticApi } from '../../motion';
import { useAppReducedMotion } from '../../theme';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export type HapticKind = keyof typeof hapticApi;

export type PressableScaleProps = Omit<PressableProps, 'style'> & {
  style?: StyleProp<ViewStyle>;
  activeOpacity?: number;
  scaleTo?: number;
  haptic?: HapticKind;
};

/**
 * Ultra-lightweight UI-thread press surface:
 * - Zero StyleSheet.flatten() allocations per render
 * - Reads reduced-motion from root context (0 per-button subscriptions)
 * - yt-erp 80ms crisp press feedback (default scale 0.98)
 */
export const PressableScale = React.memo(function PressableScale({
  style,
  activeOpacity = 0.88,
  scaleTo = 0.98,
  haptic,
  disabled,
  onPress,
  onPressIn,
  onPressOut,
  ...rest
}: PressableScaleProps) {
  const reduced = useAppReducedMotion();
  const scale = useSharedValue(1);
  const pressOpacity = useSharedValue(1);
  const noFeedback = activeOpacity === 1 && scaleTo === 1;

  const handlePressIn = useCallback(
    (e: GestureResponderEvent) => {
      if (!noFeedback && !disabled) {
        if (!reduced && scaleTo !== 1) {
          scale.value = withTiming(scaleTo, { duration: DURATION.press, easing: EASE.standard });
        }
        if (activeOpacity !== 1) {
          pressOpacity.value = withTiming(activeOpacity, { duration: DURATION.press, easing: EASE.standard });
        }
      }
      onPressIn?.(e);
    },
    [noFeedback, disabled, reduced, scale, scaleTo, pressOpacity, activeOpacity, onPressIn],
  );

  const handlePressOut = useCallback(
    (e: GestureResponderEvent) => {
      if (!noFeedback) {
        if (!reduced && scaleTo !== 1) {
          scale.value = withTiming(1, { duration: DURATION.micro, easing: EASE.out });
        }
        if (activeOpacity !== 1) {
          pressOpacity.value = withTiming(1, { duration: DURATION.micro, easing: EASE.out });
        }
      }
      onPressOut?.(e);
    },
    [noFeedback, reduced, scale, scaleTo, pressOpacity, activeOpacity, onPressOut],
  );

  const handlePress = useCallback(
    (e: GestureResponderEvent) => {
      if (haptic) {
        hapticApi[haptic]();
      }
      onPress?.(e);
    },
    [haptic, onPress],
  );

  const animatedStyle = useAnimatedStyle(() => {
    'worklet';
    if (noFeedback) return {};
    return {
      transform: [{ scale: scale.value }],
      opacity: pressOpacity.value,
    };
  }, [noFeedback]);

  return (
    <AnimatedPressable
      {...rest}
      disabled={disabled}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      onPress={handlePress}
      style={[style, animatedStyle]}
    />
  );
});
