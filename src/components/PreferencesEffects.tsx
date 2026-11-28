import { useEffect } from 'react';
import { MotionConfig } from 'framer-motion';
import { useReduceMotionSetting } from '../lib/useReducedMotionPref';
import { installGlobalFeedback } from '../lib/feedback';

/**
 * Applies the Settings preferences app-wide, live:
 *  - Reduce motion: framer-motion drops its movement, and a root attribute lets CSS switch off every
 *    transition and animation (see index.css).
 *  - Sounds & haptics: installs the one listener that gives every button a soft tap.
 */
export function PreferencesEffects({ children }: { children: React.ReactNode }) {
  // Only the explicit in-app toggle forces this app-wide. An OS-level setting must not silently
  // switch off functional animations like the fact-card flip; components that choose to respect it
  // still do so through usePrefersReducedMotion.
  const reduceMotion = useReduceMotionSetting();

  useEffect(() => {
    document.documentElement.dataset.reduceMotion = reduceMotion ? 'true' : 'false';
  }, [reduceMotion]);

  useEffect(() => {
    installGlobalFeedback();
  }, []);

  return <MotionConfig reducedMotion={reduceMotion ? 'always' : 'never'}>{children}</MotionConfig>;
}
