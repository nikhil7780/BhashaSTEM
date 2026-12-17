'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  doc,
  documentId,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  CheckCircle2,
  Copy,
  Crown,
  Flame,
  Loader2,
  Map as MapIcon,
  Shield,
  Snowflake,
  Target,
  Trophy,
  Users,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';
import { useCollection, useDoc, useMemoFirebase } from '@/firebase';
import { useProfile } from '@/hooks/use-profile';
import { useToast } from '@/hooks/use-toast';
import type { UserProfile } from '@/lib/engagement/profile';
import {
  DAILY_GOAL,
  MAX_FREEZES,
  claimQuest,
  currentWeeklyXp,
  dailyGoalMet,
  dailyQuests,
  dayKey,
  displayStreak,
  leagueFor,
  topicMastery,
  weekKey,
  type DailyStats,
  type ReviewState,
} from '@/lib/engagement/gamification';

interface Squad {
  name: string;
  code: string;
  memberIds: string[];
  weeklyGoal: number;
  createdBy: string;
  progress?: Record<string, number>;
}

export default function QuestsPage() {
  const { user, firestore, profile } = useProfile();
  const today = dayKey();
  const thisWeek = weekKey();

  const dailyRef = useMemoFirebase(
    () => (firestore && user ? doc(firestore, 'users', user.uid, 'daily', today) : null),
    [firestore, user, today]
  );
  const { data: daily } = useDoc<DailyStats>(dailyRef);

  const streak = displayStreak(profile);
  const goalMet = dailyGoalMet(daily);

  return (
    <div className="space-y-6 p-4 md:p-8">
      <div>
        <h1 className="flex items-center gap-2 font-headline text-3xl font-bold">
          <Target className="h-7 w-7 text-primary" /> Quests & Leagues
        </h1>
        <p className="text-muted-foreground">Small daily wins, a league of people near your level, and a squad to learn with.</p>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Streak</CardDescription>
            <CardTitle className="flex items-center gap-2 text-4xl">
              <Flame className={cn('h-8 w-8', streak > 0 ? 'text-orange-500' : 'text-muted-foreground')} /> {streak}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-muted-foreground">
            <p>Longest: {profile?.longestStreak ?? 0} days</p>
            <p className="flex items-center gap-1">
              <Snowflake className="h-4 w-4 text-sky-400" />
              {profile?.streakFreezes ?? 0}/{MAX_FREEZES} freezes. You get 1 free each week; a freeze covers a missed day automatically.
            </p>
          </CardContent>
        </Card>
        <Card className={cn(goalMet && 'border-green-500/50')}>
          <CardHeader className="pb-2">
            <CardDescription>Daily goal</CardDescription>
            <CardTitle className="flex items-center gap-2 text-xl">
              {goalMet ? <CheckCircle2 className="h-6 w-6 text-green-500" /> : <Target className="h-6 w-6" />}
              {DAILY_GOAL.label}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">{goalMet ? 'Done! Your streak is safe today.' : 'One minute keeps your streak alive.'}</p>
            {!goalMet && (
              <Button asChild size="sm">
                <Link href="/bytes">Do a Byte</Link>
              </Button>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>This week</CardDescription>
            <CardTitle className="text-4xl">{currentWeeklyXp(profile, thisWeek)} XP</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            Personal best week: {(profile as UserProfile & { bestWeeklyXp?: number })?.bestWeeklyXp ?? 0} XP
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <DailyQuests daily={daily} />
        <League />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <SquadCard />
        <MasteryMap />
      </div>
    </div>
  );
}

function DailyQuests({ daily }: { daily: DailyStats | null }) {
  const { user, firestore } = useProfile();
  const { toast } = useToast();
  const [claiming, setClaiming] = useState<string | null>(null);
  const quests = dailyQuests();

  const claim = async (q: (typeof quests)[number]) => {
    if (!firestore || !user) return;
    setClaiming(q.id);
    try {
      const ok = await claimQuest(firestore, user.uid, q);
      if (ok) toast({ title: `Quest complete! +${q.xp} XP`, description: q.label });
    } finally {
      setClaiming(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Shield className="h-5 w-5 text-primary" /> Today's quests
        </CardTitle>
        <CardDescription>New quests every day.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {quests.map(q => {
          const done = Math.min(daily?.counts?.[q.kind] ?? 0, q.target);
          const complete = done >= q.target;
          const claimed = !!daily?.claimed?.[q.id];
          return (
            <div key={q.id} className="space-y-2 rounded-lg border p-3">
              <div className="flex items-center justify-between gap-2">
                <p className={cn('font-medium', claimed && 'text-muted-foreground line-through')}>{q.label}</p>
                <Badge variant="secondary">+{q.xp} XP</Badge>
              </div>
              <div className="flex items-center gap-3">
                <Progress value={(done / q.target) * 100} className="h-2 flex-1" />
                <span className="text-xs text-muted-foreground">
                  {done}/{q.target}
                </span>
                {complete && !claimed && (
                  <Button size="sm" onClick={() => claim(q)} disabled={claiming === q.id}>
                    {claiming === q.id ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Claim'}
                  </Button>
                )}
                {claimed && <CheckCircle2 className="h-5 w-5 text-green-500" />}
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

function League() {
  const { user, firestore, profile } = useProfile();
  const thisWeek = weekKey();
  const tier = leagueFor(profile?.totalXp ?? 0);

  const leagueQuery = useMemoFirebase(
    () => (firestore ? query(collection(firestore, 'users'), where('weekKey', '==', thisWeek), limit(500)) : null),
    [firestore, thisWeek]
  );
  const { data: weekUsers, isLoading } = useCollection<UserProfile>(leagueQuery);

  const rows = useMemo(() => {
    const members = (weekUsers || [])
      .filter(u => leagueFor(u.totalXp ?? 0).name === tier.name)
      .sort((a, b) => (b.weeklyXp ?? 0) - (a.weeklyXp ?? 0));
    const myIdx = members.findIndex(m => m.id === user?.uid);
    const shown = new Set<number>([0, 1, 2]);
    if (myIdx >= 0) for (let i = myIdx - 2; i <= myIdx + 2; i++) if (i >= 0 && i < members.length) shown.add(i);
    return { members, myIdx, shown: Array.from(shown).filter(i => i < members.length).sort((a, b) => a - b) };
  }, [weekUsers, tier.name, user?.uid]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Trophy className="h-5 w-5 text-amber-500" />
          <span className={cn('bg-gradient-to-r bg-clip-text text-transparent', tier.color)}>{tier.name} League</span>
        </CardTitle>
        <CardDescription>
          This week's XP among students at your level. You only see the podium and the people around you, never a
          full ranking.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <Loader2 className="h-5 w-5 animate-spin" />
        ) : rows.members.length === 0 || rows.myIdx === -1 ? (
          <p className="text-sm text-muted-foreground">Earn XP this week (a Byte or quiz) to join your league.</p>
        ) : (
          <div className="space-y-1">
            {rows.shown.map((i, k) => {
              const m = rows.members[i];
              const gap = k > 0 && i - rows.shown[k - 1] > 1;
              return (
                <div key={m.id}>
                  {gap && <p className="py-1 text-center text-xs text-muted-foreground">⋯</p>}
                  <div
                    className={cn(
                      'flex items-center gap-3 rounded-md px-3 py-2',
                      m.id === user?.uid ? 'bg-primary/15 font-semibold' : 'hover:bg-muted/50'
                    )}
                  >
                    <span className="w-6 text-center text-sm">
                      {i < 3 ? <Crown className={cn('mx-auto h-4 w-4', ['text-yellow-500', 'text-slate-400', 'text-amber-700'][i])} /> : i + 1}
                    </span>
                    <Link href={`/profile?id=${m.id}`} className="flex-1 truncate hover:underline">
                      {m.name}
                      {m.id === user?.uid && ' (you)'}
                    </Link>
                    <span className="font-mono text-sm">{m.weeklyXp ?? 0} XP</span>
                  </div>
                </div>
              );
            })}
            {rows.myIdx > 2 && (
              <p className="pt-2 text-xs text-muted-foreground">
                {(rows.members[rows.myIdx - 1]?.weeklyXp ?? 0) - (rows.members[rows.myIdx]?.weeklyXp ?? 0) + 1} XP to move up one place.
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function randomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}

const SQUAD_MAX = 5;

function SquadCard() {
  const { user, firestore, profile } = useProfile();
  const { toast } = useToast();
  const thisWeek = weekKey();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  const squadRef = useMemoFirebase(
    () => (firestore && profile?.squadId ? doc(firestore, 'squads', profile.squadId) : null),
    [firestore, profile?.squadId]
  );
  const { data: squad } = useDoc<Squad>(squadRef);
  const membersQuery = useMemoFirebase(
    () =>
      firestore && squad?.memberIds?.length
        ? query(collection(firestore, 'users'), where(documentId(), 'in', squad.memberIds.slice(0, 10)))
        : null,
    [firestore, squad?.memberIds?.join(',')]
  );
  const { data: members } = useCollection<UserProfile>(membersQuery);

  const create = async () => {
    if (!firestore || !user || name.trim().length < 2) return;
    setBusy(true);
    try {
      const ref = await addDoc(collection(firestore, 'squads'), {
        name: name.trim(),
        code: randomCode(),
        memberIds: [user.uid],
        weeklyGoal: 50,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        progress: {},
      });
      await updateDoc(doc(firestore, 'users', user.uid), { squadId: ref.id });
      toast({ title: 'Squad created', description: 'Share the code with up to 4 friends.' });
    } finally {
      setBusy(false);
    }
  };

  const join = async () => {
    if (!firestore || !user || code.trim().length < 4) return;
    setBusy(true);
    try {
      const snap = await getDocs(query(collection(firestore, 'squads'), where('code', '==', code.trim().toUpperCase()), limit(1)));
      const found = snap.docs[0];
      if (!found) {
        toast({ variant: 'destructive', title: 'No squad with that code' });
        return;
      }
      if ((found.data().memberIds || []).length >= SQUAD_MAX) {
        toast({ variant: 'destructive', title: 'That squad is full' });
        return;
      }
      const batch = writeBatch(firestore);
      batch.update(found.ref, { memberIds: arrayUnion(user.uid) });
      batch.update(doc(firestore, 'users', user.uid), { squadId: found.id });
      await batch.commit();
      toast({ title: `Joined ${found.data().name}` });
    } finally {
      setBusy(false);
    }
  };

  const leave = async () => {
    if (!firestore || !user || !profile?.squadId) return;
    const batch = writeBatch(firestore);
    batch.update(doc(firestore, 'squads', profile.squadId), { memberIds: arrayRemove(user.uid) });
    batch.update(doc(firestore, 'users', user.uid), { squadId: null });
    await batch.commit();
  };

  const progress = squad?.progress?.[thisWeek] ?? 0;
  const goal = squad?.weeklyGoal ?? 50;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Users className="h-5 w-5 text-primary" /> Study squad
        </CardTitle>
        <CardDescription>3-5 friends share one weekly goal. Every Byte, quiz or focus session counts.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {squad ? (
          <>
            <div className="flex items-center justify-between">
              <p className="text-lg font-semibold">{squad.name}</p>
              <button
                className="flex items-center gap-1 rounded-md border px-2 py-1 font-mono text-sm hover:bg-muted"
                onClick={() => {
                  navigator.clipboard?.writeText(squad.code);
                  toast({ title: 'Code copied' });
                }}
              >
                {squad.code} <Copy className="h-3 w-3" />
              </button>
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-sm">
                <span>Weekly goal</span>
                <span>
                  {progress}/{goal} activities
                </span>
              </div>
              <Progress value={Math.min(100, (progress / goal) * 100)} className="h-3" />
              {progress >= goal && <p className="text-sm font-medium text-green-500">Goal smashed this week!</p>}
            </div>
            <div className="space-y-1">
              {(members || []).map(m => (
                <div key={m.id} className="flex items-center justify-between rounded-md px-2 py-1 text-sm hover:bg-muted/50">
                  <span>{m.name}</span>
                  <span className="flex items-center gap-1 text-muted-foreground">
                    <Flame className="h-3 w-3 text-orange-500" /> {displayStreak(m)} · {currentWeeklyXp(m, thisWeek)} XP
                  </span>
                </div>
              ))}
            </div>
            <Button variant="ghost" size="sm" onClick={leave}>
              Leave squad
            </Button>
          </>
        ) : (
          <div className="space-y-4">
            <div className="flex gap-2">
              <Input value={name} onChange={e => setName(e.target.value)} placeholder="Squad name" />
              <Button onClick={create} disabled={busy || name.trim().length < 2}>
                Create
              </Button>
            </div>
            <div className="flex gap-2">
              <Input value={code} onChange={e => setCode(e.target.value)} placeholder="Join with code" className="font-mono uppercase" />
              <Button variant="outline" onClick={join} disabled={busy || code.trim().length < 4}>
                Join
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function MasteryMap() {
  const { user, firestore } = useProfile();
  const reviewsRef = useMemoFirebase(
    () => (firestore && user ? collection(firestore, 'users', user.uid, 'reviews') : null),
    [firestore, user]
  );
  const { data: reviews, isLoading } = useCollection<ReviewState>(reviewsRef);

  const bySubject = useMemo(() => {
    const map = new Map<string, Map<string, ReviewState[]>>();
    (reviews || []).forEach(r => {
      const s = r.subject || 'Other';
      const t = r.topic || 'General';
      if (!map.has(s)) map.set(s, new Map());
      const topics = map.get(s)!;
      topics.set(t, [...(topics.get(t) || []), r]);
    });
    return map;
  }, [reviews]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MapIcon className="h-5 w-5 text-primary" /> Mastery map
        </CardTitle>
        <CardDescription>A topic lights up at 80%+ accuracy over at least 2 attempts, so it shows real progress, not just activity.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <Loader2 className="h-5 w-5 animate-spin" />
        ) : bySubject.size === 0 ? (
          <p className="text-sm text-muted-foreground">
            Answer a few <Link href="/bytes" className="underline">Bytes</Link> to start lighting up topics.
          </p>
        ) : (
          Array.from(bySubject.entries()).map(([subject, topics]) => (
            <div key={subject} className="space-y-2">
              <p className="text-sm font-semibold">{subject}</p>
              <div className="flex flex-wrap gap-2">
                {Array.from(topics.entries()).map(([topic, rs]) => {
                  const acc = topicMastery(rs);
                  const attempts = rs.reduce((a, r) => a + r.attempts, 0);
                  const mastered = acc >= 0.8 && attempts >= 2;
                  return (
                    <span
                      key={topic}
                      title={`${Math.round(acc * 100)}% over ${attempts} attempts`}
                      className={cn(
                        'rounded-lg border px-3 py-1.5 text-sm',
                        mastered
                          ? 'border-green-500 bg-green-500/20 shadow-[0_0_12px_rgba(34,197,94,0.35)]'
                          : acc >= 0.5
                            ? 'border-amber-500/60 bg-amber-500/10'
                            : 'border-dashed text-muted-foreground'
                      )}
                    >
                      {topic} · {Math.round(acc * 100)}%
                    </span>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}
