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
    fg: '#1E293B',
    cursor: '#2563EB',
    selection: 'rgba(37,99,235,0.18)',
    ansi: [
      '#1E293B', '#DC2626', '#16A34A', '#CA8A04', '#2563EB', '#9333EA', '#0891B2', '#64748B',
      '#475569', '#EF4444', '#22C55E', '#EAB308', '#3B82F6', '#A855F7', '#06B6D4', '#0F172A',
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
  border: string;
  borderStrong: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  primary: string;
  primarySoft: string;
  onPrimary: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  onWarning: string;
  danger: string;
  dangerSoft: string;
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

export const DARK_UI: UiColors = {
  isDark: true,
  bg: '#09090B',
  surface: '#141417',
  surfaceElevated: '#222226',
  border: '#2D2D32',
  borderStrong: '#404049',
  text: '#F8FAFC',
  textSecondary: '#C8C8D0',
  textMuted: '#A3A3AD',
  primary: '#2563EB',
  primarySoft: 'rgba(59,130,246,0.16)',
  onPrimary: '#FFFFFF',
  success: '#10B981',
  successSoft: 'rgba(16,185,129,0.15)',
  warning: '#F59E0B',
  warningSoft: 'rgba(245,158,11,0.14)',
  onWarning: '#09090B',
  danger: '#FF7878',
  dangerSoft: 'rgba(239,68,68,0.14)',
  codeBg: '#09090A',
  codeText: '#E5E7EB',
  scrim: 'rgba(0,0,0,0.68)',
  tabBarBg: '#101012',
  tabActiveBg: '#192A46',
  diffAddBg: 'rgba(16,185,129,0.18)',
  diffAddText: '#6EE7B7',
  diffDelBg: 'rgba(239,68,68,0.18)',
  diffDelText: '#FCA5A5',
  accentText: '#82B5FF',
};

export const LIGHT_UI: UiColors = {
  isDark: false,
  bg: '#FFFFFF',
  surface: '#FFFFFF',
  surfaceElevated: '#F3F4F6',
  border: '#E5E7EB',
  borderStrong: '#C2C6CD',
  text: '#111114',
  textSecondary: '#404049',
  textMuted: '#60616A',
  primary: '#2563EB',
  primarySoft: 'rgba(37,99,235,0.10)',
  onPrimary: '#FFFFFF',
  success: '#047857',
  successSoft: 'rgba(5,150,105,0.12)',
  warning: '#A35B00',
  warningSoft: 'rgba(217,119,6,0.12)',
  onWarning: '#FFFFFF',
  danger: '#BE2032',
  dangerSoft: 'rgba(220,38,38,0.10)',
  codeBg: '#F1F5F9',
  codeText: '#1E293B',
  scrim: 'rgba(15,23,42,0.45)',
  tabBarBg: '#FFFFFF',
  tabActiveBg: '#EBF2FF',
  diffAddBg: 'rgba(22,163,74,0.12)',
  diffAddText: '#166534',
  diffDelBg: 'rgba(220,38,38,0.12)',
  diffDelText: '#991B1B',
  accentText: '#1D4ED8',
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
