import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { X, Copy, Check } from 'lucide-react';
import { AppShell } from '../../components/AppShell';
import { Otter } from '../../components/Otter';
import { Button } from '../../components/ui/Button';
import { useAuth } from '../../contexts/AuthContext';
import {
  createDuelRoom,
  joinDuelRoom,
  startDuel,
  submitAnswer,
  advanceRound,
  rematchDuel,
  leaveDuelRoom,
  getDuelState,
  subscribeToDuel,
  type DuelState,
  type AnswerResult,
} from '../../services/games';
import { syncXpAndNotify } from '../../services/xp';
import { cn } from '../../lib/utils';

const POLL_MS = 4000; // safety net if the realtime connection drops
const REVEAL_MS = 1500; // how long to show the right answer once both have answered

/** Live 1-vs-1 Word Duel. All state lives in the database and arrives over Supabase Realtime. */
export function WordDuelPage() {
  const navigate = useNavigate();
  const { code: codeParam } = useParams();
  const { user } = useAuth();
  const [roomId, setRoomId] = useState<string | null>(null);
  const [state, setState] = useState<DuelState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [mine, setMine] = useState<{ round: number; option: string; result: AnswerResult } | null>(null);
  const [busy, setBusy] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);
  const advancing = useRef<number | null>(null);
  const xpSynced = useRef(false);

  // --- Get into a room: create one, or join by code ---
  useEffect(() => {
    if (!user || !codeParam) return;
    let cancelled = false;
    setRoomId(null);
    setState(null);
    setMine(null);
    xpSynced.current = false;
    (async () => {
      try {
        if (codeParam === 'new') {
          const { code } = await createDuelRoom();
          if (!cancelled) navigate(`/play/${code}`, { replace: true });
        } else {
          const { roomId: id } = await joinDuelRoom(codeParam);
          if (!cancelled) setRoomId(id);
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Could not open that game.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, codeParam, navigate]);

  // --- Keep state in sync: realtime pushes, plus a slow poll as a fallback ---
  const refresh = useCallback(async () => {
    if (!roomId) return;
    try {
      setState(await getDuelState(roomId));
    } catch (e) {
      console.warn('getDuelState failed', e);
    }
  }, [roomId]);

  useEffect(() => {
    if (!roomId) return;
    refresh();
    const unsubscribe = subscribeToDuel(roomId, refresh);
    const poll = setInterval(refresh, POLL_MS);
    return () => {
      unsubscribe();
      clearInterval(poll);
    };
  }, [roomId, refresh]);

  // Ticking clock for the round timer.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);

  const room = state?.room;
  const me = state?.players.find((p) => p.userId === user?.id);
  const opponent = state?.players.find((p) => p.userId !== user?.id);
  const round = room?.currentRound ?? 0;
  const prompt = state?.rounds.find((r) => r.round === round);
  const myAnswerRow = state?.answers.find((a) => a.round === round && a.userId === user?.id);
  const opponentAnswered = !!state?.answers.find((a) => a.round === round && a.userId !== user?.id);
  const bothAnswered = !!myAnswerRow && opponentAnswered;
  const serverNow = now + (state?.clockOffsetMs ?? 0);
  const secondsLeft =
    room?.status === 'playing' && room.roundStartedAt
      ? Math.max(0, room.roundSeconds - (serverNow - Date.parse(room.roundStartedAt)) / 1000)
      : 0;
  const timeUp = room?.status === 'playing' && secondsLeft <= 0;

  // --- Move the game along: once both answered (after a beat) or when time runs out ---
  useEffect(() => {
    if (!roomId || room?.status !== 'playing' || !(bothAnswered || timeUp)) return;
    if (advancing.current === round) return;
    advancing.current = round;
    let cancelled = false;
    const attempt = async (triesLeft: number) => {
      try {
        const moved = await advanceRound(roomId, round);
        if (!moved && triesLeft > 0 && !cancelled) setTimeout(() => attempt(triesLeft - 1), 1000);
        else if (!cancelled) refresh();
      } catch (e) {
        console.warn('advanceRound failed', e);
      }
    };
    const t = setTimeout(() => attempt(5), bothAnswered ? REVEAL_MS : 0);
    return () => {
      cancelled = true;
      clearTimeout(t);
      if (advancing.current === round) advancing.current = null;
    };
  }, [roomId, room?.status, round, bothAnswered, timeUp, refresh]);

  // Award XP/badges once when a game finishes.
  useEffect(() => {
    if (room?.status === 'finished' && !xpSynced.current) {
      xpSynced.current = true;
      syncXpAndNotify();
    }
  }, [room?.status]);

  async function handleStart() {
    if (!roomId) return;
    setBusy(true);
    try {
      await startDuel(roomId);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start the game.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAnswer(option: string) {
    if (!roomId || myAnswerRow || mine?.round === round) return;
    try {
      const result = await submitAnswer(roomId, round, option);
      setMine({ round, option, result });
      refresh();
    } catch (e) {
      console.warn('submitAnswer failed', e);
      refresh();
    }
  }

  async function handleClose() {
    if (roomId) await leaveDuelRoom(roomId);
    navigate('/play');
  }

  async function handleRematch() {
    if (!roomId) return;
    setBusy(true);
    try {
      navigate(`/play/${await rematchDuel(roomId)}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start a rematch.');
    } finally {
      setBusy(false);
    }
  }

  // Copies just the bare code (not a sentence around it) so a friend can
  // paste it straight into "Got a room code?" on the Play tab — pasting
  // any extra wording would get truncated to the box's first 4 characters.
  // Works the same in reverse for joining theirs.
  async function handleCopyCode() {
    if (!room) return;
    try {
      await navigator.clipboard.writeText(room.code);
      setCodeCopied(true);
      setTimeout(() => setCodeCopied(false), 1500);
    } catch {
      // clipboard unavailable — the code is already shown on screen to copy by hand
    }
  }

  // --- Error / loading ---
  if (error) {
    return (
      <AppShell title="Word Duel">
        <div className="py-10 max-w-md mx-auto w-full flex flex-col items-center text-center gap-4">
          <Otter mood="sleepy" size={80} />
          <p className="text-sm text-ink-900 font-ui">{error}</p>
          <Button onClick={() => navigate('/play')}>Back to Play</Button>
        </div>
      </AppShell>
    );
  }
  if (!state || !room) {
    return (
      <AppShell title="Word Duel">
        <div className="flex flex-col items-center justify-center text-center gap-3 py-24">
          <Otter mood="thinking" size={72} breathe />
          <p className="text-sm text-ink-500">Setting up the room…</p>
        </div>
      </AppShell>
    );
  }
  if (room.status === 'cancelled') {
    return (
      <AppShell title="Word Duel">
        <div className="py-10 max-w-md mx-auto w-full flex flex-col items-center text-center gap-4">
          <Otter mood="sleepy" size={80} />
          <p className="text-sm text-ink-900 font-ui">This game was closed.</p>
          <Button onClick={() => navigate('/play')}>Back to Play</Button>
        </div>
      </AppShell>
    );
  }

  const isHost = room.hostId === user?.id;

  return (
    <AppShell title="Word Duel">
      <div className="py-5 max-w-md mx-auto w-full flex flex-col gap-5 min-h-[70vh]">
        {room.status === 'lobby' && (
          <div className="flex flex-col gap-5 font-ui">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h1 className="font-display text-title font-bold text-ink-900">Word Duel</h1>
                <p className="mt-0.5 text-sm text-ink-500">
                  {opponent ? 'Your opponent is here. Ready when you are.' : 'Share the code below and wait for a friend to join.'}
                </p>
              </div>
              <button onClick={handleClose} aria-label="Leave game" className="p-2 -m-2 text-ink-500 hover:text-ink-900">
                <X size={20} />
              </button>
            </div>

            <div className="rounded-card bg-ink-900 text-paper p-5 flex flex-col items-center gap-3">
              <p className="text-xs font-bold uppercase tracking-wider text-gold-500">Room code</p>
              <div className="flex gap-2" aria-label={`Room code ${room.code.split('').join(' ')}`}>
                {room.code.split('').map((ch, i) => (
                  <div key={i} className="w-12 h-14 rounded-control bg-paper/10 border border-paper/15 flex items-center justify-center font-display font-bold text-2xl text-paper">
                    {ch}
                  </div>
                ))}
              </div>
              <button
                onClick={handleCopyCode}
                className="inline-flex items-center gap-1.5 rounded-full bg-paper/10 px-3.5 py-2 text-xs font-semibold text-paper hover:bg-paper/20 transition-colors min-h-9"
              >
                {codeCopied ? <Check size={13} /> : <Copy size={13} />}
                {codeCopied ? 'Copied' : 'Copy code'}
              </button>
              <p className="text-xs text-paper/60 text-center">Your friend enters it under "Got a room code?" on the Play tab.</p>
            </div>

            <div className="bg-surface rounded-card border border-line shadow-card divide-y divide-line">
              {[
                { key: 'me', name: 'You', badge: isHost ? 'Host' : null, ready: true, initial: 'Y', tone: 'bg-ember-600 text-on-ember' },
                {
                  key: 'opp',
                  name: opponent ? opponent.name : 'Waiting for a friend',
                  badge: opponent && room.hostId === opponent.userId ? 'Host' : null,
                  ready: !!opponent,
                  initial: opponent?.name?.[0]?.toUpperCase() ?? '?',
                  tone: opponent ? 'bg-moss-600 text-paper' : 'bg-ink-900/5 text-ink-500',
                },
              ].map((row) => (
                <div key={row.key} className="flex items-center gap-3 px-4 py-3.5">
                  <span className={cn('w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold flex-shrink-0', row.tone)}>{row.initial}</span>
                  <div className="flex-1 min-w-0">
                    <p className={cn('text-sm font-semibold truncate', row.ready ? 'text-ink-900' : 'text-ink-500')}>{row.name}</p>
                    {row.badge && <p className="text-[11px] text-ink-500">{row.badge}</p>}
                  </div>
                  {row.ready ? (
                    <span className="inline-flex items-center gap-1 rounded-tag bg-moss-50 px-2 py-1 text-xs font-semibold text-moss-600">
                      <Check size={12} /> Ready
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-xs text-ink-500">
                      <span className="h-2 w-2 rounded-full bg-gold-500 animate-pulse" aria-hidden="true" />
                      Waiting
                    </span>
                  )}
                </div>
              ))}
            </div>

            <div className="rounded-card border border-line bg-surface p-4">
              <p className="text-xs font-bold uppercase tracking-wider text-ink-500 mb-2.5">How it works</p>
              <ul className="flex flex-col gap-2 text-sm text-ink-900">
                <li className="flex gap-2.5"><span className="font-display font-bold text-ember-600">1</span>You both see the same definition each round.</li>
                <li className="flex gap-2.5"><span className="font-display font-bold text-ember-600">2</span>Pick the matching word. The first right answer wins the point.</li>
                <li className="flex gap-2.5"><span className="font-display font-bold text-ember-600">3</span>{room.totalRounds} rounds, {room.roundSeconds} seconds each. Highest score wins.</li>
              </ul>
            </div>

            {isHost ? (
              <Button onClick={handleStart} disabled={!opponent || busy} className="w-full">
                {busy ? 'Starting…' : opponent ? 'Start the duel' : 'Waiting for an opponent…'}
              </Button>
            ) : (
              <Button disabled className="w-full">
                Waiting for {state.players.find((p) => p.userId === room.hostId)?.name ?? 'the host'} to start…
              </Button>
            )}
          </div>
        )}

        {room.status === 'playing' && prompt && (
          <div className="flex flex-col gap-5">
            <div className="flex items-center justify-between font-ui">
              <div className="flex items-center gap-2">
                <span className="w-8 h-8 rounded-full bg-ember-600 text-on-ember flex items-center justify-center text-xs font-bold">You</span>
                <span className="font-display text-xl font-bold text-ink-900">{me?.score ?? 0}</span>
              </div>
              <span className="text-xs text-ink-500">Round {round} of {room.totalRounds}</span>
              <div className="flex items-center gap-2">
                <span className="font-display text-xl font-bold text-ink-900">{opponent?.score ?? 0}</span>
                <span className="w-8 h-8 rounded-full bg-moss-600 text-paper flex items-center justify-center text-xs font-bold">
                  {opponent?.name[0] ?? '?'}
                </span>
              </div>
            </div>

            <div className="h-1.5 rounded-full bg-ink-900/10 overflow-hidden">
              <div
                className={cn('h-full rounded-full transition-[width] duration-200', secondsLeft < 5 ? 'bg-ember-600' : 'bg-gold-500')}
                style={{ width: `${(secondsLeft / room.roundSeconds) * 100}%` }}
              />
            </div>

            <div className="bg-ink-900 text-paper rounded-card p-5">
              <p className="text-xs font-bold uppercase tracking-wider text-gold-500 mb-2">Which word means</p>
              <p className="font-display text-lg font-bold leading-snug">{prompt.question}</p>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {prompt.options.map((opt) => {
                const result = mine?.round === round ? mine.result : null;
                const chosen = mine?.round === round && mine.option === opt;
                const isCorrect = result ? opt === result.correctAnswer : false;
                const locked = !!result || !!myAnswerRow || timeUp;
                return (
                  <button
                    key={opt}
                    onClick={() => handleAnswer(opt)}
                    disabled={locked}
                    className={cn(
                      'rounded-card border-2 py-4 px-3 text-sm font-semibold transition-colors',
                      !result && 'border-line bg-surface text-ink-900 hover:border-line-strong',
                      !result && locked && 'opacity-60',
                      result && isCorrect && 'border-moss-600 bg-moss-50 text-moss-600',
                      result && chosen && !isCorrect && 'border-ember-500 bg-ember-50 text-ember-600',
                      result && !chosen && !isCorrect && 'border-line bg-surface text-ink-500 opacity-50'
                    )}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>

            <p className="text-xs text-ink-500 text-center h-4">
              {myAnswerRow && !opponentAnswered && `Waiting for ${opponent?.name ?? 'your opponent'}…`}
              {!myAnswerRow && opponentAnswered && `${opponent?.name ?? 'Your opponent'} has answered`}
              {myAnswerRow && opponentAnswered && mine?.result.awarded && 'You got the point.'}
              {myAnswerRow && opponentAnswered && mine && !mine.result.awarded && mine.result.correct && `${opponent?.name ?? 'They'} got there first.`}
            </p>
          </div>
        )}

        {room.status === 'playing' && !prompt && (
          <div className="flex flex-col items-center justify-center py-24 gap-3">
            <Otter mood="thinking" size={72} breathe />
            <p className="text-sm text-ink-500">Next round…</p>
          </div>
        )}

        {room.status === 'finished' && (() => {
          const my = me?.score ?? 0;
          const their = opponent?.score ?? 0;
          const theirName = opponent?.name ?? 'Your opponent';
          const theyWantRematch = !!room.rematchRoomId;
          const won = my > their;
          const tied = my === their;
          return (
            <div className="flex-1 flex flex-col items-center justify-center text-center gap-5 font-ui">
              <Otter mood={my >= their ? 'cheering' : 'supportive'} size={92} />
              <div>
                <h1 className="font-display text-title font-bold text-ink-900">{tied ? "It's a tie" : won ? 'You won' : `${theirName} won`}</h1>
                <p className="mt-1 text-sm text-ink-500">{theyWantRematch ? `${theirName} wants a rematch.` : `Good game, ${theirName}. Fancy a rematch?`}</p>
              </div>

              <div className="w-full grid grid-cols-2 gap-3">
                {[
                  { label: 'You', score: my, lead: won, tone: 'bg-ember-600 text-on-ember' },
                  { label: theirName, score: their, lead: their > my, tone: 'bg-moss-600 text-paper' },
                ].map((p) => (
                  <div key={p.label} className={cn('rounded-card border p-4 flex flex-col items-center gap-2', p.lead ? 'border-gold-500 bg-gold-50' : 'border-line bg-surface')}>
                    <span className={cn('w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold', p.tone)}>{p.label[0]?.toUpperCase()}</span>
                    <span className="font-display text-3xl font-bold text-ink-900 tabular-nums">{p.score}</span>
                    <span className="text-xs text-ink-500 truncate max-w-full">{p.label}</span>
                  </div>
                ))}
              </div>

              <div className="flex gap-3 w-full">
                <button
                  onClick={() => navigate('/play')}
                  className="flex-1 py-3 rounded-control border border-line-strong text-sm font-semibold text-ink-900 hover:bg-ink-900/5 transition-colors min-h-12"
                >
                  Back to Play
                </button>
                <Button onClick={handleRematch} disabled={busy} className="flex-1">
                  {theyWantRematch ? 'Join rematch' : 'Rematch'}
                </Button>
              </div>
            </div>
          );
        })()}
      </div>
    </AppShell>
  );
}
