'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  addDoc,
  collection,
  doc,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Flame,
  Layers,
  Loader2,
  PartyPopper,
  Plus,
  RotateCcw,
  Zap,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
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
import { useCollection, useDoc, useMemoFirebase } from '@/firebase';
import { useProfile } from '@/hooks/use-profile';
import { useToast } from '@/hooks/use-toast';
import { subjects } from '@/lib/data';
import { isStaff } from '@/lib/engagement/profile';
import {
  BYTE_XP_ATTEMPT,
  BYTE_XP_CORRECT,
  DAILY_BYTE_LIMIT,
  type Byte,
} from '@/lib/engagement/bytes';
import {
  dayKey,
  displayStreak,
  nextReview,
  recordActivity,
  type DailyStats,
  type ReviewState,
} from '@/lib/engagement/gamification';
import type { ByteCardsOutput } from '@/ai/flows/generate-byte-content';
import { callAi } from '@/lib/api/ai-client';
import { ExplainMyWayButton } from '@/components/engagement/explain-my-way';

type QueueItem = { byte: Byte; isReview: boolean };

export default function BytesPage() {
  const { user, firestore, profile } = useProfile();
  const { toast } = useToast();
  const today = dayKey();
  const [subjectFilter, setSubjectFilter] = useState<string>('All');
  const [index, setIndex] = useState(0);
  const [keepGoing, setKeepGoing] = useState(false);
  const [session, setSession] = useState({ answered: 0, correct: 0, xp: 0 });
  const [createOpen, setCreateOpen] = useState(false);
  const frozenQueue = useRef<QueueItem[] | null>(null);

  const bytesQuery = useMemoFirebase(
    () => (firestore ? query(collection(firestore, 'bytes'), orderBy('createdAt', 'desc'), limit(300)) : null),
    [firestore]
  );
  const reviewsRef = useMemoFirebase(
    () => (firestore && user ? collection(firestore, 'users', user.uid, 'reviews') : null),
    [firestore, user]
  );
  const dailyRef = useMemoFirebase(
    () => (firestore && user ? doc(firestore, 'users', user.uid, 'daily', today) : null),
    [firestore, user, today]
  );
  const { data: bytes, isLoading: bytesLoading } = useCollection<Omit<Byte, 'id'>>(bytesQuery);
  const { data: reviews, isLoading: reviewsLoading } = useCollection<ReviewState>(reviewsRef);
  const { data: daily } = useDoc<DailyStats>(dailyRef);

  const doneToday = (daily?.counts?.byte ?? 0) + (daily?.counts?.review ?? 0);

  // Build the queue once per subject filter: due reviews first, then unseen
  // Bytes in the student's language first, then everything else unseen.
  const queue = useMemo<QueueItem[] | null>(() => {
    if (!bytes || !reviews) return null;
    const byId = new Map(bytes.map(b => [b.id, b as Byte]));
    const reviewed = new Map(reviews.map(r => [r.id, r]));
    const matches = (b: Byte) => subjectFilter === 'All' || b.subject === subjectFilter;
    const due = reviews
      .filter(r => !r.retired && r.dueAt <= today)
      .map(r => byId.get(r.id))
      .filter((b): b is Byte => !!b && matches(b))
      .map(byte => ({ byte, isReview: true }));
    const lang = profile?.learningLanguage || 'English';
    const unseen = bytes
      .map(b => b as Byte)
      .filter(b => !reviewed.has(b.id) && matches(b))
      .sort((a, b) => Number(b.language === lang) - Number(a.language === lang))
      .map(byte => ({ byte, isReview: false }));
    return [...due, ...unseen];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bytes, reviews === null, subjectFilter, today, profile?.learningLanguage]);

  // Freeze the queue for the session so answering doesn't reshuffle it.
  useEffect(() => {
    frozenQueue.current = null;
    setIndex(0);
  }, [subjectFilter]);
  if (queue && !frozenQueue.current) frozenQueue.current = queue;
  const items = frozenQueue.current || [];
  const current = items[index];

  const staff = isStaff(profile?.userType);
  const reachedLimit = !staff && doneToday >= DAILY_BYTE_LIMIT && !keepGoing;
  const streak = staff ? 0 : displayStreak(profile);

  const handleAnswered = useCallback(
    async (item: QueueItem, correct: boolean) => {
      if (!firestore || !user) return;
      if (staff) return;
      const prev = reviews?.find(r => r.id === item.byte.id);
      const next = nextReview(prev, correct, dayKey(), {
        byteId: item.byte.id,
        subject: item.byte.subject,
        topic: item.byte.topic,
      });
      setDoc(doc(firestore, 'users', user.uid, 'reviews', item.byte.id), next).catch(e =>
        console.warn('Review save failed', e)
      );
      const xp = correct ? BYTE_XP_CORRECT : BYTE_XP_ATTEMPT;
      setSession(s => ({ answered: s.answered + 1, correct: s.correct + (correct ? 1 : 0), xp: s.xp + xp }));
      const res = await recordActivity(firestore, user.uid, item.isReview ? 'review' : 'byte', xp);
      if (res?.streakExtended && res.streak > 1 && session.answered === 0) {
        toast({ title: `🔥 ${res.streak}-day streak!`, description: res.freezesUsed ? `A streak freeze covered ${res.freezesUsed} missed day(s).` : 'Keep it going tomorrow.' });
      }
    },
    [firestore, user, staff, reviews, toast, session.answered]
  );

  const goNext = () => setIndex(i => Math.min(i + 1, items.length));

  const loading = bytesLoading || reviewsLoading || !queue;

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4 p-4 md:p-6">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="flex items-center gap-2 font-headline text-3xl font-bold">
            <Zap className="h-7 w-7 text-primary" /> Bytes
          </h1>
          <p className="text-sm text-muted-foreground">One-minute lessons, one question each.</p>
        </div>
        <div className="flex items-center gap-2">
          {!staff && (
            <Badge variant="secondary" className="gap-1 text-sm">
              <Flame className={cn('h-4 w-4', streak > 0 ? 'text-orange-500' : 'text-muted-foreground')} />
              {streak}
            </Badge>
          )}
          {staff && (
            <Button size="sm" onClick={() => setCreateOpen(true)} className="gap-1">
              <Plus className="h-4 w-4" /> Create
            </Button>
          )}
        </div>
      </div>

      {!staff && (
        <div className="space-y-1">
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>Today</span>
            <span>
              {Math.min(doneToday, DAILY_BYTE_LIMIT)}/{DAILY_BYTE_LIMIT}
            </span>
          </div>
          <Progress value={(Math.min(doneToday, DAILY_BYTE_LIMIT) / DAILY_BYTE_LIMIT) * 100} className="h-2" />
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {['All', ...subjects].map(s => (
          <button
            key={s}
            onClick={() => setSubjectFilter(s)}
            className={cn(
              'rounded-full border px-3 py-1 text-sm',
              subjectFilter === s ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted'
            )}
          >
            {s}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex h-[60vh] items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      ) : reachedLimit ? (
        <DoneForToday session={session} streak={streak} onKeepGoing={() => setKeepGoing(true)} />
      ) : !current ? (
        <Card className="flex h-[50vh] flex-col items-center justify-center gap-3 p-6 text-center">
          <PartyPopper className="h-10 w-10 text-primary" />
          <p className="text-lg font-medium">You're all caught up!</p>
          <p className="text-sm text-muted-foreground">
            {items.length === 0
              ? staff
                ? 'No Bytes yet. Create some here, or use "Make Bytes" on a library video.'
                : 'No new Bytes yet. Your teachers can turn library videos into Bytes.'
              : 'No more Bytes for now. Missed ones come back for review in a day or two.'}
          </p>
          {!staff && (
            <Button variant="outline" asChild>
              <Link href="/quests">See today's quests</Link>
            </Button>
          )}
        </Card>
      ) : (
        <ByteViewer key={current.byte.id} item={current} onAnswered={handleAnswered} onNext={goNext} position={`${index + 1}/${items.length}`} isTeacher={staff} />
      )}

      <CreateBytesDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={() => {
          frozenQueue.current = null;
          setIndex(0);
        }}
      />
    </div>
  );
}

function DoneForToday({
  session,
  streak,
  onKeepGoing,
}: {
  session: { answered: number; correct: number; xp: number };
  streak: number;
  onKeepGoing: () => void;
}) {
  return (
    <Card className="flex flex-col items-center gap-4 p-8 text-center">
      <PartyPopper className="h-12 w-12 text-primary" />
      <div>
        <p className="font-headline text-2xl font-bold">Done for today</p>
        <p className="text-muted-foreground">That's your {DAILY_BYTE_LIMIT} Bytes. Short and steady beats long and rare.</p>
      </div>
      <div className="grid w-full grid-cols-3 gap-3">
        <div className="rounded-lg bg-muted p-3">
          <p className="text-2xl font-bold">{session.answered}</p>
          <p className="text-xs text-muted-foreground">this session</p>
        </div>
        <div className="rounded-lg bg-muted p-3">
          <p className="text-2xl font-bold">{session.answered ? Math.round((session.correct / session.answered) * 100) : 0}%</p>
          <p className="text-xs text-muted-foreground">correct</p>
        </div>
        <div className="rounded-lg bg-muted p-3">
          <p className="flex items-center justify-center gap-1 text-2xl font-bold">
            <Flame className="h-5 w-5 text-orange-500" />
            {streak}
          </p>
          <p className="text-xs text-muted-foreground">day streak</p>
        </div>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button asChild>
          <Link href="/quests">Today's quests</Link>
        </Button>
        <Button variant="ghost" onClick={onKeepGoing}>
          Keep going anyway
        </Button>
      </div>
    </Card>
  );
}

function ByteViewer({
  item,
  onAnswered,
  onNext,
  position,
  isTeacher = false,
}: {
  item: QueueItem;
  onAnswered: (item: QueueItem, correct: boolean) => void;
  onNext: () => void;
  position: string;
  isTeacher?: boolean;
}) {
  const { byte, isReview } = item;
  const [phase, setPhase] = useState<'learn' | 'question'>(isReview ? 'question' : 'learn');
  const [cardIdx, setCardIdx] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const touchY = useRef<number | null>(null);
  const touchX = useRef<number | null>(null);
  const cards = byte.cards || [];

  const pick = (i: number) => {
    if (picked !== null) return;
    setPicked(i);
    onAnswered(item, i === byte.question.correctIndex);
  };

  const advanceCard = (dir: 1 | -1) => {
    if (byte.type !== 'cards' || phase !== 'learn') return;
    const next = cardIdx + dir;
    if (next < 0) return;
    if (next >= cards.length) setPhase('question');
    else setCardIdx(next);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') advanceCard(1);
      if (e.key === 'ArrowLeft') advanceCard(-1);
      if ((e.key === 'ArrowDown' || e.key === 'Enter') && picked !== null) onNext();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div
      className="relative flex min-h-[65vh] flex-col overflow-hidden rounded-2xl border bg-card shadow-xl"
      onTouchStart={e => {
        touchY.current = e.touches[0].clientY;
        touchX.current = e.touches[0].clientX;
      }}
      onTouchEnd={e => {
        const dy = e.changedTouches[0].clientY - (touchY.current ?? 0);
        const dx = e.changedTouches[0].clientX - (touchX.current ?? 0);
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) advanceCard(dx < 0 ? 1 : -1);
        else if (dy < -60 && picked !== null) onNext();
      }}
    >
      <div className="flex items-center justify-between gap-2 border-b px-4 py-2 text-xs">
        <div className="flex items-center gap-2">
          <Badge variant="outline">{byte.subject}</Badge>
          {isReview && (
            <Badge className="gap-1 bg-amber-500 hover:bg-amber-500">
              <RotateCcw className="h-3 w-3" /> Review
            </Badge>
          )}
          <span className="text-muted-foreground">{byte.topic}</span>
        </div>
        <span className="text-muted-foreground">{position}</span>
      </div>

      <div className="flex flex-1 flex-col">
        <div className="px-4 pt-3">
          <h2 className="font-headline text-xl font-semibold">{byte.title}</h2>
        </div>

        {phase === 'learn' && byte.type === 'clip' && byte.videoUrl && (
          <div className="flex flex-1 flex-col gap-3 p-4">
            <video
              ref={videoRef}
              src={`${byte.videoUrl}#t=${byte.start ?? 0},${byte.end ?? ''}`}
              className="aspect-video w-full rounded-lg bg-black"
              controls
              autoPlay
              playsInline
              onLoadedMetadata={e => {
                e.currentTarget.currentTime = byte.start ?? 0;
              }}
              onTimeUpdate={e => {
                if (byte.end && e.currentTarget.currentTime >= byte.end) {
                  e.currentTarget.pause();
                  setPhase('question');
                }
              }}
            />
            {byte.transcript && <p className="line-clamp-3 text-sm text-muted-foreground">{byte.transcript}</p>}
            <Button variant="secondary" className="mt-auto" onClick={() => setPhase('question')}>
              I've watched it: quiz me
            </Button>
          </div>
        )}

        {phase === 'learn' && byte.type === 'cards' && cards[cardIdx] && (
          <div className="flex flex-1 flex-col gap-4 p-4">
            <div className="flex flex-1 flex-col justify-center rounded-xl bg-gradient-to-br from-primary/15 via-background to-accent/15 p-6">
              {cards[cardIdx].emoji && <div className="mb-3 text-4xl">{cards[cardIdx].emoji}</div>}
              <h3 className="mb-2 text-lg font-semibold">{cards[cardIdx].heading}</h3>
              <p className="leading-relaxed">{cards[cardIdx].body}</p>
            </div>
            <div className="flex items-center justify-between">
              <Button size="icon" variant="ghost" onClick={() => advanceCard(-1)} disabled={cardIdx === 0}>
                <ChevronLeft />
              </Button>
              <div className="flex gap-1.5">
                {cards.map((_, i) => (
                  <span key={i} className={cn('h-1.5 w-6 rounded-full', i <= cardIdx ? 'bg-primary' : 'bg-muted')} />
                ))}
              </div>
              <Button size="icon" variant="ghost" onClick={() => advanceCard(1)}>
                <ChevronRight />
              </Button>
            </div>
          </div>
        )}

        {phase === 'question' && (
          <div className="flex flex-1 flex-col gap-3 p-4">
            <p className="text-xs font-bold uppercase tracking-wider text-primary">Quick check</p>
            <p className="text-lg font-medium">{byte.question.question}</p>
            <div className="grid gap-2">
              {byte.question.options.map((o, i) => {
                const isCorrect = i === byte.question.correctIndex;
                return (
                  <button
                    key={i}
                    onClick={() => pick(i)}
                    disabled={picked !== null}
                    className={cn(
                      'rounded-lg border p-3 text-left transition-colors',
                      picked === null && 'hover:bg-muted',
                      picked !== null && isCorrect && 'border-green-500 bg-green-500/15',
                      picked === i && !isCorrect && 'border-red-500 bg-red-500/15'
                    )}
                  >
                    {o}
                  </button>
                );
              })}
            </div>
            {picked !== null && (
              <div className="space-y-3">
                <p className="text-sm">
                  <span className="font-semibold">
                    {isTeacher
                      ? picked === byte.question.correctIndex
                        ? 'Correct! '
                        : 'Not quite. '
                      : picked === byte.question.correctIndex
                        ? `Correct! +${BYTE_XP_CORRECT} XP. `
                        : `Not quite (+${BYTE_XP_ATTEMPT} XP for trying). This one comes back tomorrow. `}
                  </span>
                  <span className="text-muted-foreground">{byte.question.explanation}</span>
                </p>
                <div className="flex flex-wrap gap-2">
                  {!isTeacher && (
                    <ExplainMyWayButton concept={`${byte.title} (${byte.topic}): ${byte.question.question}`} />
                  )}
                  {isReview && byte.type === 'cards' && (
                    <Button size="sm" variant="ghost" onClick={() => { setPhase('learn'); setCardIdx(0); }}>
                      <Layers className="mr-1 h-4 w-4" /> Re-read cards
                    </Button>
                  )}
                </div>
                <Button onClick={onNext} className="w-full gap-2">
                  Next <ChevronDown className="h-4 w-4" />
                </Button>
                <p className="text-center text-xs text-muted-foreground">Swipe up or press ↓</p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function CreateBytesDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onCreated: () => void;
}) {
  const { user, firestore, profile } = useProfile();
  const { toast } = useToast();
  const [subject, setSubject] = useState<string>(subjects[0]);
  const [topic, setTopic] = useState('');
  const [language, setLanguage] = useState(profile?.learningLanguage || 'English');
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (!firestore || !user || topic.trim().length < 2) return;
    setBusy(true);
    try {
      const { bytes } = await callAi<ByteCardsOutput>('byte-cards', { subject, topic: topic.trim(), language, count: 3 });
      for (const b of bytes) {
        await addDoc(collection(firestore, 'bytes'), {
          type: 'cards',
          title: b.title,
          topic: b.topic || topic.trim(),
          subject,
          language,
          cards: b.cards,
          question: b.question,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
        });
      }
      toast({ title: `${bytes.length} Bytes created`, description: `On ${topic.trim()}` });
      setTopic('');
      onCreated();
      onOpenChange(false);
    } catch (e) {
      console.error(e);
      toast({ variant: 'destructive', title: 'Could not create Bytes', description: 'Please try again.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create Bytes on a topic</DialogTitle>
          <DialogDescription>AI drafts 3 card-stack micro-lessons, each with a recall question.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label>Subject</Label>
            <Select value={subject} onValueChange={setSubject}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {subjects.map(s => (
                  <SelectItem key={s} value={s}>
                    {s}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="byte-topic">Topic</Label>
            <Input id="byte-topic" value={topic} onChange={e => setTopic(e.target.value)} placeholder="e.g. Newton's third law" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="byte-lang">Language</Label>
            <Input id="byte-lang" value={language} onChange={e => setLanguage(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button onClick={create} disabled={busy || topic.trim().length < 2}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Generate
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
