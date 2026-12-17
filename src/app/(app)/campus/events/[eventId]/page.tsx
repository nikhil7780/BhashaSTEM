'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  increment,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  ExternalLink,
  Loader2,
  MapPin,
  Sparkles,
  Trophy,
  Users,
  Wand2,
  XCircle,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Progress } from '@/components/ui/progress';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { cn } from '@/lib/utils';
import { useCollection, useDoc, useMemoFirebase } from '@/firebase';
import { useProfile } from '@/hooks/use-profile';
import { useToast } from '@/hooks/use-toast';
import { ChipSelect } from '@/components/engagement/chip-select';
import { isStaff } from '@/lib/engagement/profile';
import {
  AVAILABILITY_OPTIONS,
  EVENT_PARTICIPATION_XP,
  formatDate,
  type ApplicationMode,
  type CampusEvent,
  type EventApplication,
  type EventTeam,
} from '@/lib/engagement/campus';
import { eventFit, formTeams } from '@/lib/engagement/team-matching';
import { dayKey, recordActivity } from '@/lib/engagement/gamification';
import { callAi } from '@/lib/api/ai-client';
import { MessageButton } from '@/components/engagement/message-button';
import { skillMatches, type MatchPerson } from '@/lib/engagement/matching';
import { documentId, query, where } from 'firebase/firestore';

export default function EventDetailPage() {
  const params = useParams<{ eventId: string }>();
  const eventId = params.eventId;
  const { user, firestore, profile } = useProfile();

  const eventRef = useMemoFirebase(() => (firestore ? doc(firestore, 'events', eventId) : null), [firestore, eventId]);
  const appsRef = useMemoFirebase(
    () => (firestore ? collection(firestore, 'events', eventId, 'applications') : null),
    [firestore, eventId]
  );
  const teamsRef = useMemoFirebase(() => (firestore ? collection(firestore, 'events', eventId, 'teams') : null), [firestore, eventId]);
  const { data: event, isLoading } = useDoc<Omit<CampusEvent, 'id'>>(eventRef);
  const { data: applications } = useCollection<Omit<EventApplication, 'id'>>(appsRef);
  const { data: teams } = useCollection<Omit<EventTeam, 'id'>>(teamsRef);

  if (isLoading || !event) {
    return isLoading ? <Loader2 className="h-6 w-6 animate-spin" /> : <p>Event not found.</p>;
  }

  const ev = { ...event, id: eventId } as CampusEvent;
  const staff = isStaff(profile?.userType);
  const isOrganizer = user?.uid === ev.organizerId || staff;
  const myApp = applications?.find(a => a.id === user?.uid) as EventApplication | undefined;
  const myTeam = teams?.find(t => user && t.memberIds.includes(user.uid)) as EventTeam | undefined;
  const fit = eventFit(profile || {}, ev);

  return (
    <div className="space-y-6">
      <Link href="/campus" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> All events
      </Link>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{ev.type}</Badge>
            <Badge variant={ev.status === 'completed' ? 'secondary' : 'default'} className="capitalize">
              {ev.status.replace('-', ' ')}
            </Badge>
            {!staff && (profile?.skills?.length ?? 0) > 0 && ev.status !== 'completed' && (
              <Badge variant="secondary" className="gap-1">
                <Sparkles className="h-3 w-3" /> {Math.round(fit * 100)}% skill match
              </Badge>
            )}
          </div>
          <CardTitle className="font-headline text-2xl">{ev.title}</CardTitle>
          <CardDescription className="whitespace-pre-line text-base">{ev.description}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm md:grid-cols-2">
          <p className="flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-muted-foreground" />
            {formatDate(ev.startDate)}
            {ev.endDate && ev.endDate !== ev.startDate && ` – ${formatDate(ev.endDate)}`} · apply by {formatDate(ev.deadline)}
          </p>
          {ev.venue && (
            <p className="flex items-center gap-2">
              <MapPin className="h-4 w-4 text-muted-foreground" /> {ev.venue}
            </p>
          )}
          <p className="flex items-center gap-2">
            <Users className="h-4 w-4 text-muted-foreground" /> Teams of {ev.teamSize.min}-{ev.teamSize.max} · organized by {ev.organizerName}
          </p>
          {ev.link && (
            <a href={ev.link} target="_blank" rel="noreferrer" className="flex items-center gap-2 text-primary hover:underline">
              <ExternalLink className="h-4 w-4" /> Event link
            </a>
          )}
          <div className="flex flex-wrap gap-1 md:col-span-2">
            {ev.requiredSkills.map(s => (
              <span
                key={s}
                className={cn('rounded-full border px-2 py-0.5 text-xs', profile?.skills?.includes(s) && 'border-primary bg-primary/10 text-primary')}
              >
                {s}
              </span>
            ))}
          </div>
          {ev.status === 'completed' && ev.resultsSummary && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 md:col-span-2">
              <p className="mb-1 flex items-center gap-2 font-semibold">
                <Trophy className="h-4 w-4 text-amber-500" /> Results
              </p>
              <p className="whitespace-pre-line">{ev.resultsSummary}</p>
            </div>
          )}
        </CardContent>
      </Card>

      {myTeam && <MyTeamCard event={ev} team={myTeam} />}
      {!staff && (!isOrganizer || myApp) ? <StudentPanel event={ev} application={myApp} hasTeam={!!myTeam} /> : null}
      {!staff && myApp && myApp.mode !== 'team' && ev.status !== 'completed' && (
        <SuggestedTeammates event={ev} applications={(applications || []) as EventApplication[]} />
      )}
      {isOrganizer && (
        <OrganizerPanel
          event={ev}
          applications={(applications || []) as EventApplication[]}
          teams={(teams || []) as EventTeam[]}
        />
      )}
    </div>
  );
}

function StudentPanel({ event, application, hasTeam }: { event: CampusEvent; application?: EventApplication; hasTeam: boolean }) {
  const { user, firestore, profile } = useProfile();
  const { toast } = useToast();
  const [mode, setMode] = useState<ApplicationMode>('match');
  const [availability, setAvailability] = useState<string[]>([]);
  const [teamName, setTeamName] = useState('');
  const [teammates, setTeammates] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const open = event.status === 'open' && event.deadline >= dayKey();

  const apply = async () => {
    if (!firestore || !user || !profile) return;
    setBusy(true);
    try {
      await setDoc(doc(firestore, 'events', event.id, 'applications', user.uid), {
        uid: user.uid,
        name: profile.name,
        skills: profile.skills || [],
        year: profile.year ?? null,
        availability,
        mode,
        teamName: mode === 'team' ? teamName.trim() : '',
        teammates: mode === 'team' ? teammates.trim() : '',
        note: note.trim(),
        createdAt: serverTimestamp(),
      });
      await updateDoc(doc(firestore, 'events', event.id), { applicantCount: increment(1) });
      recordActivity(firestore, user.uid, 'event-apply', 10);
      toast({
        title: 'Application sent!',
        description: mode === 'match' ? "We'll suggest teammates who complement your skills." : 'See you there.',
      });
    } catch (e) {
      console.error(e);
      toast({ variant: 'destructive', title: 'Could not apply' });
    } finally {
      setBusy(false);
    }
  };

  const withdraw = async () => {
    if (!firestore || !user) return;
    await deleteDoc(doc(firestore, 'events', event.id, 'applications', user.uid));
    await updateDoc(doc(firestore, 'events', event.id), { applicantCount: increment(-1) });
  };

  const claimXp = async () => {
    if (!firestore || !user || !application || application.xpClaimed) return;
    await updateDoc(doc(firestore, 'events', event.id, 'applications', user.uid), { xpClaimed: true });
    await recordActivity(firestore, user.uid, 'event-apply', EVENT_PARTICIPATION_XP);
    toast({ title: `+${EVENT_PARTICIPATION_XP} XP for taking part!` });
  };

  if (application) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <CheckCircle2 className="h-5 w-5 text-green-500" /> You're registered
          </CardTitle>
          <CardDescription>
            {application.mode === 'match'
              ? hasTeam
                ? 'Your suggested team is above.'
                : 'Waiting for the organizer to form teams. You will see your suggested team here.'
              : application.mode === 'team'
                ? `Registered as team "${application.teamName}".`
                : 'Registered solo.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {event.status === 'completed' ? (
            application.xpClaimed ? (
              <Badge variant="secondary">Participation XP claimed</Badge>
            ) : (
              <Button onClick={claimXp} className="gap-1">
                <Trophy className="h-4 w-4" /> Claim {EVENT_PARTICIPATION_XP} XP
              </Button>
            )
          ) : (
            open && (
              <Button variant="outline" onClick={withdraw}>
                Withdraw
              </Button>
            )
          )}
        </CardContent>
      </Card>
    );
  }

  if (!open) {
    return (
      <Card>
        <CardContent className="p-6 text-sm text-muted-foreground">Applications are closed for this event.</CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Apply</CardTitle>
        <CardDescription>Your skills from your profile are shared with the organizer for team matching.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <RadioGroup value={mode} onValueChange={v => setMode(v as ApplicationMode)} className="grid gap-2 md:grid-cols-3">
          {[
            { v: 'match', label: 'Find me a team', hint: 'Matched by complementary skills' },
            { v: 'team', label: 'I have a team', hint: 'Register your own team' },
            { v: 'solo', label: 'Solo', hint: 'For solo events and talks' },
          ].map(o => (
            <Label key={o.v} htmlFor={`mode-${o.v}`} className="flex cursor-pointer items-start gap-2 rounded-lg border p-3 font-normal hover:bg-muted">
              <RadioGroupItem id={`mode-${o.v}`} value={o.v} className="mt-1" />
              <span>
                <span className="block font-medium">{o.label}</span>
                <span className="text-xs text-muted-foreground">{o.hint}</span>
              </span>
            </Label>
          ))}
        </RadioGroup>
        {mode === 'team' && (
          <div className="grid gap-3 md:grid-cols-2">
            <Input value={teamName} onChange={e => setTeamName(e.target.value)} placeholder="Team name" />
            <Input value={teammates} onChange={e => setTeammates(e.target.value)} placeholder="Teammates' names" />
          </div>
        )}
        <div className="space-y-2">
          <Label>When can you work on it?</Label>
          <ChipSelect options={AVAILABILITY_OPTIONS} value={availability} onChange={setAvailability} allowCustom={false} />
        </div>
        <Textarea value={note} onChange={e => setNote(e.target.value)} placeholder="Anything the organizer should know? (optional)" maxLength={300} />
        {(profile?.skills?.length ?? 0) === 0 && (
          <p className="text-sm text-amber-500">
            Tip: <Link href="/onboarding" className="underline">add your skills</Link> first for better team matches.
          </p>
        )}
        <Button onClick={apply} disabled={busy || (mode === 'team' && !teamName.trim())}>
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Apply
        </Button>
      </CardContent>
    </Card>
  );
}

function MyTeamCard({ event, team }: { event: CampusEvent; team: EventTeam }) {
  const { user, firestore } = useProfile();
  const mine = user ? team.responses?.[user.uid] : undefined;

  const respond = (r: 'accepted' | 'declined') => {
    if (!firestore || !user) return;
    updateDoc(doc(firestore, 'events', event.id, 'teams', team.id), { [`responses.${user.uid}`]: r });
  };

  return (
    <Card className="border-primary/40">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <Sparkles className="h-5 w-5 text-primary" /> Your suggested team
        </CardTitle>
        {team.explanation && <CardDescription className="text-base">{team.explanation}</CardDescription>}
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {team.memberNames.map((n, i) => {
            const r = team.responses?.[team.memberIds[i]];
            return (
              <Badge key={team.memberIds[i]} variant="outline" className="gap-1 py-1">
                {r === 'accepted' && <CheckCircle2 className="h-3 w-3 text-green-500" />}
                {r === 'declined' && <XCircle className="h-3 w-3 text-red-500" />}
                {n}
              </Badge>
            );
          })}
        </div>
        <div className="space-y-1">
          <p className="text-sm">Skill coverage: {Math.round(team.coverage * 100)}%</p>
          <Progress value={team.coverage * 100} className="h-2" />
          {team.missingSkills.length > 0 && (
            <p className="text-xs text-muted-foreground">Still needed: {team.missingSkills.join(', ')}</p>
          )}
        </div>
        {event.status !== 'completed' && (
          <div className="flex gap-2">
            <Button size="sm" variant={mine === 'accepted' ? 'default' : 'outline'} onClick={() => respond('accepted')}>
              {mine === 'accepted' ? "I'm in ✓" : "I'm in"}
            </Button>
            <Button size="sm" variant={mine === 'declined' ? 'destructive' : 'ghost'} onClick={() => respond('declined')}>
              Not for me
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function OrganizerPanel({
  event,
  applications,
  teams,
}: {
  event: CampusEvent;
  applications: EventApplication[];
  teams: EventTeam[];
}) {
  const { user, firestore } = useProfile();
  const { toast } = useToast();
  const [forming, setForming] = useState(false);
  const [summary, setSummary] = useState('');
  const [completing, setCompleting] = useState(false);

  const matchPool = useMemo(() => applications.filter(a => a.mode === 'match'), [applications]);
  const ownTeams = applications.filter(a => a.mode === 'team');
  const nameOf = (uid: string) => applications.find(a => a.uid === uid)?.name || 'Student';

  const form = async () => {
    if (!firestore || matchPool.length === 0) return;
    setForming(true);
    try {
      const suggestions = formTeams(
        matchPool.map(a => ({ uid: a.uid, name: a.name, skills: a.skills || [], year: a.year, availability: a.availability })),
        { requiredSkills: event.requiredSkills, minSize: event.teamSize.min, maxSize: event.teamSize.max }
      );

      let explanations: string[] = [];
      try {
        const res = await callAi<{ explanations: string[] }>('team-explanations', {
          eventTitle: event.title,
          requiredSkills: event.requiredSkills,
          teams: suggestions.map(t => ({
            members: t.memberIds.map(id => {
              const a = matchPool.find(p => p.uid === id)!;
              return { name: a.name, skills: a.skills || [], year: a.year ?? undefined };
            }),
            missingSkills: t.missingSkills,
          })),
        });
        explanations = res.explanations;
      } catch (e) {
        console.warn('Team explanations unavailable', e);
      }

      const batch = writeBatch(firestore);
      const existing = await getDocs(collection(firestore, 'events', event.id, 'teams'));
      existing.docs.forEach(d => batch.delete(d.ref));
      suggestions.forEach((t, i) => {
        const ref = doc(collection(firestore, 'events', event.id, 'teams'));
        batch.set(ref, {
          memberIds: t.memberIds,
          memberNames: t.memberIds.map(nameOf),
          score: t.score,
          coverage: t.coverage,
          coveredSkills: t.coveredSkills,
          missingSkills: t.missingSkills,
          explanation: explanations[i] || '',
          responses: {},
        });
      });
      batch.update(doc(firestore, 'events', event.id), { status: 'teams-formed' });
      await batch.commit();
      toast({ title: `${suggestions.length} teams suggested`, description: 'Students can now accept or decline.' });
    } catch (e) {
      console.error(e);
      toast({ variant: 'destructive', title: 'Team formation failed' });
    } finally {
      setForming(false);
    }
  };

  const complete = async () => {
    if (!firestore || !user || !summary.trim()) return;
    setCompleting(true);
    try {
      await updateDoc(doc(firestore, 'events', event.id), { status: 'completed', resultsSummary: summary.trim() });
      await addDoc(collection(firestore, 'posts'), {
        userId: user.uid,
        content: `🏆 ${event.title}: wrap-up\n\n${summary.trim()}\n\nThanks to all ${applications.length} participants! Claim your XP on the event page.`,
        imageUrl: null,
        createdAt: serverTimestamp(),
        likeCount: 0,
        commentCount: 0,
      });
      toast({ title: 'Event completed', description: 'Results were posted to the feed.' });
    } finally {
      setCompleting(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Organizer tools</CardTitle>
        <CardDescription>
          {applications.length} applications · {matchPool.length} want a team · {ownTeams.length} own teams
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={form} disabled={forming || matchPool.length === 0 || event.status === 'completed'} className="gap-1">
            {forming ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
            {teams.length ? 'Re-form teams' : 'Form teams by skill match'}
          </Button>
          <p className="text-xs text-muted-foreground">
            Scores skill coverage, complementary skills, a senior/junior mix and shared availability.
          </p>
        </div>

        {teams.length > 0 && (
          <div className="grid gap-3 md:grid-cols-2">
            {teams.map((t, i) => {
              const accepted = Object.values(t.responses || {}).filter(r => r === 'accepted').length;
              return (
                <div key={t.id} className="space-y-2 rounded-lg border p-3 text-sm">
                  <div className="flex items-center justify-between">
                    <p className="font-semibold">Team {i + 1}</p>
                    <span className="text-xs text-muted-foreground">
                      {Math.round(t.coverage * 100)}% coverage · {accepted}/{t.memberIds.length} accepted
                    </span>
                  </div>
                  <p>{t.memberNames.join(', ')}</p>
                  {t.explanation && <p className="text-xs text-muted-foreground">{t.explanation}</p>}
                </div>
              );
            })}
          </div>
        )}

        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/60">
              <tr>
                <th className="p-2 text-left">Name</th>
                <th className="p-2 text-left">Mode</th>
                <th className="p-2 text-left">Skills</th>
                <th className="p-2 text-left">Availability</th>
              </tr>
            </thead>
            <tbody>
              {applications.map(a => (
                <tr key={a.id} className="border-t">
                  <td className="p-2">
                    {a.name}
                    {a.year ? ` (Y${a.year})` : ''}
                  </td>
                  <td className="p-2">{a.mode === 'team' ? `Team: ${a.teamName}` : a.mode === 'match' ? 'Wants a team' : 'Solo'}</td>
                  <td className="p-2 text-xs">{(a.skills || []).join(', ') || '—'}</td>
                  <td className="p-2 text-xs">{(a.availability || []).join(', ') || '—'}</td>
                </tr>
              ))}
              {applications.length === 0 && (
                <tr>
                  <td colSpan={4} className="p-4 text-center text-muted-foreground">
                    No applications yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {event.status !== 'completed' && (
          <div className="space-y-2 border-t pt-4">
            <Label htmlFor="results">Wrap up the event</Label>
            <Textarea
              id="results"
              value={summary}
              onChange={e => setSummary(e.target.value)}
              placeholder="Winners, project links, highlights..."
            />
            <Button variant="secondary" onClick={complete} disabled={completing || !summary.trim()}>
              {completing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Mark completed & post results to feed
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}


/** Other applicants who complement your skills for this event, with a way to message them. */
function SuggestedTeammates({ event, applications }: { event: CampusEvent; applications: EventApplication[] }) {
  const { user, firestore, profile } = useProfile();
  const others = applications.filter(a => a.uid !== user?.uid);
  const ids = others.map(a => a.uid).slice(0, 30);
  const usersQuery = useMemoFirebase(
    () => (firestore && ids.length ? query(collection(firestore, 'users'), where(documentId(), 'in', ids)) : null),
    [firestore, ids.join(',')]
  );
  const { data: people } = useCollection<MatchPerson>(usersQuery);

  const matches = useMemo(() => {
    if (!profile || !user) return [];
    const byId = new Map((people || []).map(p => [p.id, p]));
    const candidates: MatchPerson[] = others.map(a => ({
      ...(byId.get(a.uid) || {}),
      id: a.uid,
      name: a.name,
      year: a.year ?? byId.get(a.uid)?.year,
      skills: a.skills?.length ? a.skills : byId.get(a.uid)?.skills ?? [],
    }));
    return skillMatches({ ...profile, id: user.uid }, candidates, event.requiredSkills).slice(0, 6);
  }, [people, others, profile, user, event.requiredSkills]);

  const modeOf = (uid: string) => applications.find(a => a.uid === uid)?.mode;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <Users className="h-5 w-5 text-primary" /> Suggested teammates
        </CardTitle>
        <CardDescription>
          Applicants whose skills fill the gaps in yours for this event. Message them now; the organizer will confirm final teams.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {matches.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {others.length === 0 ? 'You are the first to apply. Check back as more people join.' : 'No complementary applicants yet. Add more skills to your profile for better matches.'}
          </p>
        ) : (
          matches.map(m => (
            <div key={m.person.id} className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
              <div className="min-w-0 flex-1 space-y-1">
                <p className="font-medium">
                  {m.person.name}
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    {[m.person.year ? `Year ${m.person.year}` : null, m.person.branch].filter(Boolean).join(' · ')}
                    {modeOf(m.person.id) === 'team' ? ' · already has a team' : ''}
                  </span>
                </p>
                <div className="flex flex-wrap gap-1">
                  {(m.person.skills || []).map(s => (
                    <span
                      key={s}
                      className={cn(
                        'rounded-full border px-2 py-0.5 text-xs',
                        m.fillsGaps.includes(s) ? 'border-green-500 bg-green-500/15 text-green-400' : 'text-muted-foreground'
                      )}
                    >
                      {s}
                    </span>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  {m.fillsGaps.length > 0 ? `Covers ${m.fillsGaps.join(', ')} you don't have` : `Brings ${m.brings.slice(0, 3).join(', ')}`}
                  {m.shared.length > 0 && ` · both into ${m.shared.join(', ')}`}
                </p>
              </div>
              <div className="flex gap-2">
                <MessageButton userId={m.person.id} context={event.title} />
                <Button asChild size="sm" variant="ghost">
                  <Link href={`/profile?id=${m.person.id}`}>Profile</Link>
                </Button>
              </div>
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}
