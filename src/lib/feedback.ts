/**
 * UI feedback: soft synthesised sounds (Web Audio, no audio files) plus haptics (Vibration API).
 * Everything is gated by the "Sounds & haptics" setting, read fresh on every call, so flipping the
 * toggle takes effect immediately. Browsers only allow audio after a tap, so `unlock()` is called
 * from the first pointer event (see `installGlobalFeedback`). iOS Safari has no Vibration API, so
 * iPhones get the sounds only.
 */
import { getSoundsHapticsPref } from '../services/localPrefs';

let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  if (!ctx) {
    try {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      ctx = new Ctor();
    } catch {
      return null;
    }
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

interface Tone {
  freq: number;
  dur: number;
  at?: number;
  to?: number;
  vol?: number;
  type?: OscillatorType;
}

function play(tones: Tone[]) {
  const c = audio();
  if (!c) return;
  for (const n of tones) {
    const t = c.currentTime + (n.at ?? 0);
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = n.type ?? 'sine';
    osc.frequency.setValueAtTime(n.freq, t);
    if (n.to) osc.frequency.exponentialRampToValueAtTime(n.to, t + n.dur);
    // Short attack and a smooth decay, so it never clicks or buzzes.
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(n.vol ?? 0.06, t + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + n.dur);
    osc.connect(gain);
    gain.connect(c.destination);
    osc.start(t);
    osc.stop(t + n.dur + 0.03);
  }
}

function buzz(pattern: number | number[]) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // Vibration blocked by the browser: not worth surfacing.
  }
}

let lastTap = 0;

function emit(tones: Tone[], haptic: number | number[], force = false) {
  if (!force && !getSoundsHapticsPref()) return;
  play(tones);
  buzz(haptic);
}

export const feedback = {
  unlock: () => void audio(),

  /** Any button press. Throttled so rapid taps don't stack into noise. */
  tap: () => {
    const now = performance.now();
    if (now - lastTap < 45) return;
    lastTap = now;
    emit([{ freq: 640, to: 430, dur: 0.05, vol: 0.05 }], 8);
  },

  /** A switch flipping. Rising pair for on, falling for off. `force` plays it even if sounds were just turned on. */
  toggle: (on: boolean, force = false) =>
    emit(
      on
        ? [{ freq: 520, dur: 0.07, vol: 0.07 }, { freq: 780, dur: 0.09, at: 0.06, vol: 0.07 }]
        : [{ freq: 600, to: 360, dur: 0.1, vol: 0.06 }],
      on ? 14 : 8,
      force
    ),

  /** Saved / confirmed. */
  success: () =>
    emit(
      [
        { freq: 523, dur: 0.1, vol: 0.07, type: 'triangle' },
        { freq: 659, dur: 0.1, at: 0.07, vol: 0.07, type: 'triangle' },
        { freq: 784, dur: 0.16, at: 0.14, vol: 0.07, type: 'triangle' },
      ],
      [10, 40, 14]
    ),

  /** Something went wrong. Low and short, never harsh. */
  error: () => emit([{ freq: 230, to: 150, dur: 0.18, vol: 0.07, type: 'triangle' }], [28, 50, 28]),

  /** Quiz answer was right. */
  correct: () =>
    emit(
      [
        { freq: 659, dur: 0.09, vol: 0.08, type: 'triangle' },
        { freq: 988, dur: 0.14, at: 0.08, vol: 0.08, type: 'triangle' },
      ],
      [12, 30, 12]
    ),

  /** Quiz answer was wrong. */
  wrong: () => emit([{ freq: 260, to: 170, dur: 0.22, vol: 0.07, type: 'triangle' }], 40),

  /** Finishing something big (a quiz, a perfect score). */
  celebrate: () =>
    emit(
      [523, 659, 784, 1047, 1319].map((freq, i) => ({ freq, dur: 0.14, at: i * 0.08, vol: 0.07, type: 'triangle' as const })),
      [15, 40, 15, 40, 30]
    ),
};

let installed = false;

/**
 * One app-wide listener so every button, switch, tab and radio feels the same without wiring each
 * one by hand. Elements opt out with `data-no-feedback`; the party games (`.fof`) have their own
 * sounds so they are skipped.
 */
export function installGlobalFeedback() {
  if (installed || typeof document === 'undefined') return;
  installed = true;

  document.addEventListener('pointerdown', () => feedback.unlock(), { capture: true, passive: true });

  // Capture phase runs before React flips the state, so `aria-checked` still holds the old value.
  document.addEventListener(
    'click',
    (e) => {
      const target = e.target as Element | null;
      const el = target?.closest?.('button, [role="switch"], [role="tab"], [role="radio"], [role="checkbox"]');
      if (!el || el.closest('[data-no-feedback], .fof')) return;
      if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') return;

      const role = el.getAttribute('role');
      if (role === 'switch' || role === 'checkbox') {
        feedback.toggle(el.getAttribute('aria-checked') !== 'true');
      } else {
        feedback.tap();
      }
    },
    true
  );
}
