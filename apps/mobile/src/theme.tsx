import React, { createContext, useContext, useMemo } from 'react';
import { Platform, useColorScheme } from 'react-native';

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
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  pill: 999,
} as const;

export const TYPOGRAPHY = {
  pageTitle: { fontSize: 24, fontWeight: '700' as const, lineHeight: 31, letterSpacing: -0.4 },
  sectionTitle: { fontSize: 17, fontWeight: '600' as const, lineHeight: 23 },
  cardTitle: { fontSize: 16, fontWeight: '700' as const, lineHeight: 22 },
  body: { fontSize: 16, fontWeight: '400' as const, lineHeight: 24 },
  bodyMedium: { fontSize: 15, fontWeight: '600' as const, lineHeight: 21 },
  caption: { fontSize: 13, fontWeight: '400' as const, lineHeight: 18 },
  mono: { fontSize: 13, lineHeight: 19, fontFamily: MONO_FONT },
} as const;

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
