import { useState, useEffect } from 'react';
import { Star, Circle } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/superbase';

interface ActivityDay {
    activity_date: string;
    quiz_perfect: boolean;
}

export function StreakCalendar() {
    const { user } = useAuth();
    const [activity, setActivity] = useState<ActivityDay[]>([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        if (!user) return;

        async function fetchActivity() {
            const thirtyDaysAgo = new Date();
            thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

            const { data } = await supabase
                .from('user_activity_log')
                .select('activity_date, quiz_perfect')
                .eq('user_id', user?.id)
                .gte('activity_date', thirtyDaysAgo.toISOString().split('T')[0]);

            setActivity(data ?? []);
            setLoading(false);
        }

        fetchActivity();
    }, [user]);

    // Build the last 30 days as a simple grid, most recent last.
    const days = Array.from({ length: 30 }, (_, i) => {
        const d = new Date();
        d.setDate(d.getDate() - (29 - i));
        return d.toISOString().split('T')[0];
    });

    function getDayStatus(dateStr: string) {
        const entry = activity.find((a) => a.activity_date === dateStr);
        if (!entry) return 'none';
        return entry.quiz_perfect ? 'perfect' : 'active';
    }

    if (loading) {
        return <div className="h-24 bg-ink-900/5 rounded-card animate-pulse" />;
    }

    const statuses = days.map((d) => getDayStatus(d));
    const perfectCount = statuses.filter((x) => x === 'perfect').length;
    const activeCount = statuses.filter((x) => x !== 'none').length;
    const today = days[days.length - 1];

    return (
        <section className="flex flex-col gap-4 font-ui" aria-label="Last 30 days">
            <div className="flex items-baseline justify-between">
                <h2 className="font-display text-heading font-bold text-ink-900">Last 30 days</h2>
                <span className="text-xs text-ink-500">{activeCount} active {activeCount === 1 ? 'day' : 'days'}</span>
            </div>
            <div className="bg-surface rounded-card border border-line shadow-card overflow-hidden">
                <div className="px-6 py-7">
                    <div className="grid grid-cols-6 gap-3.5 sm:grid-cols-10 sm:gap-3">
                        {days.map((dateStr, i) => {
                            const status = statuses[i];
                            const isToday = dateStr === today;
                            return (
                                <div
                                    key={dateStr}
                                    title={dateStr}
                                    className={`aspect-square rounded-tag flex items-center justify-center ${isToday ? 'ring-2 ring-ember-600 ring-offset-[3px] ring-offset-surface' : ''}`}
                                >
                                    {status === 'perfect' ? (
                                        <div className="w-full h-full rounded-tag bg-gold-50 border border-gold-500/40 flex items-center justify-center">
                                            <Star size={16} className="text-gold-500 fill-gold-500" />
                                        </div>
                                    ) : status === 'active' ? (
                                        <div className="w-full h-full rounded-tag bg-moss-50 border border-moss-600/25 flex items-center justify-center">
                                            <Circle size={10} className="text-moss-600 fill-moss-600" />
                                        </div>
                                    ) : (
                                        <div className="w-full h-full rounded-tag bg-ink-900/5" />
                                    )}
                                </div>
                            );
                        })}
                    </div>
                </div>
                <div className="grid grid-cols-3 divide-x divide-line border-t border-line text-center">
                    <div className="px-3 py-5">
                        <p className="text-lg font-bold text-ink-900 tabular-nums">{activeCount}</p>
                        <p className="text-xs text-ink-500 mt-1">Active days</p>
                    </div>
                    <div className="px-3 py-5">
                        <p className="text-lg font-bold text-ink-900 tabular-nums">{perfectCount}</p>
                        <p className="text-xs text-ink-500 mt-1">Perfect quizzes</p>
                    </div>
                    <div className="px-4 py-5 flex flex-col items-start justify-center gap-2.5 text-xs text-ink-500">
                        <span className="flex items-center gap-1.5"><Star size={11} className="text-gold-500 fill-gold-500" />Perfect quiz</span>
                        <span className="flex items-center gap-1.5"><Circle size={7} className="text-moss-600 fill-moss-600" />Active</span>
                    </div>
                </div>
            </div>
        </section>
    );
}
