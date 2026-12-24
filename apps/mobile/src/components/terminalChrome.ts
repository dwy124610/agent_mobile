import { StyleSheet } from 'react-native';
import type { UiColors } from '../theme';

// Both viewing modes share the full-screen title bar and terminal canvas.
export const terminalChrome = (ui: UiColors) => StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.bg },
  topBar: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    backgroundColor: ui.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: ui.borderDivider,
  },
  icon: { width: 44, height: 46, justifyContent: 'center', alignItems: 'center' },
  sessionSwitcher: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  topTitle: { color: ui.text, fontSize: 15.5, fontWeight: '600', flex: 1 },
  terminalWrap: { flex: 1, position: 'relative' },
});

export const terminalViewportProps = {
  scrollEnabled: false,
  bounces: false,
  overScrollMode: 'never' as const,
  automaticallyAdjustContentInsets: false,
  contentInsetAdjustmentBehavior: 'never' as const,
  showsVerticalScrollIndicator: true,
};
