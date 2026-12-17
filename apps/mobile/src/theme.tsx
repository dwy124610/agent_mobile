import React, { createContext, useContext, useMemo } from 'react';
import { Platform, StyleSheet, useColorScheme, type ViewStyle } from 'react-native';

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
  sm: 10,
  md: 14,
  lg: 20,
  xl: 28,
  pill: 999,
} as const;

export const TYPOGRAPHY = {
  pageTitle: { fontSize: 30, fontWeight: '700' as const, lineHeight: 36, letterSpacing: -0.6 },
  sectionTitle: { fontSize: 17, fontWeight: '600' as const, lineHeight: 23 },
  cardTitle: { fontSize: 17, fontWeight: '700' as const, lineHeight: 22 },
  body: { fontSize: 16, fontWeight: '400' as const, lineHeight: 24 },
  bodyMedium: { fontSize: 15, fontWeight: '600' as const, lineHeight: 21 },
  caption: { fontSize: 13, fontWeight: '400' as const, lineHeight: 18 },
  mono: { fontSize: 13, lineHeight: 19, fontFamily: MONO_FONT },
} as const;

export function cardElevation(ui: UiColors): ViewStyle {
  return ui.isDark
    ? { borderWidth: StyleSheet.hairlineWidth, borderColor: ui.border, borderCurve: 'continuous' }
    : {
        borderWidth: 0,
        borderCurve: 'continuous',
        shadowColor: '#000',
        shadowOpacity: 0.06,
        shadowRadius: 14,
        shadowOffset: { width: 0, height: 4 },
      };
}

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

export function ThemeProvider({
  mode,
  children,
}: {
  mode: AppThemeMode;
  children: React.ReactNode;
}) {
  const systemScheme = useColorScheme();
  const value = useMemo<ThemeContextValue>(() => {
    const ui = resolveUiPalette(mode, systemScheme);
    return { ui, mode, isDark: ui.isDark };
  }, [mode, systemScheme]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useAppTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
