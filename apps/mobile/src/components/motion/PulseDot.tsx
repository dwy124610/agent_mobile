import React, { useEffect } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { EASE } from '../../motion';
import { useAppReducedMotion } from '../../theme';

export const PulseDot = React.memo(function PulseDot({
  color,
  size = 8,
  active = true,
  ringScale = 2.2,
  style,
}: {
  color: string;
  size?: number;
  active?: boolean;
  ringScale?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const reduced = useAppReducedMotion();
  const scale = useSharedValue(1);
  const ringOpacity = useSharedValue(0);
  const showPulse = active && !reduced;

  useEffect(() => {
    cancelAnimation(scale);
    cancelAnimation(ringOpacity);
    if (!showPulse) {
      scale.value = 1;
      ringOpacity.value = 0;
      return;
    }
    scale.value = 1;
    ringOpacity.value = 0.42;
    scale.value = withRepeat(
      withTiming(ringScale, { duration: 1800, easing: EASE.out }),
      -1,
      false,
    );
    ringOpacity.value = withRepeat(
      withTiming(0, { duration: 1800, easing: EASE.out }),
      -1,
      false,
    );
    return () => {
      cancelAnimation(scale);
      cancelAnimation(ringOpacity);
    };
  }, [showPulse, ringScale, scale, ringOpacity]);

  const ringStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      opacity: ringOpacity.value,
      transform: [{ scale: scale.value }],
    };
  });

  return (
    <View style={[styles.wrap, { width: size, height: size }, style]}>
      {showPulse && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.ring,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              borderColor: color,
            },
            ringStyle,
          ]}
        />
      )}
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: color,
        }}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  ring: {
    position: 'absolute',
    borderWidth: 1.5,
  },
});
