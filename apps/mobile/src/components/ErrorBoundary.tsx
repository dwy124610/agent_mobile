import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { DARK_UI, RADIUS, SPACING, TYPOGRAPHY, cardElevation, type UiColors } from '../theme';
import { PressableScale } from './motion';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  ui?: UiColors;
  fallbackTitle?: string;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    const component = info.componentStack?.match(/at (\w+)/)?.[1] ?? 'unknown';
    const kind = /maximum update depth/i.test(error.message) ? 'update-loop' : 'render';
    console.warn('[AgentMobile]', kind, component);
  }

  handleReset = () => {
    this.setState({ error: null });
    this.props.onReset?.();
  };

  render() {
    if (!this.state.error) return this.props.children;
    const ui = this.props.ui ?? DARK_UI;

    return (
      <View style={[styles.container, { backgroundColor: ui.bg }]}>
        <View style={[styles.card, { backgroundColor: ui.surface }, cardElevation(ui)]}>
          <Text style={[TYPOGRAPHY.cardTitle, { color: ui.text }]}>
            {this.props.fallbackTitle ?? '页面出现异常'}
          </Text>
          <PressableScale
            style={[styles.btn, { backgroundColor: ui.primary }]}
            onPress={this.handleReset}
            activeOpacity={0.82}
          >
            <Text style={[TYPOGRAPHY.bodyMedium, { color: ui.onPrimary }]}>重新加载</Text>
          </PressableScale>
        </View>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: SPACING.xl,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    borderRadius: RADIUS.lg,
    padding: SPACING.xl,
  },
  btn: {
    marginTop: SPACING.lg,
    height: 44,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
