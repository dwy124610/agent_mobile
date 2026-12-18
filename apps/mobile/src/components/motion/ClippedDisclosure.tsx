import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { DURATION, EASE } from '../../motion';

export function ClippedDisclosure({ expanded, reducedMotion, testID, contentStyle, children }: {
  expanded: boolean;
  reducedMotion: boolean;
  testID?: string;
  contentStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  const height = useSharedValue(0);
  // Only the clip height changes. Siblings follow normal layout without a
  // second spring and the absolutely positioned content measures at full size.
  const progress = useDerivedValue(() => {
    const target = expanded ? 1 : 0;
    return reducedMotion ? target : withTiming(target, { duration: DURATION.fast, easing: EASE.standard });
  });
  const animatedClip = useAnimatedStyle(() => ({ height: height.value * progress.value }));
  return (
    <Animated.View style={[styles.clip, animatedClip]} pointerEvents={expanded ? 'auto' : 'none'}
      accessibilityElementsHidden={!expanded} importantForAccessibility={expanded ? 'auto' : 'no-hide-descendants'}>
      <View style={[styles.measure, contentStyle]} testID={testID}
        onLayout={event => { height.value = event.nativeEvent.layout.height; }}>
        {children}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  measure: { position: 'absolute', top: 0, left: 0, right: 0 },
});
