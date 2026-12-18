import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { BlurView } from 'expo-blur';
import {
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
} from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { DURATION, EASE, SPRING } from '../../motion';
import { SPACING, useAppTheme } from '../../theme';

export function Sheet({
  visible,
  onClose,
  onDismiss,
  variant = 'bottom',
  backdrop: backdropKind = 'blur',
  hideGrabber = false,
  contentStyle,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  onDismiss?: () => void;
  variant?: 'bottom' | 'center';
  backdrop?: 'blur' | 'quiet';
  hideGrabber?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  const { ui, isDark } = useAppTheme();
  const { height } = useWindowDimensions();
  const reduced = useReducedMotion();
  const [mounted, setMounted] = useState(visible);

  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const triggerClose = useCallback(() => {
    onCloseRef.current();
  }, []);

  const finishClose = useCallback(() => {
    if (!visibleRef.current) {
      setMounted(false);
    }
  }, []);

  const backdrop = useSharedValue(visible ? 1 : 0);
  const translateY = useSharedValue(variant === 'bottom' ? (visible ? 0 : height) : 0);
  const drag = useSharedValue(0);
  const centerScale = useSharedValue(variant === 'center' ? (visible ? 1 : 0.92) : 1);
  const centerOpacity = useSharedValue(variant === 'center' ? (visible ? 1 : 0) : 1);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      drag.value = 0;
      if (reduced) {
        backdrop.value = 1;
        translateY.value = 0;
        centerScale.value = 1;
        centerOpacity.value = 1;
        return;
      }
      backdrop.value = withTiming(1, { duration: DURATION.base, easing: EASE.out });
      if (variant === 'bottom') {
        translateY.value = height;
        translateY.value = withSpring(0, SPRING.snappy);
      } else {
        centerScale.value = 0.92;
        centerOpacity.value = 0;
        centerScale.value = withSpring(1, SPRING.snappy);
        centerOpacity.value = withTiming(1, { duration: DURATION.base, easing: EASE.out });
      }
      return;
    }

    if (!mounted) return;
    if (reduced) {
      backdrop.value = 0;
      setMounted(false);
      return;
    }

    backdrop.value = withTiming(0, { duration: 220, easing: EASE.standard });
    if (variant === 'bottom') {
      translateY.value = withTiming(
        height,
        { duration: 220, easing: EASE.standard },
        (finished) => {
          if (finished) {
            scheduleOnRN(finishClose);
          }
        },
      );
    } else {
      centerScale.value = withTiming(0.94, { duration: 180, easing: EASE.standard });
      centerOpacity.value = withTiming(
        0,
        { duration: 180, easing: EASE.standard },
        (finished) => {
          if (finished) {
            scheduleOnRN(finishClose);
          }
        },
      );
    }
  }, [
    visible,
    mounted,
    variant,
    height,
    reduced,
    backdrop,
    translateY,
    drag,
    centerScale,
    centerOpacity,
    finishClose,
  ]);

  const pan = usePanGesture({
    onUpdate: (e) => {
      'worklet';
      drag.value = Math.max(0, e.translationY);
    },
    onDeactivate: (e) => {
      'worklet';
      if (e.translationY > 120 || e.velocityY > 800) {
        scheduleOnRN(triggerClose);
      } else {
        drag.value = withSpring(0, SPRING.snappy);
      }
    },
  });

  const backdropStyle = useAnimatedStyle(() => {
    'worklet';
    return { opacity: backdrop.value };
  });

  const cardAnimStyle = useAnimatedStyle(() => {
    'worklet';
    if (variant === 'bottom') {
      return {
        transform: [{ translateY: Math.max(0, translateY.value + drag.value) }],
      };
    }
    return {
      opacity: centerOpacity.value,
      transform: [{ scale: centerScale.value }],
    };
  }, [variant]);

  if (!mounted) return null;

  const isBottom = variant === 'bottom';

  return (
    <Modal
      visible={mounted}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={onClose}
      onDismiss={onDismiss}
    >
      <GestureHandlerRootView style={styles.root}>
        <Animated.View style={[StyleSheet.absoluteFill, backdropStyle]}>
          {backdropKind === 'blur' && <BlurView
            tint={isDark ? 'dark' : 'light'}
            intensity={25}
            style={StyleSheet.absoluteFill}
          />}
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: ui.scrim, opacity: backdropKind === 'quiet' ? 0.68 : 1 }]} />
          <Pressable
            style={StyleSheet.absoluteFill}
            accessibilityLabel="关闭弹窗"
            onPress={() => {
              Keyboard.dismiss();
              onClose();
            }}
          />
        </Animated.View>

        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[
            styles.container,
            isBottom ? styles.bottomAlign : styles.centerAlign,
          ]}
          pointerEvents="box-none"
        >
          <Animated.View style={[contentStyle, styles.curve, cardAnimStyle]}>
            {isBottom && !hideGrabber && (
              <GestureDetector gesture={pan}>
                <Pressable accessible={false} style={styles.grabberArea} onPress={Keyboard.dismiss}>
                  <View style={[styles.grabber, { backgroundColor: ui.borderStrong }]} />
                </Pressable>
              </GestureDetector>
            )}
            {children}
          </Animated.View>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  container: { flex: 1 },
  bottomAlign: { justifyContent: 'flex-end' },
  centerAlign: { justifyContent: 'center', padding: SPACING.xl },
  curve: { borderCurve: 'continuous' },
  grabberArea: {
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: -4,
  },
  grabber: {
    width: 36,
    height: 5,
    borderRadius: 2.5,
  },
});
