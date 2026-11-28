import { useSyncExternalStore } from 'react';
import { getReduceMotionPref, subscribePrefs } from '../services/localPrefs';

const OS_QUERY = '(prefers-reduced-motion: reduce)';

function subscribe(onChange: () => void) {
  const unsubPrefs = subscribePrefs(onChange);
  const mq = window.matchMedia(OS_QUERY);
  mq.addEventListener('change', onChange);
  return () => {
    unsubPrefs();
    mq.removeEventListener('change', onChange);
  };
}

function snapshot() {
  return getReduceMotionPref() || window.matchMedia(OS_QUERY).matches;
}

/** ONLY the in-app Settings > Reduce motion toggle (ignores the OS). Re-renders live when it changes. */
export function useReduceMotionSetting(): boolean {
  return useSyncExternalStore(subscribePrefs, getReduceMotionPref, () => false);
}

/** OS-level prefers-reduced-motion OR the user's Settings toggle. Re-renders live when either changes. */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}
