import React, { useEffect } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { EASE } from '../../motion';

export function AnimatedBar({
  percent,
  color,
  style,
  delay = 0,
  axis = 'width',
}: {
  percent: number;
  color: string;
  style?: StyleProp<ViewStyle>;
  delay?: number;
  axis?: 'width' | 'height';
}) {
  const reduced = useReducedMotion();
  const target = Math.min(100, Math.max(0, percent));
  const v = useSharedValue(reduced ? target : 0);

  useEffect(() => {
    if (reduced) {
      v.value = target;
      return;
    }
    const anim = withTiming(target, { duration: 700, easing: EASE.out });
    v.value = delay > 0 ? withDelay(delay, anim) : anim;
  }, [target, delay, reduced, v]);

  const animStyle = useAnimatedStyle(() => {
    'worklet';
    const pct = `${v.value}%` as `${number}%`;
    return axis === 'height' ? { height: pct } : { width: pct };
  }, [axis]);

  return <Animated.View style={[style, { backgroundColor: color }, animStyle]} />;
}
