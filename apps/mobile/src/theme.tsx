import React, { createContext, useContext, useMemo } from 'react';
import { Platform, StyleSheet, useColorScheme, type ViewStyle } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { DARK_UI, resolveUiPalette, type UiColors, type AppThemeMode } from './palettes';
export * from './palettes';

export const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
} as const;

export const RADIUS = {
  sm: 6,
  md: 10,
  lg: 12,
  xl: 18,
  pill: 999,
} as const;

export const TYPOGRAPHY = {
  pageTitle: { fontSize: 26, fontWeight: '700' as const, lineHeight: 32, letterSpacing: -0.5 },
  sectionTitle: { fontSize: 16, fontWeight: '600' as const, lineHeight: 22 },
  cardTitle: { fontSize: 15.5, fontWeight: '600' as const, lineHeight: 21 },
  body: { fontSize: 15, fontWeight: '400' as const, lineHeight: 22 },
  bodyMedium: { fontSize: 14.5, fontWeight: '600' as const, lineHeight: 20 },
  caption: { fontSize: 13, fontWeight: '400' as const, lineHeight: 18 },
  mono: { fontSize: 13, lineHeight: 19, fontFamily: MONO_FONT },
} as const;

/**
 * yt-erp calm card framing:
 * Pure white (or deep slate) surface with crisp 1px hairline border and ultra-subtle 1px micro-shadow
 * so cards sit naturally on the canvas rather than floating abruptly.
 */
export function cardElevation(ui: UiColors): ViewStyle {
  return ui.isDark
    ? {
        borderWidth: 1,
        borderColor: ui.border,
        borderCurve: 'continuous',
      }
    : {
        borderWidth: 1,
        borderColor: ui.border,
        borderCurve: 'continuous',
        shadowColor: '#0F172A',
        shadowOpacity: 0.03,
        shadowRadius: 4,
        shadowOffset: { width: 0, height: 1 },
        elevation: 1,
      };
}

/** Elevated floating surface for modals, sheets, and toast banners. */
export function modalElevation(ui: UiColors): ViewStyle {
  return ui.isDark
    ? {
        borderWidth: 1,
        borderColor: ui.borderStrong,
        borderCurve: 'continuous',
        shadowColor: '#000000',
        shadowOpacity: 0.45,
        shadowRadius: 24,
        shadowOffset: { width: 0, height: 10 },
        elevation: 10,
      }
    : {
        borderWidth: 1,
        borderColor: ui.border,
        borderCurve: 'continuous',
        shadowColor: '#0F172A',
        shadowOpacity: 0.12,
        shadowRadius: 24,
        shadowOffset: { width: 0, height: 10 },
        elevation: 8,
      };
}

export const HAIRLINE = StyleSheet.hairlineWidth;

interface ThemeContextValue {
  ui: UiColors;
  mode: AppThemeMode;
  isDark: boolean;
}

const ThemeContext = createContext<ThemeContextValue>({
  ui: DARK_UI,
  mode: 'system',
  isDark: true,
});

const ReducedMotionContext = createContext<boolean>(false);

export function ThemeProvider({
  mode,
  children,
}: {
  mode: AppThemeMode;
  children: React.ReactNode;
}) {
  const systemScheme = useColorScheme();
  const reducedMotion = useReducedMotion();
  const value = useMemo<ThemeContextValue>(() => {
    const ui = resolveUiPalette(mode, systemScheme);
    return { ui, mode, isDark: ui.isDark };
  }, [mode, systemScheme]);

  return (
    <ReducedMotionContext.Provider value={reducedMotion}>
      <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
    </ReducedMotionContext.Provider>
  );
}

export function useAppTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}

/** Shared root-level reduced-motion flag so buttons/rows don't subscribe individually. */
export function useAppReducedMotion(): boolean {
  return useContext(ReducedMotionContext);
}
