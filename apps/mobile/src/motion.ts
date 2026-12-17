import * as Haptics from 'expo-haptics';
import { Easing, FadeIn, FadeInDown } from 'react-native-reanimated';

export const SPRING = {
  press: { damping: 20, stiffness: 420, mass: 0.6 },
  snappy: { damping: 22, stiffness: 300, mass: 0.8 },
  gentle: { damping: 26, stiffness: 180, mass: 1 },
  bouncy: { damping: 14, stiffness: 220, mass: 0.9 },
} as const;

export const EASE = {
  out: Easing.bezier(0.22, 1, 0.36, 1),
  standard: Easing.bezier(0.28, 0.11, 0.32, 1),
} as const;

export const DURATION = {
  fast: 160,
  base: 260,
  slow: 420,
} as const;

// Haptics are best-effort feedback; unsupported hardware rejects and that must not surface as an error.
export const haptic = {
  selection: () => {
    void Haptics.selectionAsync().catch(() => {});
  },
  light: () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  },
  medium: () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  },
  success: () => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  },
  warning: () => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
  },
};

export const enterUp = (i = 0) =>
  FadeInDown.duration(DURATION.slow)
    .delay(Math.min(i, 8) * 45)
    .easing(EASE.out);

export const enterFade = FadeIn.duration(DURATION.base).easing(EASE.out);
