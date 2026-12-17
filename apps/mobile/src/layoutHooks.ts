import { useEffect, useRef, useState } from 'react';
import {
  AppState,
  Keyboard,
  Platform,
  useWindowDimensions,
  type KeyboardEvent,
} from 'react-native';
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
