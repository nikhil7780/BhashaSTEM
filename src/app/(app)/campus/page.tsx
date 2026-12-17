'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { addDoc, collection, orderBy, query, serverTimestamp } from 'firebase/firestore';
import { CalendarDays, Loader2, MapPin, Plus, Sparkles, Users } from 'lucide-react';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { useCollection, useMemoFirebase } from '@/firebase';
import { useProfile } from '@/hooks/use-profile';
import { useToast } from '@/hooks/use-toast';
import { ChipSelect } from '@/components/engagement/chip-select';
import { INTEREST_OPTIONS, SKILL_OPTIONS, isStaff } from '@/lib/engagement/profile';
import { EVENT_TYPES, formatDate, type CampusEvent, type EventType } from '@/lib/engagement/campus';
import { eventFit } from '@/lib/engagement/team-matching';
import { dayKey } from '@/lib/engagement/gamification';

export default function EventsPage() {
  const { firestore, profile } = useProfile();
  const [filter, setFilter] = useState<'upcoming' | 'past'>('upcoming');
  const [createOpen, setCreateOpen] = useState(false);
  const today = dayKey();

  const eventsQuery = useMemoFirebase(
    () => (firestore ? query(collection(firestore, 'events'), orderBy('startDate', 'asc')) : null),
    [firestore]
  );
  const { data: events, isLoading } = useCollection<Omit<CampusEvent, 'id'>>(eventsQuery);

  const ranked = useMemo(() => {
    const list = (events || []) as CampusEvent[];
    const upcoming = list.filter(e => e.status !== 'completed' && (e.endDate || e.startDate) >= today);
    const past = list.filter(e => !upcoming.includes(e));
    if (filter === 'past') return past.reverse().map(e => ({ event: e, fit: eventFit(profile || {}, e) }));
    return upcoming
      .map(e => ({ event: e, fit: eventFit(profile || {}, e) }))
      .sort((a, b) => b.fit - a.fit || a.event.startDate.localeCompare(b.event.startDate));
  }, [events, filter, profile, today]);

  const hasSkills = (profile?.skills?.length ?? 0) > 0;
  const staff = isStaff(profile?.userType);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          {(['upcoming', 'past'] as const).map(f => (
            <Button key={f} size="sm" variant={filter === f ? 'default' : 'outline'} onClick={() => setFilter(f)} className="capitalize">
              {f}
            </Button>
          ))}
        </div>
        {staff && (
          <Button onClick={() => setCreateOpen(true)} className="gap-1">
            <Plus className="h-4 w-4" /> Post an event
          </Button>
        )}
      </div>

      {!staff && !hasSkills && (
        <Card className="border-dashed">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
            <span>Add your skills to see which events fit you and get matched with teammates.</span>
            <Button asChild size="sm" variant="outline">
              <Link href="/onboarding">Add skills</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {isLoading ? (
        <Loader2 className="h-6 w-6 animate-spin" />
      ) : ranked.length === 0 ? (
        <Card className="p-10 text-center text-muted-foreground">
          <CalendarDays className="mx-auto mb-3 h-10 w-10" />
          {filter === 'upcoming' ? 'No upcoming events yet.' : 'No past events.'}
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {ranked.map(({ event, fit }) => (
            <Card key={event.id} className="flex flex-col">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between gap-2">
                  <Badge variant="outline">{event.type}</Badge>
                  {!staff && filter === 'upcoming' && hasSkills && fit >= 0.5 && (
                    <Badge className="gap-1 bg-gradient-to-r from-primary to-accent text-primary-foreground">
                      <Sparkles className="h-3 w-3" /> {Math.round(fit * 100)}% match
                    </Badge>
                  )}
                </div>
                <CardTitle className="line-clamp-2 text-lg">{event.title}</CardTitle>
                <CardDescription className="line-clamp-2">{event.description}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                <p className="flex items-center gap-2 text-muted-foreground">
                  <CalendarDays className="h-4 w-4" />
                  {formatDate(event.startDate)}
                  {event.endDate && event.endDate !== event.startDate && ` – ${formatDate(event.endDate)}`}
                </p>
                {event.venue && (
                  <p className="flex items-center gap-2 text-muted-foreground">
                    <MapPin className="h-4 w-4" /> {event.venue}
                  </p>
                )}
                <p className="flex items-center gap-2 text-muted-foreground">
                  <Users className="h-4 w-4" /> Teams of {event.teamSize.min}-{event.teamSize.max} · {event.applicantCount ?? 0} applied
                </p>
                <div className="flex flex-wrap gap-1 pt-1">
                  {event.requiredSkills.slice(0, 5).map(s => (
                    <span
                      key={s}
                      className={cn(
                        'rounded-full border px-2 py-0.5 text-xs',
                        profile?.skills?.includes(s) && 'border-primary bg-primary/10 text-primary'
                      )}
                    >
                      {s}
                    </span>
                  ))}
                </div>
              </CardContent>
              <CardFooter className="mt-auto flex items-center justify-between">
                <span className="text-xs text-muted-foreground">
                  {event.status === 'completed' ? 'Completed' : `Apply by ${formatDate(event.deadline)}`}
                </span>
                <Button asChild size="sm">
                  <Link href={`/campus/events/${event.id}`}>{event.status === 'completed' ? 'Results' : 'View'}</Link>
                </Button>
              </CardFooter>
            </Card>
          ))}
        </div>
      )}

      <CreateEventDialog open={createOpen} onOpenChange={setCreateOpen} />
    </div>
  );
}

function CreateEventDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { user, firestore, profile } = useProfile();
  const { toast } = useToast();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState<EventType>('Hackathon');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [deadline, setDeadline] = useState('');
  const [venue, setVenue] = useState('');
  const [link, setLink] = useState('');
  const [minSize, setMinSize] = useState(2);
  const [maxSize, setMaxSize] = useState(4);
  const [skills, setSkills] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const valid = title.trim().length >= 3 && startDate && deadline && deadline <= startDate && minSize >= 1 && maxSize >= minSize;

  const create = async () => {
    if (!firestore || !user || !valid) return;
    setBusy(true);
    try {
      await addDoc(collection(firestore, 'events'), {
        title: title.trim(),
        description: description.trim(),
        type,
        startDate,
        endDate: endDate || startDate,
        deadline,
        venue: venue.trim(),
        link: link.trim(),
        teamSize: { min: minSize, max: maxSize },
        requiredSkills: skills,
        tags,
        organizerId: user.uid,
        organizerName: profile?.name || 'Organizer',
        status: 'open',
        applicantCount: 0,
        createdAt: serverTimestamp(),
      });
      toast({ title: 'Event posted', description: 'Students with matching skills will see it first.' });
      onOpenChange(false);
      setTitle('');
      setDescription('');
      setSkills([]);
      setTags([]);
    } catch (e) {
      console.error(e);
      toast({ variant: 'destructive', title: 'Could not post event' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Post an event</DialogTitle>
          <DialogDescription>Hackathons, workshops, fests or talks. Required skills power team matching.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1 md:col-span-2">
            <Label htmlFor="ev-title">Title</Label>
            <Input id="ev-title" value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. HackIS 2027" />
          </div>
          <div className="space-y-1 md:col-span-2">
            <Label htmlFor="ev-desc">Description</Label>
            <Textarea id="ev-desc" value={description} onChange={e => setDescription(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>Type</Label>
            <Select value={type} onValueChange={v => setType(v as EventType)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EVENT_TYPES.map(t => (
                  <SelectItem key={t} value={t}>
                    {t}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="ev-venue">Venue</Label>
            <Input id="ev-venue" value={venue} onChange={e => setVenue(e.target.value)} placeholder="Seminar Hall / Online" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ev-start">Starts</Label>
            <Input id="ev-start" type="date" value={startDate} onChange={e => setStartDate(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ev-end">Ends</Label>
            <Input id="ev-end" type="date" value={endDate} min={startDate} onChange={e => setEndDate(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ev-deadline">Apply by</Label>
            <Input id="ev-deadline" type="date" value={deadline} max={startDate || undefined} onChange={e => setDeadline(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ev-link">Link (optional)</Label>
            <Input id="ev-link" value={link} onChange={e => setLink(e.target.value)} placeholder="https://" />
          </div>
          <div className="space-y-1">
            <Label>Team size</Label>
            <div className="flex items-center gap-2">
              <Input type="number" min={1} max={10} value={minSize} onChange={e => setMinSize(Number(e.target.value))} />
              <span>to</span>
              <Input type="number" min={1} max={10} value={maxSize} onChange={e => setMaxSize(Number(e.target.value))} />
            </div>
          </div>
          <div className="space-y-2 md:col-span-2">
            <Label>Required skills</Label>
            <ChipSelect options={SKILL_OPTIONS} value={skills} onChange={setSkills} max={8} />
          </div>
          <div className="space-y-2 md:col-span-2">
            <Label>Interest tags (optional)</Label>
            <ChipSelect options={INTEREST_OPTIONS} value={tags} onChange={setTags} max={5} />
          </div>
        </div>
        {deadline && startDate && deadline > startDate && (
          <p className="text-sm text-destructive">The application deadline must be on or before the start date.</p>
        )}
        <DialogFooter>
          <Button onClick={create} disabled={!valid || busy}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Post event
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
