import { supabase } from '../lib/superbase';

export type Mastery = 'new' | 'learning' | 'mastered';

export const MASTERY_LABEL: Record<Mastery, string> = {
  new: 'New',
  learning: 'Learning',
  mastered: 'Mastered',
};

// Reviews are server-graded quiz sessions now (see services/quiz.ts, startQuiz('review')).
// The server decides which saved words are due, grades each answer, and schedules the next
// review from whether it was actually recalled — there is no self-rating any more.

// ── What a review will actually serve ─────────────────────────────────────────────────────────────
// The server (get_review_overview) uses the SAME rules as the review session itself, so the Pouch
// screen can never say "8 ready" while the review has nothing to ask.
export const WORDS_PER_REVIEW = 8;
export const FACTS_PER_REVIEW = 4;

export interface ReviewOverview {
  dueWordIds: Set<string>;
  dueFactIds: Set<string>;
  /** Saved items a review can ever ask about, due or not. */
  reviewableWordIds: Set<string>;
  reviewableFactIds: Set<string>;
  /** When the next scheduled item comes due, or null if nothing is scheduled. */
  nextDueAt: string | null;
}

export async function fetchReviewOverview(): Promise<ReviewOverview | null> {
  const { data, error } = await supabase.rpc('get_review_overview');
  if (error || !data) {
    console.error('fetchReviewOverview failed:', error?.message);
    return null;
  }
  const d = data as Record<string, string[] | string | null>;
  const ids = (k: string) => new Set((d[k] as string[] | null) ?? []);
  return {
    dueWordIds: ids('due_word_ids'),
    dueFactIds: ids('due_fact_ids'),
    reviewableWordIds: ids('reviewable_word_ids'),
    reviewableFactIds: ids('reviewable_fact_ids'),
    nextDueAt: (d.next_due_at as string | null) ?? null,
  };
}

/** How many items one review session will contain for a filter, matching the server's per-session limits. */
export function sessionCounts(o: ReviewOverview, filter: 'all' | 'word' | 'fact') {
  const words = filter === 'fact' ? 0 : Math.min(o.dueWordIds.size, WORDS_PER_REVIEW);
  const facts = filter === 'word' ? 0 : Math.min(o.dueFactIds.size, FACTS_PER_REVIEW);
  return { words, facts, total: words + facts };
}

/** "in 3 hours", "tomorrow", "in 5 days". Plain words, no dates to decode. */
export function whenLabel(iso: string | null, now = Date.now()): string {
  if (!iso) return 'not scheduled';
  const ms = new Date(iso).getTime() - now;
  if (ms <= 0) return 'now';
  const mins = Math.round(ms / 60_000);
  if (mins < 60) return `in ${Math.max(1, mins)} min`;
  const hours = Math.round(ms / 3_600_000);
  if (hours < 20) return `in ${hours} hour${hours !== 1 ? 's' : ''}`;
  const days = Math.round(ms / 86_400_000);
  if (days <= 1) return 'tomorrow';
  return `in ${days} days`;
}
