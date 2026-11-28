import { useNavigate } from 'react-router-dom';
import { useCallback, useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Swords, CheckCircle2, EyeOff, Users, ChevronRight, Zap, Flame, Timer, Share2, Trophy, Clock } from 'lucide-react';
import { AppShell } from '../../components/AppShell';
import { getPlayModes } from '../../services/games';
import { fofRoomExists } from '../../services/factOrFiction';
import { getDailyChallenge, type DailyChallengeState } from '../../services/dailyChallenge';
import { useNextChallengeCountdown } from '../../lib/lagosDay';
import { cn } from '../../lib/utils';

const ICONS: Record<string, React.ElementType> = {
  'word-duel': Swords,
  'fact-or-fiction': CheckCircle2,
  'bluff': EyeOff,
};

// What each game is, in a sentence, plus what you get for playing it. The XP lines match the real
// XP rules (daily challenge: 2 per correct answer; Fact or Fiction: +10 for winning a full game).
const MODE_INFO: Record<string, { blurb: string; chips: string[]; reward: string }> = {
  'word-duel': {
    blurb: 'Race a friend. Pick the word that matches each definition. The first right answer takes the round.',
    chips: ['1 vs 1', 'About 2 min'],
    reward: 'Just for bragging rights',
  },
  'fact-or-fiction': {
    blurb: 'Everyone votes true or false on surprising facts. Best score wins the room.',
    chips: ['2 to 8 players', 'Live'],
    reward: 'Winner earns +10 XP (3+ players)',
  },
  'bluff': {
    blurb: 'Write fake meanings, then spot the real one.',
    chips: ['3 to 8 players'],
    reward: 'Coming soon',
  },
};

function Pill({ icon: Icon, children, tone = 'light' }: { icon?: React.ElementType; children: React.ReactNode; tone?: 'light' | 'gold' }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap',
        tone === 'gold' ? 'bg-gold-500/20 text-gold-500' : 'bg-paper/10 text-paper/80'
      )}
    >
      {Icon && <Icon size={12} aria-hidden="true" />}
      {children}
    </span>
  );
}

/** The daily challenge, explained: what it is, why play it, what it pays, and where you are in it. */
function DailyChallengeCard({ challenge, onOpen }: { challenge: DailyChallengeState | null; onOpen: () => void }) {
  const done = !!challenge?.completed;
  const started = !!challenge && !done && challenge.answered > 0;
  const nextIn = useNextChallengeCountdown(done);
  const total = challenge?.total ?? 5;
  const maxXp = total * 2;

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="relative overflow-hidden rounded-sheet bg-ink-900 text-paper p-5 sm:p-6 font-ui shadow-raised"
    >
      <div
        className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full opacity-25"
        style={{ background: 'radial-gradient(circle, var(--ember-500) 0%, transparent 70%)' }}
        aria-hidden="true"
      />
      <div className="relative flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-bold uppercase tracking-wider text-gold-500">
            Daily challenge{challenge ? ` #${challenge.number}` : ''}
          </span>
          {challenge && challenge.streak > 0 && (
            <Pill icon={Flame} tone="gold">
              {challenge.streak}-day streak
            </Pill>
          )}
        </div>

        {!challenge ? (
          <div className="space-y-3" aria-busy="true">
            <div className="h-7 w-2/3 rounded bg-paper/10 animate-pulse" />
            <div className="h-4 w-full rounded bg-paper/10 animate-pulse" />
            <div className="h-4 w-4/5 rounded bg-paper/10 animate-pulse" />
          </div>
        ) : done ? (
          <>
            <div>
              <h2 className="font-display text-2xl font-bold leading-tight">
                You scored {challenge.score}/{challenge.total}
              </h2>
              <p className="mt-1.5 text-sm text-paper/70 leading-relaxed">
                {challenge.score === challenge.total ? 'A perfect run.' : 'Nicely done.'} Share it and see how your friends did on the same questions.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Pill icon={Zap} tone="gold">
                Up to +{challenge.score * 2} XP earned
              </Pill>
              <Pill icon={Timer}>Next challenge in {nextIn}</Pill>
            </div>
            <button
              onClick={onOpen}
              className="inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-control bg-ember-600 px-6 py-3.5 text-sm font-bold text-on-ember hover:brightness-105 transition-all min-h-12"
            >
              <Share2 size={16} />
              View and share result
            </button>
          </>
        ) : (
          <>
            <div>
              <h2 className="font-display text-2xl font-bold leading-tight">
                {started ? 'Pick up where you left off' : `${total} words. One shot.`}
              </h2>
              <p className="mt-1.5 text-sm text-paper/70 leading-relaxed">
                {started
                  ? `You've answered ${challenge.answered} of ${challenge.total}. Finish it to lock in your score and your XP.`
                  : 'Match each definition to the right word. Everyone gets the same questions today, so your score is a fair test. Finish it to keep your challenge streak alive.'}
              </p>
            </div>

            {started && (
              <div className="h-1.5 rounded-full bg-paper/15 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={challenge.total} aria-valuenow={challenge.answered}>
                <motion.div
                  className="h-full rounded-full bg-gold-500"
                  initial={{ width: 0 }}
                  animate={{ width: `${(challenge.answered / challenge.total) * 100}%` }}
                  transition={{ duration: 0.5, ease: 'easeOut' }}
                />
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <Pill icon={Zap} tone="gold">
                Earn up to {maxXp} XP
              </Pill>
              <Pill icon={Clock}>About 1 min</Pill>
              <Pill icon={Trophy}>Share your score</Pill>
            </div>

            <button
              onClick={onOpen}
              className="inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-control bg-ember-600 px-6 py-3.5 text-sm font-bold text-on-ember hover:brightness-105 active:scale-[0.98] transition-all min-h-12"
            >
              {started ? 'Continue challenge' : "Play today's challenge"}
              <ChevronRight size={16} />
            </button>
            <p className="text-xs text-paper/60 -mt-1">2 XP for every correct answer. One attempt per day.</p>
          </>
        )}
      </div>
    </motion.section>
  );
}

/** Play hub: today's daily challenge, live games, and joining a game by room code. */
export function PlayHubPage() {
  const navigate = useNavigate();
  const [roomCode, setRoomCode] = useState('');
  const [joining, setJoining] = useState(false);
  const [challenge, setChallenge] = useState<DailyChallengeState | null>(null);
  const modes = getPlayModes();

  const loadChallenge = useCallback(() => {
    getDailyChallenge().then(setChallenge).catch((e) => console.warn('getDailyChallenge failed', e));
  }, []);

  // Fresh on open, and again whenever the user comes back to this tab (e.g. after finishing the challenge).
  useEffect(() => {
    loadChallenge();
    const onVisible = () => {
      if (document.visibilityState === 'visible') loadChallenge();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', loadChallenge);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', loadChallenge);
    };
  }, [loadChallenge]);

  // The same 4-letter box joins either game: a Fact or Fiction room if one is open with that code, otherwise a Word Duel.
  async function handleJoin() {
    const code = roomCode.trim().toUpperCase();
    if (code.length !== 4 || joining) return;
    setJoining(true);
    try {
      navigate((await fofRoomExists(code)) ? `/play/fof/${code}` : `/play/${code}`);
    } finally {
      setJoining(false);
    }
  }

  return (
    <AppShell title="Play">
      <div className="py-5 w-full flex flex-col gap-6">
        <div>
          <h1 className="font-display text-display font-bold text-ink-900">Play</h1>
          <p className="mt-1 text-sm text-ink-500 font-ui">Quick word games. Play solo for XP, or challenge friends.</p>
        </div>

        <DailyChallengeCard challenge={challenge} onOpen={() => navigate('/play/daily')} />

        <section className="flex flex-col gap-3 font-ui" aria-label="Play with friends">
          <h2 className="text-xs font-bold uppercase tracking-wider text-ink-500">Play with friends</h2>
          {modes.map((mode, i) => {
            const Icon = ICONS[mode.id] ?? Swords;
            const info = MODE_INFO[mode.id];
            return (
              <motion.div
                key={mode.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.05 * (i + 1) }}
                className={cn('bg-surface rounded-card border border-line shadow-card p-4 flex flex-col gap-3', !mode.available && 'opacity-80')}
              >
                <div className="flex items-start gap-3">
                  <div className="w-11 h-11 rounded-control bg-ember-50 text-ember-600 flex items-center justify-center flex-shrink-0">
                    <Icon size={20} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="font-display text-base font-bold text-ink-900">{mode.name}</p>
                      {!mode.available && <span className="rounded-tag bg-ink-900/5 px-2 py-0.5 text-[11px] font-semibold text-ink-500">Soon</span>}
                    </div>
                    <p className="mt-0.5 text-sm text-ink-500 leading-relaxed">{info?.blurb ?? mode.description}</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(info?.chips ?? [mode.playersLabel]).map((c) => (
                      <span key={c} className="rounded-full bg-ink-900/5 px-2.5 py-1 text-xs font-semibold text-ink-900">
                        {c}
                      </span>
                    ))}
                    {info?.reward && mode.available && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-gold-50 px-2.5 py-1 text-xs font-semibold text-gold-700">
                        {info.reward.includes('XP') && <Zap size={11} aria-hidden="true" />}
                        {info.reward}
                      </span>
                    )}
                  </div>
                  {mode.available && (
                    <button
                      onClick={() => navigate(mode.route)}
                      className="inline-flex items-center gap-1 px-4 py-2.5 rounded-control bg-ember-600 text-on-ember text-sm font-semibold hover:brightness-105 transition-all min-h-11"
                    >
                      Play
                      <ChevronRight size={14} />
                    </button>
                  )}
                </div>
              </motion.div>
            );
          })}
        </section>

        <section className="rounded-card bg-surface border border-line shadow-card p-4 font-ui flex flex-col gap-3" aria-label="Join with a room code">
          <div>
            <h2 className="font-display text-base font-bold text-ink-900">Got a room code?</h2>
            <p className="text-sm text-ink-500 mt-0.5">A friend sent you a 4-letter code? Enter it to jump straight in.</p>
          </div>
          <form
            className="flex items-center gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              handleJoin();
            }}
          >
            <input
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4))}
              placeholder="ABCD"
              maxLength={4}
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              aria-label="Room code"
              className="flex-1 min-w-0 rounded-control border border-line-strong bg-paper py-3 text-center tracking-[0.4em] font-display text-xl font-bold text-ink-900 outline-none placeholder:text-ink-500/40 focus:ring-2 focus:ring-ember-500/30"
            />
            <button
              type="submit"
              disabled={roomCode.length !== 4 || joining}
              className="px-5 min-h-12 rounded-control bg-ink-900 text-paper text-sm font-semibold disabled:opacity-40 hover:bg-ink-900/90 transition-all flex-shrink-0"
            >
              {joining ? 'Joining…' : 'Join'}
            </button>
          </form>
        </section>

        <button
          onClick={() => navigate('/friends')}
          className="flex items-center justify-between gap-3 rounded-card bg-surface border border-line shadow-card px-4 py-3.5 font-ui hover:bg-ink-900/[0.02] transition-colors"
        >
          <span className="flex items-center gap-2 text-sm font-semibold text-ink-900">
            <Users size={16} className="text-ink-500" />
            Friends and buddies
          </span>
          <ChevronRight size={16} className="text-ink-500" />
        </button>
      </div>
    </AppShell>
  );
}
