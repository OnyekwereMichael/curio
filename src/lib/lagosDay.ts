import { useEffect, useState } from 'react';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// The daily challenge is one per Lagos day (UTC+1, no daylight saving).
const LAGOS_OFFSET = HOUR;

/** Milliseconds until the next Lagos midnight, when the next daily challenge unlocks. */
export function msUntilNextChallenge(now = Date.now()): number {
  const lagosNow = now + LAGOS_OFFSET;
  const nextMidnight = (Math.floor(lagosNow / DAY) + 1) * DAY - LAGOS_OFFSET;
  return nextMidnight - now;
}

/** "5h 12m" / "42m". Rounds up so it never shows 0m while time remains. */
export function formatCountdown(ms: number): string {
  const totalMin = Math.max(1, Math.ceil(ms / 60_000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/** Live label for how long until tomorrow's challenge. Only ticks while `active`. */
export function useNextChallengeCountdown(active = true): string {
  const [label, setLabel] = useState(() => formatCountdown(msUntilNextChallenge()));
  useEffect(() => {
    if (!active) return;
    const tick = () => setLabel(formatCountdown(msUntilNextChallenge()));
    tick();
    const t = window.setInterval(tick, 30_000);
    return () => window.clearInterval(t);
  }, [active]);
  return label;
}
