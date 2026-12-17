'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { collection, doc, orderBy, query } from 'firebase/firestore';
import { ArrowRight, CalendarDays, CheckCircle2, Flame, Snowflake, Sparkles, Target, Zap } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';
import { useCollection, useDoc, useMemoFirebase } from '@/firebase';
import { useProfile } from '@/hooks/use-profile';
import { isProfileComplete } from '@/lib/engagement/profile';
import {
  DAILY_GOAL,
  dailyGoalMet,
  dailyQuests,
  dayKey,
  displayStreak,
  leagueFor,
  type DailyStats,
} from '@/lib/engagement/gamification';
import { eventFit } from '@/lib/engagement/team-matching';
import { formatDate, type CampusEvent } from '@/lib/engagement/campus';

/** Streak, daily goal, quests and the best-matching event, at the top of the dashboard. */
export function DashboardStrip() {
  const { user, firestore, profile } = useProfile();
  const today = dayKey();

  const dailyRef = useMemoFirebase(
    () => (firestore && user ? doc(firestore, 'users', user.uid, 'daily', today) : null),
    [firestore, user, today]
  );
  const eventsQuery = useMemoFirebase(
    () => (firestore ? query(collection(firestore, 'events'), orderBy('startDate', 'asc')) : null),
    [firestore]
  );
  const { data: daily } = useDoc<DailyStats>(dailyRef);
  const { data: events } = useCollection<Omit<CampusEvent, 'id'>>(eventsQuery);

  const topEvent = useMemo(() => {
    const open = ((events || []) as CampusEvent[]).filter(e => e.status === 'open' && e.deadline >= today);
    return open
      .map(e => ({ e, fit: eventFit(profile || {}, e) }))
      .sort((a, b) => b.fit - a.fit)[0];
  }, [events, profile, today]);

  const streak = displayStreak(profile);
  const goalMet = dailyGoalMet(daily);
  const quests = dailyQuests(today);
  const questsDone = quests.filter(q => (daily?.counts?.[q.kind] ?? 0) >= q.target).length;
  const tier = leagueFor(profile?.totalXp ?? 0);

  return (
    <div className="space-y-4">
      {profile && !isProfileComplete(profile) && (
        <Card className="border-primary/40 bg-gradient-to-r from-primary/15 to-accent/10">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="flex items-center gap-3">
              <Sparkles className="h-6 w-6 text-primary" />
              <div>
                <p className="font-medium">Tell us what you love (cricket, films, gaming...)</p>
                <p className="text-sm text-muted-foreground">We'll explain concepts through it and match you to the right teams.</p>
              </div>
            </div>
            <Button asChild>
              <Link href="/onboarding">Set up in 30 seconds</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Card className={cn(goalMet && 'border-green-500/40')}>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Streak</CardTitle>
            <Flame className={cn('h-5 w-5', streak > 0 ? 'text-orange-500' : 'text-muted-foreground')} />
          </CardHeader>
          <CardContent className="space-y-1">
            <p className="text-2xl font-bold">{streak} {streak === 1 ? 'day' : 'days'}</p>
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              {goalMet ? (
                <>
                  <CheckCircle2 className="h-3 w-3 text-green-500" /> Today's goal done
                </>
              ) : (
                <>
                  <Snowflake className="h-3 w-3 text-sky-400" /> {profile?.streakFreezes ?? 0} freezes · {DAILY_GOAL.label}
                </>
              )}
            </p>
          </CardContent>
        </Card>

        <Link href="/bytes">
          <Card className="h-full transition-colors hover:bg-muted/40">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Bytes</CardTitle>
              <Zap className="h-5 w-5 text-primary" />
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-bold">{(daily?.counts?.byte ?? 0) + (daily?.counts?.review ?? 0)} today</p>
              <p className="flex items-center gap-1 text-xs text-muted-foreground">
                One-minute lessons <ArrowRight className="h-3 w-3" />
              </p>
            </CardContent>
          </Card>
        </Link>

        <Link href="/quests">
          <Card className="h-full transition-colors hover:bg-muted/40">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Quests · {tier.name} League</CardTitle>
              <Target className="h-5 w-5 text-primary" />
            </CardHeader>
            <CardContent className="space-y-2">
              <p className="text-2xl font-bold">
                {questsDone}/{quests.length} done
              </p>
              <Progress value={(questsDone / quests.length) * 100} className="h-1.5" />
            </CardContent>
          </Card>
        </Link>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Top event for you</CardTitle>
            <CalendarDays className="h-5 w-5 text-primary" />
          </CardHeader>
          <CardContent>
            {topEvent ? (
              <Link href={`/campus/events/${topEvent.e.id}`} className="group block">
                <p className="line-clamp-1 font-semibold group-hover:underline">{topEvent.e.title}</p>
                <p className="text-xs text-muted-foreground">
                  {Math.round(topEvent.fit * 100)}% match · apply by {formatDate(topEvent.e.deadline)}
                </p>
              </Link>
            ) : (
              <Link href="/campus" className="text-sm text-muted-foreground hover:underline">
                No open events yet. Browse campus
              </Link>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
