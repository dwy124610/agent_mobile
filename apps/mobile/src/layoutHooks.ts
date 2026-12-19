import { useEffect, useRef, useState } from 'react';
import {
  AppState,
  Keyboard,
  Platform,
  useWindowDimensions,
  type KeyboardEvent,
} from 'react-native';
import { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets, type EdgeInsets } from 'react-native-safe-area-context';

type Orientation = 'portrait' | 'landscape';

function hasAnyInset(i: EdgeInsets): boolean {
  return i.top > 0 || i.bottom > 0 || i.left > 0 || i.right > 0;
}

/**
 * Guards safe-area insets against transient zero or swapped-orientation values
 * that iOS can emit during background snapshots, app-switcher transitions, or modal dismissal.
 */
export function useStableSafeAreaInsets(): EdgeInsets {
  const rawInsets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const orientation: Orientation = width > height ? 'landscape' : 'portrait';
  const [appState, setAppState] = useState<string>(AppState.currentState ?? 'active');
  const [, setSyncTick] = useState(0);

  const lastValidRef = useRef<Partial<Record<Orientation, EdgeInsets>>>({});
  const activeSnapshotRef = useRef<EdgeInsets>(rawInsets);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      setAppState(next);
      if (next === 'active') {
        requestAnimationFrame(() => setSyncTick((t) => t + 1));
      }
    });
    return () => sub.remove();
  }, []);

  if (appState !== 'active') {
    return lastValidRef.current[orientation] ?? activeSnapshotRef.current;
  }

  const prevForOrientation = lastValidRef.current[orientation];
  // On iOS notched/Dynamic Island devices, a sudden all-zero inset in an orientation
  // that previously had non-zero insets is a transient UIKit/Fabric glitch.
  if (
    Platform.OS === 'ios' &&
    !hasAnyInset(rawInsets) &&
    prevForOrientation &&
    hasAnyInset(prevForOrientation)
  ) {
    return prevForOrientation;
  }

  if (hasAnyInset(rawInsets) || !prevForOrientation) {
    lastValidRef.current[orientation] = rawInsets;
  }
  activeSnapshotRef.current = rawInsets;
  return rawInsets;
}

/**
 * Deterministic iOS keyboard bottom padding that always resets cleanly across
 * background/foreground transitions, avoiding KeyboardAvoidingView's stuck-offset bug.
 */
export function useIosKeyboardPadding(bottomSafeInset: number): number {
  const { height: windowHeight } = useWindowDimensions();
  const [padding, setPadding] = useState(0);
  const bottomInsetRef = useRef(bottomSafeInset);
  const windowHeightRef = useRef(windowHeight);
  bottomInsetRef.current = bottomSafeInset;
  windowHeightRef.current = windowHeight;

  useEffect(() => {
    if (Platform.OS !== 'ios') return;

    const applyFromEvent = (e: KeyboardEvent) => {
      if (AppState.currentState !== 'active') {
        setPadding(0);
        return;
      }
      const frame = e.endCoordinates;
      if (!frame || frame.height <= 0) {
        setPadding(0);
        return;
      }
      const overlap =
        frame.screenY > 0 && frame.screenY < windowHeightRef.current
          ? windowHeightRef.current - frame.screenY
          : frame.height;
      setPadding(Math.max(0, Math.round(overlap - bottomInsetRef.current)));
    };

    const reset = () => setPadding(0);

    const showSub = Keyboard.addListener('keyboardWillShow', applyFromEvent);
    const changeSub = Keyboard.addListener('keyboardWillChangeFrame', applyFromEvent);
    const hideSub = Keyboard.addListener('keyboardWillHide', reset);
    const didHideSub = Keyboard.addListener('keyboardDidHide', reset);

    const appSub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') {
        setPadding(0);
      } else if (!Keyboard.isVisible()) {
        setPadding(0);
      }
    });

    return () => {
      showSub.remove();
      changeSub.remove();
      hideSub.remove();
      didHideSub.remove();
      appSub.remove();
    };
  }, []);

  return padding;
}


// Android 15+ edge-to-edge can keep the React root full height in adjustResize mode.
export function useAndroidImeInset(bottomSafeInset: number): number {
  const { height } = useWindowDimensions();
  const [screenY, setScreenY] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = (e: KeyboardEvent) => setScreenY(e.endCoordinates.height > 0 ? e.endCoordinates.screenY : 0);
    const hide = () => setScreenY(0);
    const didShow = Keyboard.addListener('keyboardDidShow', show);
    const didHide = Keyboard.addListener('keyboardDidHide', hide);
    const app = AppState.addEventListener('change', next => {
      const current = next === 'active' ? Keyboard.metrics() : undefined;
      setScreenY(current?.height ? current.screenY : 0);
    });
    const current = Keyboard.metrics();
    if (current?.height) setScreenY(current.screenY);
    return () => { didShow.remove(); didHide.remove(); app.remove(); };
  }, []);
  // If Android did shrink the window, the overlap is already zero.
  return screenY > 0 && Number.isFinite(screenY) ? Math.max(0, height - screenY - bottomSafeInset) : 0;
}

// iOS animates against the native keyboard transition; Android follows the measured IME overlap.
export function useTerminalKeyboardMotion(bottomSafeInset: number) {
  const { height } = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  const androidInset = useAndroidImeInset(bottomSafeInset);
  const inset = useSharedValue(0);
  const composerRise = useSharedValue(0);
  const metrics = useRef({ height, bottomSafeInset });
  metrics.current = { height, bottomSafeInset };
  useEffect(() => {
    const apply = (target: number, duration: number) => {
      if (reduceMotion || duration <= 0) inset.value = target;
      else inset.value = withTiming(target, {
        duration, easing: Easing.bezier(0.25, 0.1, 0.25, 1),
      });
    };
    const animate = (e: KeyboardEvent) => {
      if (Platform.OS !== 'ios') return;
      const y = e.endCoordinates.screenY;
      const m = metrics.current;
      const overlap = AppState.currentState === 'active' && Number.isFinite(y) && y > 0
        ? Math.max(0, m.height - y - m.bottomSafeInset) : 0;
      apply(overlap, e.duration);
    };
    const willChange = Keyboard.addListener('keyboardWillChangeFrame', animate);
    const willShow = Keyboard.addListener('keyboardWillShow', animate);
    const willHide = Keyboard.addListener('keyboardWillHide', e => apply(0, e.duration));
    const didHide = Keyboard.addListener('keyboardDidHide', () => { inset.value = 0; });
    const app = AppState.addEventListener('change', state => {
      if (state !== 'active' || !Keyboard.isVisible()) inset.value = 0;
    });
    return () => { willChange.remove(); willShow.remove(); willHide.remove(); didHide.remove(); app.remove(); };
  }, [inset, reduceMotion]);
  const layout = useAnimatedStyle(() => ({ paddingBottom: inset.value + androidInset }));
  const composer = useAnimatedStyle(() => ({
    transform: [{ translateY: composerRise.value }],
  }));
  const onComposerFocus = () => {
    if (reduceMotion) return;
    // A short rise softens the first frame while the keyboard pushes the bar up.
    composerRise.value = 10;
    composerRise.value = withTiming(0, { duration: 220, easing: Easing.out(Easing.cubic) });
  };
  return { layout, composer, onComposerFocus };
}
