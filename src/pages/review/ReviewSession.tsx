import { useRef, useState } from 'react';
import { useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { X } from 'lucide-react';
import { AppShell } from '../../components/AppShell';
import { Otter } from '../../components/Otter';
import { Button } from '../../components/ui/Button';
import { QuizQuestionCard } from '../../components/QuizQuestionCard';
import { startReviewQuiz, answerQuiz, type QuizQuestion, type QuizResult, type ReviewFilter } from '../../services/quiz';
import { syncXpAndNotify } from '../../services/xp';
import { fetchReviewOverview, whenLabel } from '../../services/review';

type Stage = 'loading' | 'nothing' | 'error' | 'intro' | 'asking' | 'done';

/** Spaced-repetition session: the server picks the due words, grades each answer and schedules the next review. */
export function ReviewSessionPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const raw = params.get('filter');
  const filter: ReviewFilter = raw === 'word' || raw === 'fact' ? raw : 'all';
  const noun = filter === 'fact' ? 'fact' : filter === 'word' ? 'word' : 'item';
  const [stage, setStage] = useState<Stage>('loading');
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [index, setIndex] = useState(0);
  const [correct, setCorrect] = useState(0);
  const [result, setResult] = useState<QuizResult | null>(null);
  const sessionId = useRef<string | null>(null);
  const finalResult = useRef<QuizResult | null>(null);
  // When the next review comes due, so "nothing due" and "done" can say when to come back.
  const [nextDueAt, setNextDueAt] = useState<string | null>(null);
  const loadNextDue = () => fetchReviewOverview().then((o) => setNextDueAt(o?.nextDueAt ?? null));

  useEffect(() => {
    startReviewQuiz(filter)
      .then((s) => {
        sessionId.current = s.session_id;
        setQuestions(s.questions);
        setIndex(s.answered);
        setStage(s.answered > 0 ? 'asking' : 'intro');
      })
      .catch((e) => {
        console.error('startQuiz(review) failed', e);
        // "Nothing to quiz" is a normal empty state; anything else (network, signed out) is a real error.
        const msg = e instanceof Error ? e.message : '';
        if (/nothing to quiz|already done/i.test(msg)) {
          loadNextDue();
          setStage('nothing');
        } else {
          setStage('error');
        }
      });
  }, [filter]);

  async function grade(option: string) {
    const graded = await answerQuiz(sessionId.current!, questions[index].idx, option, questions[index].token);
    if (graded.done) finalResult.current = graded.result;
    return { correct: graded.correct, correctAnswer: graded.correct_answer, explanation: graded.explanation };
  }

  function handleAnswered(wasCorrect: boolean) {
    if (wasCorrect) setCorrect((c) => c + 1);
    if (index + 1 >= questions.length) {
      setResult(finalResult.current);
      setStage('done');
      syncXpAndNotify();
      loadNextDue();
    } else {
      setIndex((i) => i + 1);
    }
  }

  return (
    <AppShell title="Review">
      <div className="py-5 max-w-md mx-auto w-full flex flex-col gap-5 min-h-[70vh]">
        {stage === 'asking' && (
          <div className="flex items-center gap-3">
            <button onClick={() => navigate('/collection')} aria-label="Close" className="text-ink-500 hover:text-ink-900">
              <X size={20} />
            </button>
            <div className="flex-1 h-1.5 rounded-full bg-ink-900/10 overflow-hidden">
              <div
                className="h-full bg-gold-500 rounded-full transition-all duration-300"
                style={{ width: `${(index / questions.length) * 100}%` }}
              />
            </div>
            <span className="text-xs text-ink-500 font-ui flex-shrink-0">
              {index + 1}/{questions.length}
            </span>
          </div>
        )}

        {/* Each stage fades in, so moving between them feels like one flow instead of a jump. */}
        <motion.div key={stage} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.22 }} className="flex-1 flex flex-col">
        {stage === 'loading' && (
          <div className="flex-1 flex flex-col items-center justify-center text-center gap-3">
            <Otter mood="thinking" size={72} breathe />
            <p className="text-sm text-ink-500">Turning the pebble over…</p>
          </div>
        )}

        {stage === 'nothing' && (
          <div className="flex-1 flex flex-col items-center justify-center text-center gap-3">
            <Otter mood="sleepy" size={88} />
            <h1 className="font-display text-title font-bold text-ink-900">All caught up</h1>
            <p className="text-sm text-ink-500 max-w-xs leading-6">
              {nextDueAt
                ? `Nothing is due right now. Your next review is ${whenLabel(nextDueAt)}.`
                : 'Nothing is due right now. Save a few more words or facts to build your review.'}
            </p>
            <Button onClick={() => navigate('/collection')} className="mt-2">
              Back to my pouch
            </Button>
          </div>
        )}

        {stage === 'error' && (
          <div className="flex-1 flex flex-col items-center justify-center text-center gap-3">
            <Otter mood="supportive" size={88} />
            <h1 className="font-display text-title font-bold text-ink-900">Couldn't start your review</h1>
            <p className="text-sm text-ink-500 max-w-xs">Check your connection and try again.</p>
            <Button onClick={() => window.location.reload()} className="mt-2">
              Try again
            </Button>
            <button onClick={() => navigate('/collection')} className="text-sm text-ink-500 hover:text-ink-900 font-ui">
              Back to my pouch
            </button>
          </div>
        )}

        {stage === 'intro' && (
          <div className="flex-1 flex flex-col items-center justify-center text-center gap-4">
            <Otter mood="thinking" size={88} />
            <h1 className="font-display text-title font-bold text-ink-900">Today's review</h1>
            <p className="text-sm text-ink-500 max-w-xs">
              {questions.length} saved {noun}{questions.length !== 1 ? 's' : ''} ready to practise. Answer each question; the ones you
              get right come back later.
            </p>
            <Button onClick={() => setStage('asking')} className="w-full">
              Start today's review
            </Button>
            <button onClick={() => navigate('/collection')} className="text-sm text-ink-500 hover:text-ink-900 font-ui">
              Not now
            </button>
          </div>
        )}

        {stage === 'asking' && questions[index] && (
          <div className="flex-1 flex flex-col justify-center">
            <QuizQuestionCard
              key={index}
              question={questions[index].question}
              options={questions[index].options}
              onSelect={grade}
              onAnswered={handleAnswered}
            />
          </div>
        )}

        {stage === 'done' && (
          <div className="flex-1 flex flex-col items-center justify-center text-center gap-4">
            <Otter mood="proud" size={100} />
            <h1 className="font-display text-title font-bold text-ink-900">
              {correct} of {questions.length} recalled.
            </h1>
            <p className="text-sm text-ink-500 max-w-xs">
              Ones you got right come back later; the ones you missed return tomorrow.
              {result && result.xp > 0 ? ` +${result.xp} XP.` : ''}
            </p>
            {nextDueAt && <p className="text-xs font-semibold text-gold-700 bg-gold-50 px-3 py-1.5 rounded-tag">Next review {whenLabel(nextDueAt)}</p>}
            <Button onClick={() => navigate('/collection')} className="w-full">
              Back to my pouch
            </Button>
          </div>
        )}
        </motion.div>
      </div>
    </AppShell>
  );
}
