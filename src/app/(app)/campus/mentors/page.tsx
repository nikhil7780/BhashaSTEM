'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  increment,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { Briefcase, CalendarClock, GraduationCap, HeartHandshake, Loader2, Plus, Search, Trash2, Video } from 'lucide-react';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { useCollection, useDoc, useMemoFirebase } from '@/firebase';
import { useProfile } from '@/hooks/use-profile';
import { useToast } from '@/hooks/use-toast';
import { ChipSelect } from '@/components/engagement/chip-select';
import { SKILL_OPTIONS, canMentor, roleLabel } from '@/lib/engagement/profile';
import { MENTOR_OFFERINGS, type MentorProfile, type MentorSlot } from '@/lib/engagement/campus';
import { recordActivity } from '@/lib/engagement/gamification';

function formatSlot(iso: string) {
  const d = new Date(iso);
  return d.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

export default function MentorsPage() {
  const { user, firestore, profile } = useProfile();
  const [search, setSearch] = useState('');
  const [offering, setOffering] = useState<string | null>(null);
  const [selected, setSelected] = useState<MentorProfile | null>(null);

  const mentorsQuery = useMemoFirebase(
    () => (firestore ? query(collection(firestore, 'mentors'), orderBy('studentsHelped', 'desc')) : null),
    [firestore]
  );
  const { data: mentors, isLoading } = useCollection<Omit<MentorProfile, 'id'>>(mentorsQuery);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ((mentors || []) as MentorProfile[])
      .filter(m => m.active && m.uid !== user?.uid)
      .filter(m => !offering || m.openTo.includes(offering))
      .filter(
        m =>
          !q ||
          [m.name, m.company, m.domain, m.bio, ...m.skills].filter(Boolean).some(s => s!.toLowerCase().includes(q))
      )
      .sort((a, b) => {
        // People who share your skills first, then most helpful.
        const mine = profile?.skills || [];
        const sa = a.skills.filter(s => mine.includes(s)).length;
        const sb = b.skills.filter(s => mine.includes(s)).length;
        return sb - sa || b.studentsHelped - a.studentsHelped;
      });
  }, [mentors, search, offering, user?.uid, profile?.skills]);

  return (
    <div className="space-y-6">
      {canMentor(profile) && <MyMentorProfile />}

      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search by company, domain or skill" className="pl-9" />
        </div>
        <div className="flex flex-wrap gap-2">
          {MENTOR_OFFERINGS.map(o => (
            <button
              key={o}
              onClick={() => setOffering(offering === o ? null : o)}
              className={cn('rounded-full border px-3 py-1 text-xs', offering === o ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}
            >
              {o}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <Loader2 className="h-6 w-6 animate-spin" />
      ) : filtered.length === 0 ? (
        <Card className="p-10 text-center text-muted-foreground">
          <GraduationCap className="mx-auto mb-3 h-10 w-10" />
          No mentors match yet. Seniors (year 3+) and alumni can offer mentoring from this page.
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map(m => (
            <Card key={m.id} className="flex flex-col">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <Badge variant="outline">{m.roleLabel}</Badge>
                  {m.studentsHelped > 0 && (
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      <HeartHandshake className="h-3 w-3" /> helped {m.studentsHelped}
                    </span>
                  )}
                </div>
                <CardTitle className="text-lg">
                  <Link href={`/profile?id=${m.uid}`} className="hover:underline">
                    {m.name}
                  </Link>
                </CardTitle>
                {(m.company || m.domain) && (
                  <CardDescription className="flex items-center gap-1">
                    <Briefcase className="h-3 w-3" /> {[m.domain, m.company].filter(Boolean).join(' @ ')}
                  </CardDescription>
                )}
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {m.bio && <p className="line-clamp-3 text-muted-foreground">{m.bio}</p>}
                <div className="flex flex-wrap gap-1">
                  {m.openTo.map(o => (
                    <Badge key={o} variant="secondary" className="text-xs font-normal">
                      {o}
                    </Badge>
                  ))}
                </div>
              </CardContent>
              <CardFooter className="mt-auto">
                <Button size="sm" className="w-full gap-1" onClick={() => setSelected(m)}>
                  <CalendarClock className="h-4 w-4" /> Book office hours
                </Button>
              </CardFooter>
            </Card>
          ))}
        </div>
      )}

      {selected && <BookingDialog mentor={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}

function BookingDialog({ mentor, onClose }: { mentor: MentorProfile; onClose: () => void }) {
  const { user, firestore, profile } = useProfile();
  const { toast } = useToast();
  const slotsQuery = useMemoFirebase(
    () => (firestore ? query(collection(firestore, 'mentors', mentor.uid, 'slots'), orderBy('startsAt', 'asc')) : null),
    [firestore, mentor.uid]
  );
  const { data: slots, isLoading } = useCollection<Omit<MentorSlot, 'id'>>(slotsQuery);
  const upcoming = ((slots || []) as MentorSlot[]).filter(s => new Date(s.startsAt).getTime() > Date.now());

  const book = async (slot: MentorSlot) => {
    if (!firestore || !user) return;
    const slotRef = doc(firestore, 'mentors', mentor.uid, 'slots', slot.id);
    try {
      await runTransaction(firestore, async tx => {
        const snap = await tx.get(slotRef);
        if (snap.data()?.bookedBy) throw new Error('taken');
        tx.update(slotRef, { bookedBy: user.uid, bookedByName: profile?.name || 'Student', bookedAt: serverTimestamp() });
        tx.update(doc(firestore, 'mentors', mentor.uid), { studentsHelped: increment(1) });
      });
      recordActivity(firestore, user.uid, 'mentor-booking', 5);
      toast({ title: 'Booked!', description: `${formatSlot(slot.startsAt)} with ${mentor.name}. The meeting link is now visible.` });
    } catch (e) {
      toast({ variant: 'destructive', title: 'That slot was just taken', description: 'Pick another one.' });
    }
  };

  return (
    <Dialog open onOpenChange={o => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Office hours with {mentor.name}</DialogTitle>
          <DialogDescription>Pick a free slot. Come with one specific question.</DialogDescription>
        </DialogHeader>
        {isLoading ? (
          <Loader2 className="h-5 w-5 animate-spin" />
        ) : upcoming.length === 0 ? (
          <p className="text-sm text-muted-foreground">No open slots right now. Try Ask a Senior meanwhile.</p>
        ) : (
          <div className="space-y-2">
            {upcoming.map(s => {
              const mine = s.bookedBy === user?.uid;
              return (
                <div key={s.id} className="flex items-center justify-between gap-2 rounded-lg border p-3 text-sm">
                  <div>
                    <p className="font-medium">{formatSlot(s.startsAt)}</p>
                    <p className="text-xs text-muted-foreground">
                      {s.durationMin} min{s.topic ? ` · ${s.topic}` : ''}
                    </p>
                  </div>
                  {mine ? (
                    <a href={s.link} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-primary hover:underline">
                      <Video className="h-4 w-4" /> Join link
                    </a>
                  ) : s.bookedBy ? (
                    <Badge variant="secondary">Booked</Badge>
                  ) : (
                    <Button size="sm" onClick={() => book(s)}>
                      Book
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function MyMentorProfile() {
  const { user, firestore, profile } = useProfile();
  const { toast } = useToast();
  const mentorRef = useMemoFirebase(() => (firestore && user ? doc(firestore, 'mentors', user.uid) : null), [firestore, user]);
  const { data: mentor } = useDoc<Omit<MentorProfile, 'id'>>(mentorRef);
  const slotsQuery = useMemoFirebase(
    () => (firestore && user ? query(collection(firestore, 'mentors', user.uid, 'slots'), orderBy('startsAt', 'asc')) : null),
    [firestore, user]
  );
  const { data: slots } = useCollection<Omit<MentorSlot, 'id'>>(slotsQuery);

  const [editing, setEditing] = useState(false);
  const [company, setCompany] = useState('');
  const [domain, setDomain] = useState('');
  const [bio, setBio] = useState('');
  const [openTo, setOpenTo] = useState<string[]>([]);
  const [skills, setSkills] = useState<string[]>([]);
  const [active, setActive] = useState(true);
  const [slotAt, setSlotAt] = useState('');
  const [slotLink, setSlotLink] = useState('');
  const [slotTopic, setSlotTopic] = useState('');

  useEffect(() => {
    if (mentor) {
      setCompany(mentor.company || '');
      setDomain(mentor.domain || '');
      setBio(mentor.bio || '');
      setOpenTo(mentor.openTo || []);
      setSkills(mentor.skills || []);
      setActive(mentor.active);
    } else if (profile) {
      setSkills(profile.skills || []);
    }
  }, [mentor, profile]);

  const save = async () => {
    if (!firestore || !user || !profile) return;
    await setDoc(
      doc(firestore, 'mentors', user.uid),
      {
        uid: user.uid,
        name: profile.name,
        roleLabel: roleLabel(profile),
        company: company.trim(),
        domain: domain.trim(),
        bio: bio.trim(),
        openTo,
        skills,
        active,
        studentsHelped: mentor?.studentsHelped ?? 0,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    setEditing(false);
    toast({ title: mentor ? 'Mentor profile updated' : 'You are now a mentor!', description: 'Add a few office-hour slots below.' });
  };

  const addSlot = async () => {
    if (!firestore || !user || !slotAt || !slotLink.trim()) return;
    await addDoc(collection(firestore, 'mentors', user.uid, 'slots'), {
      startsAt: new Date(slotAt).toISOString(),
      durationMin: 20,
      link: slotLink.trim(),
      topic: slotTopic.trim(),
      bookedBy: null,
      bookedByName: null,
      createdAt: serverTimestamp(),
    });
    setSlotAt('');
    setSlotTopic('');
  };

  if (!mentor && !editing) {
    return (
      <Card className="border-primary/40 bg-primary/5">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <p className="font-medium">You can mentor juniors as {roleLabel(profile) === 'Senior' ? 'a Senior' : `an ${roleLabel(profile)}`}</p>
            <p className="text-sm text-muted-foreground">20-minute office hours, resume reviews, project guidance. Earn a mentor badge and newsletter shout-outs.</p>
          </div>
          <Button onClick={() => setEditing(true)} className="gap-1">
            <HeartHandshake className="h-4 w-4" /> Become a mentor
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="border-primary/40">
      <CardHeader>
        <CardTitle className="flex items-center justify-between text-lg">
          <span>My mentor profile</span>
          {mentor && !editing && (
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
              Edit
            </Button>
          )}
        </CardTitle>
        {mentor && <CardDescription>{mentor.studentsHelped} students helped so far.</CardDescription>}
      </CardHeader>
      <CardContent className="space-y-4">
        {editing ? (
          <div className="grid gap-3 md:grid-cols-2">
            <Input value={domain} onChange={e => setDomain(e.target.value)} placeholder="Domain, e.g. Backend engineer" />
            <Input value={company} onChange={e => setCompany(e.target.value)} placeholder="Company / college (optional)" />
            <Textarea value={bio} onChange={e => setBio(e.target.value)} placeholder="Short intro: what can you help with?" className="md:col-span-2" />
            <div className="space-y-2 md:col-span-2">
              <Label>Open to</Label>
              <ChipSelect options={MENTOR_OFFERINGS} value={openTo} onChange={setOpenTo} allowCustom={false} />
            </div>
            <div className="space-y-2 md:col-span-2">
              <Label>Skills</Label>
              <ChipSelect options={SKILL_OPTIONS} value={skills} onChange={setSkills} max={10} />
            </div>
            <div className="flex items-center gap-2">
              <Switch id="mentor-active" checked={active} onCheckedChange={setActive} />
              <Label htmlFor="mentor-active" className="font-normal">Visible to students</Label>
            </div>
            <div className="flex justify-end gap-2 md:col-span-2">
              <Button variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
              <Button onClick={save} disabled={openTo.length === 0}>
                Save
              </Button>
            </div>
          </div>
        ) : null}

        {mentor && (
          <div className="space-y-3 border-t pt-4">
            <p className="text-sm font-medium">Office-hour slots</p>
            <div className="grid gap-2 md:grid-cols-[1fr_1fr_1fr_auto]">
              <Input type="datetime-local" value={slotAt} onChange={e => setSlotAt(e.target.value)} />
              <Input value={slotLink} onChange={e => setSlotLink(e.target.value)} placeholder="Meet / Zoom link" />
              <Input value={slotTopic} onChange={e => setSlotTopic(e.target.value)} placeholder="Topic (optional)" />
              <Button onClick={addSlot} disabled={!slotAt || !slotLink.trim()} className="gap-1">
                <Plus className="h-4 w-4" /> Add
              </Button>
            </div>
            <div className="space-y-1">
              {((slots || []) as MentorSlot[])
                .filter(s => new Date(s.startsAt).getTime() > Date.now() - 3_600_000)
                .map(s => (
                  <div key={s.id} className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
                    <span>
                      {formatSlot(s.startsAt)}
                      {s.topic ? ` · ${s.topic}` : ''}
                    </span>
                    <span className="flex items-center gap-2">
                      {s.bookedBy ? <Badge>Booked by {s.bookedByName}</Badge> : <Badge variant="outline">Open</Badge>}
                      {!s.bookedBy && (
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7"
                          onClick={() => firestore && user && deleteDoc(doc(firestore, 'mentors', user.uid, 'slots', s.id))}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                    </span>
                  </div>
                ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
