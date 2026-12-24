export type AppThemeMode = 'system' | 'light' | 'dark';

export type TerminalThemeId =
  | 'ghostty_dark'
  | 'tokyo_night'
  | 'catppuccin'
  | 'clean_light'
  | 'solarized_light';

export interface TerminalPalette {
  id: TerminalThemeId;
  name: string;
  isDark: boolean;
  bg: string;
  fg: string;
  cursor: string;
  selection: string;
  ansi: [
    string, string, string, string, string, string, string, string,
    string, string, string, string, string, string, string, string,
  ];
}

export const TERMINAL_THEMES: Record<TerminalThemeId, TerminalPalette> = {
  ghostty_dark: {
    id: 'ghostty_dark',
    name: 'Ghostty Dark',
    isDark: true,
    bg: '#0D1117',
    fg: '#E6EDF3',
    cursor: '#58A6FF',
    selection: 'rgba(88,166,255,0.28)',
    ansi: [
      '#21262D', '#FF7B72', '#3FB950', '#D29922', '#58A6FF', '#BC8CFF', '#39C5CF', '#B1BAC4',
      '#484F58', '#FFA198', '#56D364', '#E3B341', '#79C0FF', '#D2A8FF', '#56D4DD', '#FFFFFF',
    ],
  },
  tokyo_night: {
    id: 'tokyo_night',
    name: 'Tokyo Night',
    isDark: true,
    bg: '#1A1B26',
    fg: '#C0CAF5',
    cursor: '#7AA2F7',
    selection: 'rgba(122,162,247,0.28)',
    ansi: [
      '#15161E', '#F7768E', '#9ECE6A', '#E0AF68', '#7AA2F7', '#BB9AF7', '#7DCFFF', '#A9B1D6',
      '#414868', '#F7768E', '#9ECE6A', '#E0AF68', '#7AA2F7', '#BB9AF7', '#7DCFFF', '#C0CAF5',
    ],
  },
  catppuccin: {
    id: 'catppuccin',
    name: 'Catppuccin Mocha',
    isDark: true,
    bg: '#1E1E2E',
    fg: '#CDD6F4',
    cursor: '#F5E0DC',
    selection: 'rgba(137,180,250,0.25)',
    ansi: [
      '#45475A', '#F38BA8', '#A6E3A1', '#F9E2AF', '#89B4FA', '#F5C2E7', '#94E2D5', '#BAC2DE',
      '#585B70', '#F38BA8', '#A6E3A1', '#F9E2AF', '#89B4FA', '#F5C2E7', '#94E2D5', '#A6ADC8',
    ],
  },
  clean_light: {
    id: 'clean_light',
    name: 'Clean Light',
    isDark: false,
    bg: '#FFFFFF',
    fg: '#0F172A',
    cursor: '#1D5BFF',
    selection: 'rgba(29,91,255,0.16)',
    ansi: [
      '#0F172A', '#DC2626', '#16A34A', '#CA8A04', '#1D5BFF', '#7C3AED', '#0891B2', '#64748B',
      '#475569', '#EF4444', '#22C55E', '#EAB308', '#3B82F6', '#9333EA', '#06B6D4', '#0F172A',
    ],
  },
  solarized_light: {
    id: 'solarized_light',
    name: 'Solarized Light',
    isDark: false,
    bg: '#FDF6E3',
    fg: '#073642',
    cursor: '#268BD2',
    selection: 'rgba(38,139,210,0.22)',
    ansi: [
      '#073642', '#DC322F', '#859900', '#B58900', '#268BD2', '#D33682', '#2AA198', '#EEE8D5',
      '#002B36', '#CB4B16', '#586E75', '#657B83', '#839496', '#6C71C4', '#93A1A1', '#FDF6E3',
    ],
  },
};

export interface UiColors {
  isDark: boolean;
  bg: string;
  surface: string;
  surfaceElevated: string;
  surfaceSubtle: string;
  border: string;
  borderDivider: string;
  borderStrong: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  primary: string;
  primarySoft: string;
  primaryBorder: string;
  onPrimary: string;
  success: string;
  successSoft: string;
  successBorder: string;
  warning: string;
  warningSoft: string;
  warningBorder: string;
  onWarning: string;
  danger: string;
  dangerSoft: string;
  dangerBorder: string;
  codeBg: string;
  codeText: string;
  scrim: string;
  tabBarBg: string;
  tabActiveBg: string;
  diffAddBg: string;
  diffAddText: string;
  diffDelBg: string;
  diffDelText: string;
  accentText: string;
}

/**
 * Cool Slate Deep Navy companion palette (mirrors yt-erp's deep navy chrome):
 * Low-step tonal layering so dark cards integrate smoothly into the canvas without stark contrast jumps.
 */
export const DARK_UI: UiColors = {
  isDark: true,
  bg: '#0B1120',
  surface: '#101829',
  surfaceElevated: '#172236',
  surfaceSubtle: '#0E1627',
  border: '#1F2D45',
  borderDivider: '#192438',
  borderStrong: '#2E3F5C',
  text: '#F1F5F9',
  textSecondary: '#CBD5E1',
  textMuted: '#94A3B8',
  primary: '#3B82F6',
  primarySoft: 'rgba(59,130,246,0.16)',
  primaryBorder: 'rgba(96,165,250,0.34)',
  onPrimary: '#FFFFFF',
  success: '#34D399',
  successSoft: 'rgba(52,211,153,0.14)',
  successBorder: 'rgba(52,211,153,0.32)',
  warning: '#FBBF24',
  warningSoft: 'rgba(251,191,36,0.14)',
  warningBorder: 'rgba(251,191,36,0.32)',
  onWarning: '#0F172A',
  danger: '#FB7185',
  dangerSoft: 'rgba(251,113,133,0.14)',
  dangerBorder: 'rgba(251,113,133,0.32)',
  codeBg: '#080D19',
  codeText: '#E2E8F0',
  scrim: 'rgba(2,6,23,0.54)',
  tabBarBg: '#0E1627',
  tabActiveBg: 'rgba(59,130,246,0.18)',
  diffAddBg: 'rgba(16,185,129,0.18)',
  diffAddText: '#6EE7B7',
  diffDelBg: 'rgba(244,63,94,0.18)',
  diffDelText: '#FDA4AF',
  accentText: '#60A5FA',
};

/**
 * yt-erp Cool Slate + Royal Cobalt Light Palette:
 * Pure white unified canvas (#FFFFFF) + white hairline-bordered cards (#DCE3EE) + micro elevation.
 * Subtle slate tint (#F4F7FB) reserved only for functional micro-surfaces (chips, tracks, code blocks).
 */
export const LIGHT_UI: UiColors = {
  isDark: false,
  bg: '#FFFFFF',
  surface: '#FFFFFF',
  surfaceElevated: '#F4F7FB',
  surfaceSubtle: '#F8FAFC',
  border: '#DCE3EE',
  borderDivider: '#E8EDF5',
  borderStrong: '#C4CEDD',
  text: '#0F172A',
  textSecondary: '#334155',
  textMuted: '#475569',
  primary: '#1D5BFF',
  primarySoft: '#EEF4FF',
  primaryBorder: '#B7D0FF',
  onPrimary: '#FFFFFF',
  success: '#047857',
  successSoft: '#ECFDF5',
  successBorder: '#86E7BC',
  warning: '#92400E',
  warningSoft: '#FFF8EB',
  warningBorder: '#FBCC7A',
  onWarning: '#FFFFFF',
  danger: '#C81E3A',
  dangerSoft: '#FFF1F2',
  dangerBorder: '#FDA4AF',
  codeBg: '#F4F7FB',
  codeText: '#1E293B',
  scrim: 'rgba(15,23,42,0.38)',
  tabBarBg: '#FFFFFF',
  tabActiveBg: '#EEF4FF',
  diffAddBg: 'rgba(5,150,105,0.10)',
  diffAddText: '#065F46',
  diffDelBg: 'rgba(225,29,72,0.10)',
  diffDelText: '#9F1239',
  accentText: '#1546DB',
};

export function resolveUiPalette(
  mode: AppThemeMode,
  systemScheme: 'light' | 'dark' | null | undefined,
): UiColors {
  if (mode === 'light') return LIGHT_UI;
  if (mode === 'dark') return DARK_UI;
  return systemScheme === 'dark' ? DARK_UI : LIGHT_UI;
}

export type TerminalPreference = 'auto' | TerminalThemeId;

export function resolveTerminalPalette(choice: TerminalPreference, dark: boolean): TerminalPalette {
  return TERMINAL_THEMES[choice === 'auto' ? (dark ? 'ghostty_dark' : 'clean_light') : choice];
}
