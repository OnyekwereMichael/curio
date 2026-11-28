import { useState, useEffect } from 'react';
import { Sidebar } from './Sidebar';
import { BottomNav } from './BottomNav';
import { EmailVerificationBanner } from './EmailVerificationBanner';
import { NotificationReEnableBanner } from './NotificationReEnableBanner';
import { OfflineBanner } from './OfflineBanner';
import { useAuth } from '../contexts/AuthContext';

import { StreakCounter } from './StreakCounter';
import { useStreak } from './useStreak';
import logo from '../../public/icon-192.png'
import { Search } from 'lucide-react';
import { DictionaryModal } from './DictionaryModal';
import { XpTodayChip } from './XpTodayChip';
import { XpToast } from './XpToast';


interface AppShellProps {
  children: React.ReactNode;
  /** Page title shown in the top nav bar */
  title?: string;
}

function TopNav({ title, onOpenDictionary }: { title: string; onOpenDictionary: () => void }) {
  const { user } = useAuth();
const { currentStreak, justIncremented, shieldCount } = useStreak();

  const avatarUrl = user?.user_metadata?.avatar_url;
  const fullName =
    user?.user_metadata?.full_name ||
    user?.user_metadata?.name ||
    user?.email?.split('@')[0] ||
    'Learner';

  const initials = fullName
    .split(' ')
    .map((n: string) => n[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  // e.g. "Saturday, 6 September"
  const dateLabel = new Date().toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  return (
    <header className="sticky top-0 z-20 bg-paper/95 backdrop-blur-md border-b border-line px-2 min-[360px]:px-3 sm:px-6 py-2 sm:py-3 flex items-center gap-1.5 min-[360px]:gap-2 sm:gap-4 min-w-0">
      <div className="flex items-center gap-2 lg:hidden shrink-0">
        <img src={logo} alt="Curi" className="w-6 h-6 sm:w-7 sm:h-7 rounded-md" />
        <span className="hidden min-[400px]:inline font-display font-bold text-lg text-ink-900 tracking-tight">Curi</span>
      </div>

      <div className="hidden lg:flex flex-col min-w-0">
        <h1 className="font-display font-bold text-title text-ink-900 leading-none">{title}</h1>
      </div>

      <div className="flex-1 min-w-0" />

      <button
        onClick={onOpenDictionary}
        className="p-1.5 sm:p-2 rounded-full text-ink-500 hover:text-ink-900 hover:bg-ink-900/5 transition-colors shrink-0 sm:mr-2"
        aria-label="Open Dictionary"
        title="Lookup a word (Cmd+K)"
      >
        <Search className="w-5 h-5 sm:w-[22px] sm:h-[22px]" />
      </button>

      <XpTodayChip />

     <StreakCounter count={currentStreak} shieldCount={shieldCount} justIncremented={justIncremented} />

      <div className="hidden md:flex shrink-0 items-center gap-1.5 bg-ink-900/[0.04] border border-line rounded-full px-4 py-1.5">
        <span className="text-xs font-medium text-ink-500 font-ui whitespace-nowrap">{dateLabel}</span>
      </div>

      <div className="flex shrink-0 items-center gap-2 ml-2 max-sm:hidden">
        {avatarUrl ? (
          <img
            src={avatarUrl}
            alt={fullName}
            className="w-8 h-8 rounded-full object-cover ring-2 ring-ember-500/20"
          />
        ) : (
          <div className="w-8 h-8 rounded-full bg-ember-50 text-ember-600 flex items-center justify-center text-xs font-bold font-ui">
            {initials}
          </div>
        )}
        <span className="hidden lg:block text-sm font-medium text-ink-900 max-w-[120px] truncate font-ui">
          {fullName}
        </span>
      </div>
    </header>
  );
}

export { TopNav };
export function AppShell({ children, title = 'Home' }: AppShellProps) {
  const [dictionaryOpen, setDictionaryOpen] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        // No dictionary lookups while a modal (e.g. a word test) is open.
        if (document.documentElement.dataset.modalOpen) return;
        setDictionaryOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);


  return (
    <div className="min-h-screen bg-paper font-ui text-ink-900 flex">
      <Sidebar />

      {/* Main content column */}
      <div className="flex-1 flex flex-col min-w-0">
        <TopNav title={title} onOpenDictionary={() => setDictionaryOpen(true)} />

        {/* Verification banner */}
        <OfflineBanner />
        <EmailVerificationBanner />
        <NotificationReEnableBanner />

        {/* Page content — one consistent gutter for every screen (pages that
            want a narrower reading column nest their own max-w-* inside
            this), with room at the bottom for the mobile tab bar. */}
        <main className="flex-1 overflow-y-auto pb-24 lg:pb-0">
          <div className="max-w-5xl mx-auto w-full px-4 sm:px-6">
            {children}
          </div>
        </main>
      </div>

      <BottomNav />

      <DictionaryModal isOpen={dictionaryOpen} onClose={() => setDictionaryOpen(false)} />
      <XpToast />
    </div>
  );
}
