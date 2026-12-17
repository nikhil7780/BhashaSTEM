'use client';

import { Suspense, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  addDoc,
  arrayUnion,
  collection,
  doc,
  increment,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { ArrowBigUp, ChevronDown, ChevronUp, Loader2, MessageSquarePlus, MessagesSquare, Search } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { useCollection, useMemoFirebase } from '@/firebase';
import { useProfile } from '@/hooks/use-profile';
import { useToast } from '@/hooks/use-toast';
import { roleLabel } from '@/lib/engagement/profile';
import { QA_TOPICS, type QaAnswer, type QaQuestion } from '@/lib/engagement/campus';
import { recordActivity } from '@/lib/engagement/gamification';

function QaBoard() {
  const params = useSearchParams();
  const { user, firestore, profile } = useProfile();
  const { toast } = useToast();
  const [topicFilter, setTopicFilter] = useState<string>('All');
  const [search, setSearch] = useState('');
  const [askOpen, setAskOpen] = useState(!!params.get('q'));
  const [question, setQuestion] = useState(params.get('q') || '');
  const [details, setDetails] = useState('');
  const [topic, setTopic] = useState<string>(QA_TOPICS[0]);
  const [posting, setPosting] = useState(false);

  const qaQuery = useMemoFirebase(
    () => (firestore ? query(collection(firestore, 'qa'), orderBy('createdAt', 'desc')) : null),
    [firestore]
  );
  const { data: questions, isLoading } = useCollection<Omit<QaQuestion, 'id'>>(qaQuery);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ((questions || []) as QaQuestion[])
      .filter(x => topicFilter === 'All' || x.topic === topicFilter)
      .filter(x => !q || x.question.toLowerCase().includes(q) || x.details?.toLowerCase().includes(q));
  }, [questions, topicFilter, search]);

  const ask = async () => {
    if (!firestore || !user || question.trim().length < 10) return;
    setPosting(true);
    try {
      await addDoc(collection(firestore, 'qa'), {
        question: question.trim(),
        details: details.trim(),
        topic,
        askedBy: user.uid,
        askedByName: profile?.name || 'Student',
        answerCount: 0,
        createdAt: serverTimestamp(),
      });
      recordActivity(firestore, user.uid, 'qa-ask', 5);
      setQuestion('');
      setDetails('');
      setAskOpen(false);
      toast({ title: 'Question posted', description: 'Seniors and alumni will see it.' });
    } finally {
      setPosting(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center justify-between text-lg">
            <span className="flex items-center gap-2">
              <MessagesSquare className="h-5 w-5 text-primary" /> Ask a Senior
            </span>
            {!askOpen && (
              <Button size="sm" onClick={() => setAskOpen(true)} className="gap-1">
                <MessageSquarePlus className="h-4 w-4" /> Ask
              </Button>
            )}
          </CardTitle>
          <CardDescription>Placements, electives, internships, projects: questions the textbook can't answer.</CardDescription>
        </CardHeader>
        {askOpen && (
          <CardContent className="space-y-3">
            <Input value={question} onChange={e => setQuestion(e.target.value)} placeholder="Your question (at least 10 characters)" />
            <Textarea value={details} onChange={e => setDetails(e.target.value)} placeholder="Details (optional)" />
            <div className="flex flex-wrap items-center gap-2">
              <Select value={topic} onValueChange={setTopic}>
                <SelectTrigger className="w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {QA_TOPICS.map(t => (
                    <SelectItem key={t} value={t}>
                      {t}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button onClick={ask} disabled={posting || question.trim().length < 10}>
                {posting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Post question
              </Button>
              <Button variant="ghost" onClick={() => setAskOpen(false)}>
                Cancel
              </Button>
            </div>
          </CardContent>
        )}
      </Card>

      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search questions" className="pl-9" />
        </div>
        <div className="flex flex-wrap gap-2">
          {['All', ...QA_TOPICS].map(t => (
            <button
              key={t}
              onClick={() => setTopicFilter(t)}
              className={cn('rounded-full border px-3 py-1 text-xs', topicFilter === t ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <Loader2 className="h-6 w-6 animate-spin" />
      ) : filtered.length === 0 ? (
        <Card className="p-10 text-center text-muted-foreground">No questions yet. Be the first to ask.</Card>
      ) : (
        <div className="space-y-3">
          {filtered.map(q => (
            <QuestionCard key={q.id} q={q} />
          ))}
        </div>
      )}
    </div>
  );
}

function QuestionCard({ q }: { q: QaQuestion }) {
  const { user, firestore, profile } = useProfile();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [answer, setAnswer] = useState('');
  const [posting, setPosting] = useState(false);

  const answersQuery = useMemoFirebase(
    () => (firestore && open ? query(collection(firestore, 'qa', q.id, 'answers'), orderBy('upvotes', 'desc')) : null),
    [firestore, open, q.id]
  );
  const { data: answers } = useCollection<Omit<QaAnswer, 'id'>>(answersQuery);

  const postAnswer = async () => {
    if (!firestore || !user || answer.trim().length < 5) return;
    setPosting(true);
    try {
      const batch = writeBatch(firestore);
      batch.set(doc(collection(firestore, 'qa', q.id, 'answers')), {
        body: answer.trim(),
        authorId: user.uid,
        authorName: profile?.name || 'User',
        authorRole: roleLabel(profile),
        upvotes: 0,
        voters: [],
        createdAt: serverTimestamp(),
      });
      batch.update(doc(firestore, 'qa', q.id), { answerCount: increment(1) });
      await batch.commit();
      recordActivity(firestore, user.uid, 'qa-answer', 15);
      setAnswer('');
      toast({ title: 'Answer posted. +15 XP', description: 'Thanks for helping a junior!' });
    } finally {
      setPosting(false);
    }
  };

  const upvote = (a: QaAnswer) => {
    if (!firestore || !user || a.voters?.includes(user.uid) || a.authorId === user.uid) return;
    updateDoc(doc(firestore, 'qa', q.id, 'answers', a.id), { upvotes: increment(1), voters: arrayUnion(user.uid) });
  };

  return (
    <Card>
      <CardHeader className="cursor-pointer pb-3" onClick={() => setOpen(o => !o)}>
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="text-base">{q.question}</CardTitle>
            <div className="text-xs text-muted-foreground">
              {q.askedByName} · <Badge variant="outline" className="text-[10px]">{q.topic}</Badge>
            </div>
          </div>
          <div className="flex items-center gap-1 text-sm text-muted-foreground">
            {q.answerCount} {q.answerCount === 1 ? 'answer' : 'answers'}
            {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </div>
        </div>
      </CardHeader>
      {open && (
        <CardContent className="space-y-3">
          {q.details && <p className="whitespace-pre-line text-sm">{q.details}</p>}
          {((answers || []) as QaAnswer[]).map(a => {
            const voted = !!user && !!a.voters?.includes(user.uid);
            return (
              <div key={a.id} className="flex gap-3 rounded-lg border p-3">
                <button
                  onClick={() => upvote(a)}
                  disabled={voted || a.authorId === user?.uid}
                  className={cn('flex flex-col items-center text-xs', voted ? 'text-primary' : 'text-muted-foreground hover:text-foreground')}
                  aria-label="Upvote"
                >
                  <ArrowBigUp className={cn('h-5 w-5', voted && 'fill-current')} />
                  {a.upvotes}
                </button>
                <div className="flex-1 space-y-1">
                  <p className="whitespace-pre-line text-sm">{a.body}</p>
                  <p className="text-xs text-muted-foreground">
                    {a.authorName} · <span className="font-medium">{a.authorRole}</span>
                  </p>
                </div>
              </div>
            );
          })}
          <div className="space-y-2">
            <Textarea value={answer} onChange={e => setAnswer(e.target.value)} placeholder="Share what worked for you..." />
            <Button size="sm" onClick={postAnswer} disabled={posting || answer.trim().length < 5}>
              {posting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Answer
            </Button>
          </div>
        </CardContent>
      )}
    </Card>
  );
}

export default function QaPage() {
  return (
    <Suspense fallback={<Loader2 className="h-6 w-6 animate-spin" />}>
      <QaBoard />
    </Suspense>
  );
}
