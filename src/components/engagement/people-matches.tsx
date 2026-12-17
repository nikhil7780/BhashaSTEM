'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { collection, limit, query } from 'firebase/firestore';
import { Heart, Loader2, Puzzle, Sparkles } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';
import { useCollection, useMemoFirebase } from '@/firebase';
import { useProfile } from '@/hooks/use-profile';
import { roleLabel, type UserProfile } from '@/lib/engagement/profile';
import { interestMatches, skillMatches, type MatchPerson } from '@/lib/engagement/matching';
import { MessageButton } from './message-button';

type Mode = 'interests' | 'skills';

/** "Find your people": classmates with similar interests, or skills that complement yours. */
export function PeopleMatches() {
  const { user, firestore, profile } = useProfile();
  const [mode, setMode] = useState<Mode>('interests');
  const usersQuery = useMemoFirebase(() => (firestore ? query(collection(firestore, 'users'), limit(400)) : null), [firestore]);
  const { data: users, isLoading } = useCollection<UserProfile>(usersQuery);

  const people = useMemo(
    () => ((users || []) as (UserProfile & { id: string })[]).filter(u => u.id !== user?.uid && u.name && u.profileCompletedAt),
    [users, user?.uid]
  );

  const me: MatchPerson | null = profile && user ? { ...profile, id: user.uid } : null;
  const byInterest = useMemo(() => (me ? interestMatches(me, people).slice(0, 12) : []), [me, people]);
  const bySkill = useMemo(() => (me ? skillMatches(me, people).slice(0, 12) : []), [me, people]);

  const noInterests = !profile?.interests?.length;
  const noSkills = !profile?.skills?.length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-xl font-semibold">
          <Sparkles className="h-5 w-5 text-primary" /> Recommended for you
        </h2>
        <div className="flex gap-1 rounded-lg border bg-muted/40 p-1">
          {([
            ['interests', 'Similar interests', Heart],
            ['skills', 'Complementary skills', Puzzle],
          ] as const).map(([m, label, Icon]) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={cn('flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm', mode === m ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground')}
            >
              <Icon className="h-4 w-4" /> {label}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <Loader2 className="h-6 w-6 animate-spin" />
      ) : (mode === 'interests' ? noInterests : noSkills) ? (
        <Card className="border-dashed p-6 text-center text-sm text-muted-foreground">
          Add your {mode === 'interests' ? 'interests' : 'skills'} to get matched.{' '}
          <Link href="/onboarding" className="text-primary underline">
            Update learning profile
          </Link>
        </Card>
      ) : (mode === 'interests' ? byInterest : bySkill).length === 0 ? (
        <Card className="border-dashed p-6 text-center text-sm text-muted-foreground">No matches yet. As more people complete their profiles, they will show up here.</Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {(mode === 'interests' ? byInterest : bySkill).map(m => {
            const p = m.person as UserProfile & { id: string };
            return (
              <Card key={p.id} className="flex flex-col">
                <CardContent className="flex flex-1 flex-col gap-3 p-5">
                  <div className="flex items-center gap-3">
                    <Avatar className="h-11 w-11">
                      <AvatarFallback className="bg-primary/10 text-primary">{p.name.charAt(0)}</AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      <Link href={`/profile?id=${p.id}`} className="font-semibold hover:underline">
                        {p.name}
                      </Link>
                      <p className="truncate text-xs text-muted-foreground">
                        {[roleLabel(p), p.year ? `Year ${p.year}` : null, p.branch].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <Badge variant="secondary" className="ml-auto shrink-0">
                      {Math.round(m.score * 100)}%
                    </Badge>
                  </div>
                  {mode === 'interests' ? (
                    <div className="space-y-1">
                      <p className="text-xs text-muted-foreground">You both like</p>
                      <div className="flex flex-wrap gap-1">
                        {'shared' in m &&
                          m.shared.map(s => (
                            <span key={s} className="rounded-full border border-pink-500/40 bg-pink-500/10 px-2 py-0.5 text-xs">
                              {s}
                            </span>
                          ))}
                      </div>
                      {'reasons' in m && m.reasons.length > 1 && <p className="text-xs text-muted-foreground">{m.reasons.slice(1).join(' · ')}</p>}
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <p className="text-xs text-muted-foreground">Brings skills you don't have</p>
                      <div className="flex flex-wrap gap-1">
                        {'brings' in m &&
                          m.brings.slice(0, 5).map(s => (
                            <span key={s} className="rounded-full border border-green-500/40 bg-green-500/10 px-2 py-0.5 text-xs">
                              {s}
                            </span>
                          ))}
                      </div>
                    </div>
                  )}
                  <div className="mt-auto flex gap-2 pt-1">
                    <MessageButton userId={p.id} />
                    <Button asChild size="sm" variant="ghost">
                      <Link href={`/profile?id=${p.id}`}>Profile</Link>
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
