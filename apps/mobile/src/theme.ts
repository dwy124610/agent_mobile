export type TerminalThemeId = 'ghostty_dark' | 'tokyo_night' | 'catppuccin' | 'solarized_light';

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
    name: 'Ghostty Dark (默认高对比)',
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
  solarized_light: {
    id: 'solarized_light',
    name: 'Solarized Light (户外浅色)',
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
  bg: string;
  surface: string;
  surfaceElevated: string;
  border: string;
  text: string;
  textMuted: string;
  primary: string;
  success: string;
  warning: string;
  danger: string;
}

export const DARK_UI: UiColors = {
  bg: '#090D16',
  surface: '#111827',
  surfaceElevated: '#1A2438',
  border: '#25324B',
  text: '#F1F5F9',
  textMuted: '#94A3B8',
  primary: '#3B82F6',
  success: '#10B981',
  warning: '#F59E0B',
  danger: '#EF4444',
};
