import React, { useEffect } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { DURATION, EASE } from '../../motion';
import { useAppReducedMotion } from '../../theme';

/**
 * GPU-composited progress / chart bar:
 * Layout size is fixed once from `percent`, while animation runs strictly via GPU
 * scaleX / scaleY with transformOrigin so zero Yoga layout passes occur per frame.
 */
export const AnimatedBar = React.memo(function AnimatedBar({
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
  const reduced = useAppReducedMotion();
  const target = Math.min(100, Math.max(0, percent));
  const progress = useSharedValue(reduced ? 1 : 0.02);

  useEffect(() => {
    if (reduced) {
      progress.value = 1;
      return;
    }
    const cappedDelay = Math.min(delay, 125);
    const anim = withTiming(1, { duration: DURATION.slow, easing: EASE.out });
    progress.value = cappedDelay > 0 ? withDelay(cappedDelay, anim) : anim;
  }, [target, delay, reduced, progress]);

  const animStyle = useAnimatedStyle(() => {
    'worklet';
    return axis === 'height'
      ? { transform: [{ scaleY: progress.value }] }
      : { transform: [{ scaleX: progress.value }] };
  }, [axis]);

  const sizeStyle: ViewStyle =
    axis === 'height'
      ? { height: `${target}%` as `${number}%`, transformOrigin: 'bottom' }
      : { width: `${target}%` as `${number}%`, transformOrigin: 'left' };

  return <Animated.View style={[style, sizeStyle, { backgroundColor: color }, animStyle]} />;
});
