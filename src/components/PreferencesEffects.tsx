import { useEffect } from 'react';
import { MotionConfig } from 'framer-motion';
import { usePrefersReducedMotion } from '../lib/useReducedMotionPref';
import { installGlobalFeedback } from '../lib/feedback';

/**
 * Applies the Settings preferences app-wide, live:
 *  - Reduce motion: framer-motion drops its movement, and a root attribute lets CSS switch off every
 *    transition and animation (see index.css).
 *  - Sounds & haptics: installs the one listener that gives every button a soft tap.
 */
export function PreferencesEffects({ children }: { children: React.ReactNode }) {
  const reduceMotion = usePrefersReducedMotion();

  useEffect(() => {
    document.documentElement.dataset.reduceMotion = reduceMotion ? 'true' : 'false';
  }, [reduceMotion]);

  useEffect(() => {
    installGlobalFeedback();
  }, []);

  return <MotionConfig reducedMotion={reduceMotion ? 'always' : 'user'}>{children}</MotionConfig>;
}
