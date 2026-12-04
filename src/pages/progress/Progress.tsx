import { useCallback, useEffect, useRef, useState } from 'react';
import { Flame, Shield, Star, Circle } from 'lucide-react';
import { AppShell } from '../../components/AppShell';
import { useAuth } from '../../contexts/AuthContext';
import { useStreak } from '../../components/useStreak';
import { fetchActivityRange, fetchWordStats, fetchQuizAccuracy, fetchWeeklyProgress, fetchMasteredCount, type MonthActivityDay, type WordStats, type QuizAccuracy, type WeeklyProgress } from '../../services/progress';
import { WeeklyRing } from '../../components/WeeklyRing';
import { Skeleton } from '../../components/ui/Skeleton';
import { CountUp } from '../../components/CountUp';
import { cn } from '../../lib/utils';

const DAYS_PER_SHIELD = 7;
const REFRESH_EVERY_MS = 60_000;

// The server records activity by UTC day (activity_date, streaks). Everything on this page uses UTC
// days too, so a calendar cell always lines up with the row that belongs to it. Building cells from
// local midnight and then calling toISOString() shifted every cell by a day for users ahead of UTC.
const dayKey = (d: Date) => d.toISOString().split('T')[0];

function monthGrid(year: number, month: number) {
  const firstOfMonth = new Date(Date.UTC(year, month, 1));
  // Monday-first week, matching the redesign's calendar
  const startOffset = (firstOfMonth.getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const cells: (Date | null)[] = Array(startOffset).fill(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(new Date(Date.UTC(year, month, d)));
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

function StatCard({ loading, children, label }: { loading: boolean; children: React.ReactNode; label: string }) {
  return (
    <div className="bg-surface rounded-card border border-line shadow-card p-4 text-center">
      {loading ? <Skeleton className="h-8 w-14 mx-auto" /> : <p className="text-2xl font-display font-bold text-ink-900 tabular-nums">{children}</p>}
      <p className="text-xs text-ink-500 mt-1">{label}</p>
    </div>
  );
}

export function ProgressPage() {
  const { user } = useAuth();
  const { currentStreak, longestStreak, shieldCount, loading: streakLoading } = useStreak();
  const [activity, setActivity] = useState<MonthActivityDay[]>([]);
  const [wordStats, setWordStats] = useState<WordStats | null>(null);
  const [accuracy, setAccuracy] = useState<QuizAccuracy | null>(null);
  const [weekly, setWeekly] = useState<WeeklyProgress | null>(null);
  const [mastered, setMastered] = useState<number | null>(null);
  const [calendarLoaded, setCalendarLoaded] = useState(false);

  // "Now" ticks, so the calendar, today's ring and the week roll over at midnight (UTC) on their own.
  const [now, setNow] = useState(() => new Date());
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const todayKey = dayKey(now);

  const userId = user?.id;
  const requestId = useRef(0);

  // Re-reads everything. Old numbers stay on screen while it runs (no flicker back to zero), and a
  // slower, older request can never overwrite a newer one.
  const refresh = useCallback(async () => {
    if (!userId) return;
    const mine = ++requestId.current;
    const today = new Date();
    const monthStart = dayKey(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)));
    const [a, w, q, wk, m] = await Promise.all([
      fetchActivityRange(userId, monthStart),
      fetchWordStats(userId),
      fetchQuizAccuracy(userId),
      fetchWeeklyProgress(userId),
      fetchMasteredCount(userId),
    ]);
    if (mine !== requestId.current) return;
    setActivity(a);
    setWordStats(w);
    setAccuracy(q);
    setWeekly(wk);
    setMastered(m);
    setCalendarLoaded(true);
  }, [userId]);

  useEffect(() => {
    refresh();

    // Full refresh: the streak hook (header + cards) and this page's own numbers.
    const refreshAll = () => {
      setNow(new Date());
      window.dispatchEvent(new Event('streak-updated'));
      refresh();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') refreshAll();
    };
    // A quiz or streak change anywhere in the app. Only this page's data here; the streak hook
    // already listens to this same event, so re-dispatching it would loop.
    const onAppChange = () => refresh();

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', refreshAll);
    window.addEventListener('online', refreshAll);
    window.addEventListener('streak-updated', onAppChange);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refreshAll();
    }, REFRESH_EVERY_MS);

    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', refreshAll);
      window.removeEventListener('online', refreshAll);
      window.removeEventListener('streak-updated', onAppChange);
      window.clearInterval(timer);
    };
  }, [refresh]);

  const activityByDate = new Map(activity.map((a) => [a.activityDate, a]));
  const cells = monthGrid(year, month);
  const daysToNextShield = DAYS_PER_SHIELD - (currentStreak % DAYS_PER_SHIELD);

  return (
    <AppShell title="Progress">
      <div className="py-5 w-full flex flex-col gap-6">
        <h1 className="font-display text-display font-bold text-ink-900 max-sm:text-[28px]">Progress</h1>

        <div className="grid grid-cols-2 gap-3">
          <div className="bg-surface rounded-card border border-line shadow-card p-4 font-ui">
            <div className="flex items-center gap-1.5 text-2xl font-display font-bold text-ink-900">
              <Flame size={20} className="text-gold-700" />
              {streakLoading ? <Skeleton className="h-7 w-8" /> : <CountUp value={currentStreak} />}
            </div>
            <p className="text-xs text-ink-500 mt-1">day streak · best {longestStreak}</p>
          </div>
          <div className="bg-surface rounded-card border border-line shadow-card p-4 font-ui">
            <div className="flex items-center gap-1.5 text-2xl font-display font-bold text-ink-900">
              <Shield size={20} className="text-moss-600" />
              {streakLoading ? <Skeleton className="h-7 w-8" /> : <CountUp value={shieldCount} />}
            </div>
            <p className="text-xs text-ink-500 mt-1">
              shields · next in {daysToNextShield} day{daysToNextShield !== 1 ? 's' : ''}
            </p>
          </div>
        </div>

        {weekly ? <WeeklyRing progress={weekly} /> : <Skeleton className="h-[142px] w-full rounded-card" />}

        <div className="bg-surface rounded-card border border-line shadow-card p-5 font-ui">
          <div className="flex items-center justify-between mb-4">
            <p className="font-display text-heading font-bold text-ink-900">
              {now.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}
            </p>
          </div>
          <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] text-ink-500 mb-2">
            {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
              <span key={i}>{d}</span>
            ))}
          </div>
          <div className={cn('grid grid-cols-7 gap-1.5 transition-opacity duration-300', !calendarLoaded && 'opacity-50')}>
            {cells.map((date, i) => {
              if (!date) return <div key={i} />;
              const key = dayKey(date);
              const day = activityByDate.get(key);
              const isToday = key === todayKey;
              const isFuture = key > todayKey;
              const status = day?.quizPerfect ? 'perfect quiz' : day?.quizCompleted ? 'quiz done' : isFuture ? '' : 'no quiz';
              return (
                <div
                  key={i}
                  title={status ? `${key} · ${status}` : key}
                  className={cn(
                    'aspect-square rounded-tag flex items-center justify-center text-xs font-medium transition-colors duration-300',
                    isToday && 'ring-2 ring-ember-600',
                    day?.quizPerfect ? 'bg-gold-50 text-gold-700' : day?.quizCompleted ? 'bg-ember-50 text-ember-600' : isFuture ? 'text-ink-500/40' : 'bg-ink-900/5 text-ink-500'
                  )}
                >
                  {day?.quizPerfect ? <Star size={12} className="fill-gold-500 text-gold-500" /> : date.getUTCDate()}
                </div>
              );
            })}
          </div>
          <div className="flex items-center gap-4 mt-4 text-xs text-ink-500">
            <div className="flex items-center gap-1.5">
              <Star size={11} className="text-gold-500 fill-gold-500" />
              <span>Perfect quiz</span>
            </div>
            <div className="flex items-center gap-1.5">
              <Circle size={7} className="text-ember-600 fill-ember-600" />
              <span>Done</span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 font-ui">
          <StatCard loading={!wordStats} label="words learned">
            <CountUp value={wordStats?.wordsLearned ?? 0} />
          </StatCard>
          <StatCard loading={!wordStats} label="topics explored">
            <CountUp value={wordStats?.topicsExplored ?? 0} />
          </StatCard>
          <StatCard loading={!accuracy} label="quizzes aced">
            {accuracy && accuracy.accuracyPct !== null ? <CountUp value={accuracy.accuracyPct} suffix="%" /> : '—'}
          </StatCard>
          <StatCard loading={mastered === null} label="words mastered">
            <CountUp value={mastered ?? 0} />
          </StatCard>
        </div>
      </div>
    </AppShell>
  );
}
