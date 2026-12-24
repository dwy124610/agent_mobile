import * as Haptics from 'expo-haptics';
import { Easing, FadeIn, FadeInDown } from 'react-native-reanimated';

/**
 * Motion tokens aligned with yt-erp's clear, non-sluggish motion contract:
 * - Press feedback: 80ms, subtle 0.98 scale
 * - Micro/peer fade: 120ms
 * - Exit faster than enter: 130ms exit vs 180-220ms enter
 * - Fluid, non-bouncy springs for high-craft predictability
 */
export const SPRING = {
  press: { damping: 24, stiffness: 520, mass: 0.5 },
  snappy: { damping: 28, stiffness: 360, mass: 0.7 },
  fluid: { damping: 30, stiffness: 280, mass: 0.85 },
  gentle: { damping: 30, stiffness: 220, mass: 0.95 },
} as const;

export const EASE = {
  standard: Easing.bezier(0.2, 0, 0, 1),
  out: Easing.bezier(0, 0, 0.2, 1),
  leave: Easing.bezier(0.4, 0, 1, 1),
  fluid: Easing.bezier(0.22, 1, 0.36, 1),
} as const;

export const DURATION = {
  press: 80,
  micro: 120,
  exitFast: 130,
  fast: 140,
  base: 180,
  modalEnter: 220,
  slow: 260,
  metric: 360,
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

/**
 * yt-erp stagger enter: 25ms per item capped at 125ms (max 5 delayed items),
 * 220ms fluid deceleration. Only use for initial visible sections (idx < 6).
 */
export const enterUp = (i = 0) =>
  FadeInDown.duration(DURATION.modalEnter)
    .delay(Math.min(i, 5) * 25)
    .easing(EASE.out);

export const enterFade = FadeIn.duration(DURATION.micro).easing(EASE.out);
