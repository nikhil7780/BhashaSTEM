'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { doc, getDoc, increment, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { Flag, Loader2, RefreshCw, Sparkles, ThumbsDown, ThumbsUp, Wand2 } from 'lucide-react';
import { Button, type ButtonProps } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { useProfile } from '@/hooks/use-profile';
import { useToast } from '@/hooks/use-toast';
import type { ExplainWithAnalogyOutput } from '@/ai/flows/explain-with-analogy';
import { AiRequestError, callAi } from '@/lib/api/ai-client';
import { recordActivity } from '@/lib/engagement/gamification';
import { isStaff } from '@/lib/engagement/profile';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

const EXPLAIN_LANGUAGES = ['English', 'Hindi', 'Tamil', 'Telugu', 'Kannada', 'Bengali', 'Malayalam', 'Marathi', 'Gujarati'];

function fnv(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/** Shared cache key: same concept + interest + language → same analogy for everyone. */
export function analogyKey(concept: string, interest: string, language: string) {
  const c = concept.trim().toLowerCase().replace(/\s+/g, ' ');
  // v2: native-script explanations (older romanised cache entries are ignored)
  return `a2_${fnv(c)}_${fnv(interest.toLowerCase())}_${fnv(language.toLowerCase())}`;
}

interface CachedAnalogy {
  content: ExplainWithAnalogyOutput;
  up?: number;
  down?: number;
  flagged?: boolean;
}

export function ExplainMyWayButton({
  concept,
  label = 'Explain it my way',
  className,
  size = 'sm',
  variant = 'outline',
}: {
  concept: string;
  label?: string;
  className?: string;
  size?: ButtonProps['size'];
  variant?: ButtonProps['variant'];
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        size={size}
        variant={variant}
        className={cn('gap-1.5', className)}
        onClick={e => {
          e.stopPropagation();
          setOpen(true);
        }}
      >
        <Wand2 className="h-4 w-4" />
        {label}
      </Button>
      {open && <ExplainMyWayDialog concept={concept} open={open} onOpenChange={setOpen} />}
    </>
  );
}

export function ExplainMyWayDialog({
  concept,
  open,
  onOpenChange,
}: {
  concept: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { user, firestore, profile, isLoading: profileLoading } = useProfile();
  const { toast } = useToast();
  const interests = useMemo(() => profile?.interests ?? [], [profile?.interests]);

  // The student chooses; nothing is generated until they click "Explain".
  const [interest, setInterest] = useState<string | null>(null);
  const [language, setLanguage] = useState<string>('English');
  const [customInterest, setCustomInterest] = useState('');
  const [result, setResult] = useState<ExplainWithAnalogyOutput | null>(null);
  const [shownFor, setShownFor] = useState<{ interest: string; language: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [voted, setVoted] = useState<'up' | 'down' | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [counted, setCounted] = useState(false);

  // Defaults once the profile loads: first interest, the student's learning language.
  useEffect(() => {
    if (!interest && interests.length) setInterest(interests[0]);
  }, [interests, interest]);
  useEffect(() => {
    if (profile?.learningLanguage) setLanguage(profile.learningLanguage);
  }, [profile?.learningLanguage]);

  const generate = async (chosen: string, fresh = false) => {
    if (!firestore || !user || !chosen.trim()) return;
    chosen = chosen.trim();
    setLoading(true);
    setError(null);
    setResult(null);
    setVoted(null);
    setPicked(null);
    const key = analogyKey(concept, chosen, language);
    const ref = doc(firestore, 'analogies', key);
    try {
      if (!fresh) {
        const snap = await getDoc(ref);
        const cached = snap.data() as CachedAnalogy | undefined;
        // Reuse unless teachers flagged it or students mostly disliked it.
        if (cached?.content && !cached.flagged && (cached.down ?? 0) <= (cached.up ?? 0) + 2) {
          setResult(cached.content);
          setShownFor({ interest: chosen, language });
          setLoading(false);
          markUsed();
          return;
        }
      }
      const content = await callAi<ExplainWithAnalogyOutput>('explain', {
        concept: concept.slice(0, 2000),
        interest: chosen,
        favourites: profile?.favourites || undefined,
        style: profile?.explanationStyle,
        language,
      });
      setResult(content);
      setShownFor({ interest: chosen, language });
      markUsed();
      setDoc(ref, {
        concept: concept.slice(0, 300),
        interest: chosen,
        language,
        content,
        up: 0,
        down: 0,
        flagged: false,
        createdAt: serverTimestamp(),
      }).catch(e => console.warn('Analogy cache write failed', e));
    } catch (e) {
      console.error(e);
      setError(e instanceof AiRequestError ? e.message : 'Could not create an explanation right now. Please try again in a moment.');
    } finally {
      setLoading(false);
    }
  };

  const markUsed = () => {
    if (counted || !firestore || !user) return;
    setCounted(true);
    recordActivity(firestore, user.uid, 'analogy', 5);
  };

  const vote = async (dir: 'up' | 'down') => {
    if (!firestore || !shownFor || voted) return;
    setVoted(dir);
    const ref = doc(firestore, 'analogies', analogyKey(concept, shownFor.interest, shownFor.language));
    updateDoc(ref, { [dir]: increment(1) }).catch(() => {});
    if (dir === 'down') {
      toast({ title: 'Thanks! Trying a different take...' });
      generate(shownFor.interest, true);
    }
  };

  const flag = async () => {
    if (!firestore || !shownFor) return;
    const ref = doc(firestore, 'analogies', analogyKey(concept, shownFor.interest, shownFor.language));
    await updateDoc(ref, { flagged: true }).catch(() => {});
    toast({ title: 'Flagged as inaccurate', description: 'It will be regenerated for the next student.' });
  };

  const answer = (idx: number) => {
    if (picked !== null || !result || !firestore || !user) return;
    setPicked(idx);
    if (idx === result.checkQuestion.correctIndex) recordActivity(firestore, user.uid, 'analogy', 5);
  };

  const needsProfile = !profileLoading && interests.length === 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary" /> Explain it my way
          </DialogTitle>
          <DialogDescription className="line-clamp-2">{concept}</DialogDescription>
        </DialogHeader>

        {needsProfile ? (
          <div className="space-y-3 rounded-lg border border-dashed p-6 text-center">
            <p>Tell us what you love (cricket, films, gaming...) and we'll explain concepts through it.</p>
            <Button asChild>
              <Link href="/onboarding">Set up my interests</Link>
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-3 rounded-lg border bg-muted/30 p-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Explain it through</p>
              <div className="flex flex-wrap gap-2">
                {interests.map(i => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => {
                      setInterest(i);
                      setCustomInterest('');
                    }}
                    aria-pressed={i === interest && !customInterest}
                    className={cn(
                      'rounded-full border px-3 py-1 text-sm transition-colors',
                      i === interest && !customInterest ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted'
                    )}
                  >
                    {i}
                  </button>
                ))}
                <Input
                  value={customInterest}
                  onChange={e => setCustomInterest(e.target.value)}
                  placeholder="or type any interest…"
                  className="h-8 w-44 rounded-full text-sm"
                  maxLength={60}
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-muted-foreground">in</span>
                <Select value={language} onValueChange={setLanguage}>
                  <SelectTrigger className="h-9 w-40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {EXPLAIN_LANGUAGES.map(l => (
                      <SelectItem key={l} value={l}>
                        {l}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  className="ml-auto gap-1.5"
                  disabled={loading || !(customInterest.trim() || interest)}
                  onClick={() => generate(customInterest.trim() || interest || '')}
                >
                  {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
                  {result ? 'Explain again' : 'Explain'}
                </Button>
              </div>
            </div>

            {loading && (
              <div className="flex items-center justify-center gap-2 py-12 text-muted-foreground">
                <Loader2 className="h-5 w-5 animate-spin" /> Thinking of a {customInterest.trim() || interest} way to explain this in {language}...
              </div>
            )}
            {error && (
              <div className="space-y-2 rounded-md bg-destructive/10 p-4 text-sm text-destructive">
                <p>{error}</p>
                {(customInterest.trim() || interest) && (
                  <Button size="sm" variant="outline" onClick={() => generate(customInterest.trim() || interest || '')}>
                    Retry
                  </Button>
                )}
              </div>
            )}

            {result && !loading && (
              <div className="space-y-4">
                <h3 className="font-headline text-xl font-semibold">{result.title}</h3>
                <p className="whitespace-pre-line leading-relaxed">{result.analogy}</p>

                {result.mapping.length > 0 && (
                  <div className="overflow-hidden rounded-lg border">
                    <table className="w-full text-sm">
                      <thead className="bg-muted/60">
                        <tr>
                          <th className="p-2 text-left font-medium">In the concept</th>
                          <th className="p-2 text-left font-medium">In {shownFor?.interest}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {result.mapping.map((m, i) => (
                          <tr key={i} className="border-t">
                            <td className="p-2">{m.concept}</td>
                            <td className="p-2">{m.analogy}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="rounded-lg border-l-4 border-amber-500 bg-amber-500/10 p-3 text-sm">
                  <span className="font-semibold">Where the analogy breaks: </span>
                  {result.whereItBreaks}
                </div>
                <div className="rounded-lg bg-muted/50 p-3 text-sm">
                  <span className="font-semibold">In proper terms: </span>
                  {result.formalRecap}
                </div>

                <div className="space-y-2 rounded-lg border p-4">
                  <div className="flex items-center justify-between">
                    <p className="font-medium">{result.checkQuestion.question}</p>
                    <Badge variant="secondary">+5 XP</Badge>
                  </div>
                  <div className="grid gap-2">
                    {result.checkQuestion.options.map((o, i) => {
                      const isCorrect = i === result.checkQuestion.correctIndex;
                      return (
                        <button
                          key={i}
                          type="button"
                          onClick={() => answer(i)}
                          disabled={picked !== null}
                          className={cn(
                            'rounded-md border p-2 text-left text-sm transition-colors',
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
                  {picked !== null && <p className="text-sm text-muted-foreground">{result.checkQuestion.explanation}</p>}
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t pt-3">
                  <span className="text-sm text-muted-foreground">Did this help?</span>
                  <Button size="icon" variant={voted === 'up' ? 'default' : 'ghost'} onClick={() => vote('up')} disabled={!!voted}>
                    <ThumbsUp className="h-4 w-4" />
                  </Button>
                  <Button size="icon" variant={voted === 'down' ? 'default' : 'ghost'} onClick={() => vote('down')} disabled={!!voted}>
                    <ThumbsDown className="h-4 w-4" />
                  </Button>
                  <Button size="sm" variant="ghost" className="ml-auto gap-1" onClick={() => shownFor && generate(shownFor.interest, true)}>
                    <RefreshCw className="h-4 w-4" /> New take
                  </Button>
                  {isStaff(profile?.userType) && (
                    <Button size="sm" variant="ghost" className="gap-1 text-destructive" onClick={flag}>
                      <Flag className="h-4 w-4" /> Flag inaccurate
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
