import { Link, useSearchParams } from 'react-router-dom';
import { Otter } from '../components/Otter';

const FUNCTIONS_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1`;

/**
 * Where the unsubscribe link in Curi's reminder emails lands. The opt-out itself already happened
 * (the link hits the unsubscribe function first); this page just confirms it and offers an undo.
 */
export function UnsubscribedPage() {
  const [params] = useSearchParams();
  const token = params.get('t');
  const failed = params.get('error') === '1';
  const resubscribed = params.get('resubscribed') === '1';

  const content = failed
    ? {
        mood: 'sleepy' as const,
        title: 'That link did not work',
        body: 'It may be incomplete or out of date. If you still get emails you do not want, reply to any of them and we will sort it out.',
      }
    : resubscribed
      ? {
          mood: 'cheering' as const,
          title: 'Welcome back',
          body: 'You are on the list again. We will only send the occasional reminder, and you can opt out from any email.',
        }
      : {
          mood: 'idle' as const,
          title: 'You are unsubscribed',
          body: 'You will not get reminder emails from Curi any more. Your account, streak and saved words are untouched, and your daily word and fact notifications are controlled in Settings.',
        };

  return (
    <main className="min-h-screen bg-paper flex items-center justify-center px-4 py-10 font-ui">
      <div className="w-full max-w-sm rounded-sheet border border-line bg-surface p-7 shadow-card text-center flex flex-col items-center gap-4">
        <Otter mood={content.mood} size={84} />
        <div>
          <h1 className="font-display text-title font-bold text-ink-900">{content.title}</h1>
          <p className="mt-2 text-sm text-ink-500 leading-relaxed">{content.body}</p>
        </div>

        <div className="flex w-full flex-col gap-2.5 pt-1">
          {!failed && !resubscribed && token && (
            <a
              href={`${FUNCTIONS_URL}/unsubscribe?t=${encodeURIComponent(token)}&undo=1`}
              className="w-full rounded-control border border-line-strong py-3 text-sm font-semibold text-ink-900 hover:bg-ink-900/5 transition-colors"
            >
              I changed my mind, resubscribe
            </a>
          )}
          <Link
            to="/home"
            className="w-full rounded-control bg-ember-600 py-3 text-sm font-semibold text-on-ember hover:brightness-105 transition-all"
          >
            Open Curi
          </Link>
        </div>
      </div>
    </main>
  );
}
