import { useNavigate } from 'react-router-dom';
import { Button } from './ui/Button';
import { StandingCallout } from './StandingCallout';
import { useCompetitionPhase } from '../hooks/useCompetitionPhase';
import { useMyStanding } from '../hooks/useMyStanding';
import { TOP_PRIZE, WEEKLY_PRIZES, competitionStatusText, formatPrize } from '../lib/leaderboardConfig';

const ORDINAL = { 1: '1st', 2: '2nd', 3: '3rd' } as const;

/**
 * Home promo for the weekly leaderboard prizes — always visible. The status line and
 * the personal standing follow the shared competition phase (upcoming → live).
 */
export function WeeklyPrizesCard(_props: { streak?: number } = {}) {
  const navigate = useNavigate();
  const phase = useCompetitionPhase();
  const live = phase === 'live';
  const { me } = useMyStanding(live);

  return (
    <section aria-label="Weekly leaderboard prizes" className="bg-surface rounded-sheet border border-line shadow-card overflow-hidden font-ui">
      <div className="flex items-center justify-between gap-2 px-5 pt-5">
        <p className="text-xs font-semibold text-ink-500 uppercase tracking-wider">Weekly prizes</p>
        <p className="text-xs font-medium text-ink-500">{competitionStatusText(phase)}</p>
      </div>

      <div className="px-5 pt-3 pb-5">
        <h2 className="font-display text-heading font-bold text-ink-900 leading-snug">Win up to {formatPrize(TOP_PRIZE)} every week</h2>
        <p className="text-sm text-ink-500 mt-2 leading-relaxed">
          {live ? 'The top 3 on the weekly leaderboard take the prizes.' : 'Earn XP, climb the ranks and get paid for learning.'}
        </p>
      </div>

      <div className="grid grid-cols-3 divide-x divide-line border-y border-line">
        {WEEKLY_PRIZES.map((p) => (
          <div key={p.place} className="px-2 py-5 text-center">
            <p className="text-xs font-medium text-ink-500">{ORDINAL[p.place]}</p>
            <p className="text-lg font-bold text-ink-900 tabular-nums mt-1">{formatPrize(p.amount)}</p>
          </div>
        ))}
      </div>

      <div className="p-5 flex flex-col gap-4">
        {live && me && <StandingCallout me={me} />}
        <Button onClick={() => navigate('/leaderboard')} className="w-full py-3.5">
          View leaderboard
        </Button>
      </div>
    </section>
  );
}
