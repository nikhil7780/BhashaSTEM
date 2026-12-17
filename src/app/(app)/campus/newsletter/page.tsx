'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { Flame, Languages, Loader2, Newspaper, Send, Sparkles, Wand2 } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useCollection, useMemoFirebase } from '@/firebase';
import { useProfile } from '@/hooks/use-profile';
import { useToast } from '@/hooks/use-toast';
import { isStaff, type UserProfile } from '@/lib/engagement/profile';
import type { CampusEvent, MentorProfile, Newsletter, QaQuestion } from '@/lib/engagement/campus';
import { dayKey, displayStreak, weekKey } from '@/lib/engagement/gamification';
import { eventFit } from '@/lib/engagement/team-matching';
import type { NewsletterContent } from '@/ai/flows/campus-ai';
import { callAi } from '@/lib/api/ai-client';

function weekLabel(d = new Date()) {
  const monday = new Date(d);
  monday.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return `Week of ${monday.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`;
}

export default function NewsletterPage() {
  const { user, firestore, profile } = useProfile();
  const { toast } = useToast();
  const staff = isStaff(profile?.userType);
  const thisWeek = weekKey();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drafting, setDrafting] = useState(false);

  const nlQuery = useMemoFirebase(
    () => (firestore ? query(collection(firestore, 'newsletters'), orderBy('weekKey', 'desc'), limit(12)) : null),
    [firestore]
  );
  const { data: newsletters, isLoading } = useCollection<Omit<Newsletter, 'id'>>(nlQuery);
  const visible = ((newsletters || []) as Newsletter[]).filter(n => staff || n.status === 'published');
  const selected = visible.find(n => n.id === selectedId) || visible[0];
  const hasThisWeek = visible.some(n => n.id === thisWeek);

  const draft = async () => {
    if (!firestore || !user) return;
    setDrafting(true);
    try {
      const today = dayKey();
      const [evSnap, postSnap, qaSnap, byteSnap, userSnap, mentorSnap] = await Promise.all([
        getDocs(query(collection(firestore, 'events'), orderBy('startDate', 'asc'))),
        getDocs(query(collection(firestore, 'posts'), orderBy('likeCount', 'desc'), limit(5))),
        getDocs(query(collection(firestore, 'qa'), orderBy('createdAt', 'desc'), limit(20))),
        getDocs(query(collection(firestore, 'bytes'), orderBy('createdAt', 'desc'), limit(5))),
        getDocs(query(collection(firestore, 'users'), where('weekKey', '==', thisWeek), limit(300))),
        getDocs(query(collection(firestore, 'mentors'), orderBy('studentsHelped', 'desc'), limit(3))),
      ]);

      const events = evSnap.docs
        .map(d => d.data() as CampusEvent)
        .filter(e => e.status !== 'completed' && e.startDate >= today)
        .slice(0, 5)
        .map(e => ({ title: e.title, type: e.type, date: e.startDate }));
      const topPosts = postSnap.docs.map(d => (d.data().content as string) || '').filter(Boolean).map(c => c.slice(0, 200)).slice(0, 3);
      const answered = qaSnap.docs.filter(d => (d.data() as QaQuestion).answerCount > 0).slice(0, 3);
      const topQuestions = await Promise.all(
        answered.map(async d => {
          const a = await getDocs(query(collection(firestore, 'qa', d.id, 'answers'), orderBy('upvotes', 'desc'), limit(1)));
          return { question: (d.data() as QaQuestion).question, topAnswer: (a.docs[0]?.data().body as string)?.slice(0, 300) };
        })
      );
      const newBytes = byteSnap.docs.map(d => d.data().title as string).filter(Boolean);
      const leaders = userSnap.docs
        .map(d => d.data() as UserProfile)
        .sort((a, b) => (b.weeklyXp ?? 0) - (a.weeklyXp ?? 0))
        .slice(0, 5)
        .map(u => ({ name: u.name, weeklyXp: u.weeklyXp ?? 0 }));
      const mentors = mentorSnap.docs
        .map(d => d.data() as MentorProfile)
        .filter(m => m.studentsHelped > 0)
        .map(m => ({ name: m.name, studentsHelped: m.studentsHelped }));

      const content = await callAi<NewsletterContent>('newsletter-draft', { weekLabel: weekLabel(), events, topPosts, topQuestions, newBytes, leaders, mentors });
      await setDoc(doc(firestore, 'newsletters', thisWeek), {
        weekKey: thisWeek,
        weekLabel: weekLabel(),
        status: 'draft',
        content,
        translations: {},
        createdBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      setSelectedId(thisWeek);
      toast({ title: 'Draft ready', description: 'Review and edit it, then publish.' });
    } catch (e) {
      console.error(e);
      toast({ variant: 'destructive', title: 'Could not draft the newsletter' });
    } finally {
      setDrafting(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_260px]">
      <div className="space-y-4">
        {!staff && <ForYou />}
        {isLoading ? (
          <Loader2 className="h-6 w-6 animate-spin" />
        ) : !selected ? (
          <Card className="p-10 text-center text-muted-foreground">
            <Newspaper className="mx-auto mb-3 h-10 w-10" />
            No newsletter yet.{staff ? ' Draft the first one from this week’s activity.' : ' Check back at the end of the week.'}
          </Card>
        ) : staff && selected.status === 'draft' ? (
          <NewsletterEditor newsletter={selected} />
        ) : (
          <NewsletterView newsletter={selected} />
        )}
      </div>

      <div className="space-y-3">
        {staff && !hasThisWeek && (
          <Button onClick={draft} disabled={drafting} className="w-full gap-1">
            {drafting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
            Draft this week’s issue
          </Button>
        )}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Issues</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            {visible.map(n => (
              <button
                key={n.id}
                onClick={() => setSelectedId(n.id)}
                className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted ${selected?.id === n.id ? 'bg-muted font-medium' : ''}`}
              >
                <span className="truncate">{n.weekLabel}</span>
                {n.status === 'draft' && <Badge variant="outline" className="text-[10px]">Draft</Badge>}
              </button>
            ))}
            {visible.length === 0 && <p className="text-xs text-muted-foreground">None yet.</p>}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/** The personal part of the newsletter, computed for each student. */
function ForYou() {
  const { user, firestore, profile } = useProfile();
  const eventsQuery = useMemoFirebase(() => (firestore ? query(collection(firestore, 'events'), orderBy('startDate', 'asc')) : null), [firestore]);
  const myQaQuery = useMemoFirebase(
    () => (firestore && user ? query(collection(firestore, 'qa'), where('askedBy', '==', user.uid)) : null),
    [firestore, user]
  );
  const { data: events } = useCollection<Omit<CampusEvent, 'id'>>(eventsQuery);
  const { data: myQuestions } = useCollection<Omit<QaQuestion, 'id'>>(myQaQuery);
  const today = dayKey();

  const matches = useMemo(
    () =>
      ((events || []) as CampusEvent[]).filter(
        e => e.status === 'open' && e.deadline >= today && eventFit(profile || {}, e) >= 0.5
      ),
    [events, profile, today]
  );
  const answered = ((myQuestions || []) as QaQuestion[]).filter(q => q.answerCount > 0);
  const streak = displayStreak(profile);

  return (
    <Card className="border-primary/30 bg-gradient-to-br from-primary/10 to-transparent">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-lg">
          <Sparkles className="h-5 w-5 text-primary" /> For you, {profile?.name?.split(' ')[0] || 'there'}
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-2 text-sm md:grid-cols-3">
        <Link href="/campus" className="rounded-lg border bg-background/60 p-3 hover:bg-muted">
          <p className="text-2xl font-bold">{matches.length}</p>
          <p className="text-muted-foreground">{matches.length === 1 ? 'event matches' : 'events match'} your skills</p>
        </Link>
        <Link href="/quests" className="rounded-lg border bg-background/60 p-3 hover:bg-muted">
          <p className="flex items-center gap-1 text-2xl font-bold">
            <Flame className="h-5 w-5 text-orange-500" /> {streak}
          </p>
          <p className="text-muted-foreground">day streak</p>
        </Link>
        <Link href="/campus/qa" className="rounded-lg border bg-background/60 p-3 hover:bg-muted">
          <p className="text-2xl font-bold">{answered.length}</p>
          <p className="text-muted-foreground">of your questions answered</p>
        </Link>
      </CardContent>
    </Card>
  );
}

function NewsletterBody({ content }: { content: NewsletterContent }) {
  return (
    <div className="space-y-5">
      <h2 className="font-headline text-2xl font-bold">{content.headline}</h2>
      <p className="text-muted-foreground">{content.intro}</p>
      {content.sections.map((s, i) => (
        <section key={i} className="space-y-1">
          <h3 className="font-semibold text-primary">{s.title}</h3>
          <p className="whitespace-pre-line text-sm leading-relaxed">{s.body}</p>
        </section>
      ))}
      <p className="border-t pt-3 text-sm italic text-muted-foreground">{content.closing}</p>
    </div>
  );
}

function NewsletterView({ newsletter }: { newsletter: Newsletter }) {
  const { firestore, profile } = useProfile();
  const lang = profile?.learningLanguage || 'English';
  const [showOriginal, setShowOriginal] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [translated, setTranslated] = useState<NewsletterContent | null>(newsletter.translations?.[lang] || null);

  useEffect(() => {
    setTranslated(newsletter.translations?.[lang] || null);
  }, [newsletter, lang]);

  const translate = async () => {
    if (!firestore || lang === 'English') return;
    setTranslating(true);
    try {
      const t = await callAi<NewsletterContent>('newsletter-translate', { content: newsletter.content, targetLanguage: lang });
      setTranslated(t);
      updateDoc(doc(firestore, 'newsletters', newsletter.id), { [`translations.${lang}`]: t }).catch(() => {});
    } finally {
      setTranslating(false);
    }
  };

  const content = !showOriginal && translated ? translated : newsletter.content;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardDescription>{newsletter.weekLabel}</CardDescription>
        {lang !== 'English' && (
          translated ? (
            <Button size="sm" variant="ghost" className="gap-1" onClick={() => setShowOriginal(o => !o)}>
              <Languages className="h-4 w-4" /> {showOriginal ? `Show in ${lang}` : 'Show original'}
            </Button>
          ) : (
            <Button size="sm" variant="outline" className="gap-1" onClick={translate} disabled={translating}>
              {translating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Languages className="h-4 w-4" />} Read in {lang}
            </Button>
          )
        )}
      </CardHeader>
      <CardContent>
        <NewsletterBody content={content} />
      </CardContent>
    </Card>
  );
}

function NewsletterEditor({ newsletter }: { newsletter: Newsletter }) {
  const { firestore } = useProfile();
  const { toast } = useToast();
  const [content, setContent] = useState<NewsletterContent>(newsletter.content);
  const [saving, setSaving] = useState(false);

  useEffect(() => setContent(newsletter.content), [newsletter.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (publish: boolean) => {
    if (!firestore) return;
    setSaving(true);
    try {
      await updateDoc(doc(firestore, 'newsletters', newsletter.id), {
        content,
        translations: {}, // edits invalidate cached translations
        ...(publish ? { status: 'published', publishedAt: serverTimestamp() } : {}),
        updatedAt: serverTimestamp(),
      });
      toast({ title: publish ? 'Newsletter published' : 'Draft saved' });
    } finally {
      setSaving(false);
    }
  };

  const setSection = (i: number, key: 'title' | 'body', value: string) =>
    setContent(c => ({ ...c, sections: c.sections.map((s, j) => (j === i ? { ...s, [key]: value } : s)) }));

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Edit draft: {newsletter.weekLabel}</CardTitle>
        <CardDescription>AI drafted this from the week's activity. Check facts, then publish.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Input value={content.headline} onChange={e => setContent(c => ({ ...c, headline: e.target.value }))} className="text-lg font-semibold" />
        <Textarea value={content.intro} onChange={e => setContent(c => ({ ...c, intro: e.target.value }))} />
        {content.sections.map((s, i) => (
          <div key={i} className="space-y-2 rounded-lg border p-3">
            <div className="flex gap-2">
              <Input value={s.title} onChange={e => setSection(i, 'title', e.target.value)} className="font-medium" />
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setContent(c => ({ ...c, sections: c.sections.filter((_, j) => j !== i) }))}
              >
                Remove
              </Button>
            </div>
            <Textarea value={s.body} onChange={e => setSection(i, 'body', e.target.value)} rows={4} />
          </div>
        ))}
        <Textarea value={content.closing} onChange={e => setContent(c => ({ ...c, closing: e.target.value }))} />
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => save(false)} disabled={saving}>
            Save draft
          </Button>
          <Button onClick={() => save(true)} disabled={saving} className="gap-1">
            <Send className="h-4 w-4" /> Publish
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
