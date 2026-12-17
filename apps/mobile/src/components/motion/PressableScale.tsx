import React, { useCallback } from 'react';
import {
  Pressable,
  StyleSheet,
  type GestureResponderEvent,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { SPRING, haptic as hapticApi } from '../../motion';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export type HapticKind = keyof typeof hapticApi;

export type PressableScaleProps = Omit<PressableProps, 'style'> & {
  style?: StyleProp<ViewStyle>;
  activeOpacity?: number;
  scaleTo?: number;
  haptic?: HapticKind;
};

export function PressableScale({
  style,
  activeOpacity = 0.9,
  scaleTo = 0.96,
  haptic,
  disabled,
  onPress,
  onPressIn,
  onPressOut,
  ...rest
}: PressableScaleProps) {
  const reduced = useReducedMotion();
  const scale = useSharedValue(1);
  const pressOpacity = useSharedValue(1);
  const noFeedback = activeOpacity === 1;

  const flat = StyleSheet.flatten(style);
  const baseOpacity = typeof flat?.opacity === 'number' ? flat.opacity : 1;

  const handlePressIn = useCallback(
    (e: GestureResponderEvent) => {
      if (!noFeedback && !disabled) {
        if (!reduced) {
          scale.value = withSpring(scaleTo, SPRING.press);
        }
        pressOpacity.value = withTiming(activeOpacity, { duration: 90 });
      }
      onPressIn?.(e);
    },
    [noFeedback, disabled, reduced, scale, scaleTo, pressOpacity, activeOpacity, onPressIn],
  );

  const handlePressOut = useCallback(
    (e: GestureResponderEvent) => {
      if (!noFeedback) {
        if (!reduced) {
          scale.value = withSpring(1, SPRING.press);
        }
        pressOpacity.value = withTiming(1, { duration: 140 });
      }
      onPressOut?.(e);
    },
    [noFeedback, reduced, scale, pressOpacity, onPressOut],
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
      opacity: baseOpacity * pressOpacity.value,
    };
  }, [noFeedback, baseOpacity]);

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
}
