'use client';

import { RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { collection, getDocs } from 'firebase/firestore';
import { Brain, Lightbulb, Loader2, Play, SkipForward } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useProfile } from '@/hooks/use-profile';
import type { ByteQuestion, ClipQuestionOutput, PredictionOutput } from '@/ai/flows/generate-byte-content';
import { callAi } from '@/lib/api/ai-client';
import { recordActivity } from '@/lib/engagement/gamification';

interface Segment {
  start: string;
  end: string;
  text: string;
}

export function parseClock(t: string): number {
  if (!t) return 0;
  const parts = t.split(':').map(Number);
  if (parts.some(isNaN)) return 0;
  return parts.reduce((acc, p) => acc * 60 + p, 0);
}

const CHECKPOINT_EVERY_S = 150;
const MAX_CHECKPOINTS = 6;

interface Checkpoint {
  time: number;
  excerpt: string;
  question?: ByteQuestion;
  loading?: boolean;
  done?: boolean;
}

/**
 * Splits a transcript into checkpoints at segment ends: every ~2.5 minutes
 * for long videos, or about three per video for short ones (min 20s apart).
 */
export function buildCheckpoints(segments: Segment[]): Checkpoint[] {
  const cps: Checkpoint[] = [];
  const total = segments.length ? parseClock(segments[segments.length - 1].end) : 0;
  const every = Math.max(20, Math.min(CHECKPOINT_EVERY_S, total / 3));
  let last = 0;
  let buffer: string[] = [];
  for (const s of segments) {
    buffer.push(s.text);
    const end = parseClock(s.end);
    if (end - last >= every && total - end >= 3) {
      cps.push({ time: end, excerpt: buffer.join(' ') });
      buffer = [];
      last = end;
      if (cps.length >= MAX_CHECKPOINTS) break;
    }
  }
  return cps;
}

/**
 * Learning overlays for the library player:
 *  - "Try first": a prediction question before the video starts,
 *  - checkpoints: a one-tap question every ~2.5 minutes, at segment breaks.
 * Uses the stored transcript (generate one in AI Studio to unlock).
 */
export function VideoCheckpoints({
  resource,
  videoRef,
  currentTime,
}: {
  resource: { id: string; title: string; subject?: string };
  videoRef: RefObject<HTMLVideoElement | null>;
  currentTime: number;
}) {
  const { user, firestore, profile } = useProfile();
  const language = profile?.learningLanguage || 'English';
  const [segments, setSegments] = useState<Segment[] | null>(null);
  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>([]);
  const [active, setActive] = useState<number | null>(null);
  const [picked, setPicked] = useState<number | null>(null);

  const [prediction, setPrediction] = useState<PredictionOutput | null>(null);
  const [predictionState, setPredictionState] = useState<'idle' | 'loading' | 'asking' | 'answered' | 'revealed' | 'skipped'>('idle');
  const [predictionPick, setPredictionPick] = useState<number | null>(null);
  const fetchedFor = useRef<string | null>(null);

  // Load the best transcript for this student.
  useEffect(() => {
    if (!firestore || fetchedFor.current === resource.id) return;
    fetchedFor.current = resource.id;
    getDocs(collection(firestore, 'resources', resource.id, 'transcripts'))
      .then(snap => {
        const docs = snap.docs.map(d => ({ id: d.id, segments: (d.data().segments || []) as Segment[] }));
        const best =
          docs.find(d => d.id === language) || docs.find(d => d.id === 'English') || docs.find(d => d.segments.length);
        const segs = best?.segments?.length ? best.segments : [];
        setSegments(segs);
        setCheckpoints(buildCheckpoints(segs));
      })
      .catch(() => setSegments([]));
  }, [firestore, resource.id, language]);

  const fullExcerpt = useMemo(() => (segments || []).slice(0, 60).map(s => s.text).join(' ').slice(0, 7000), [segments]);

  // "Try first": pause at the start and ask for a prediction.
  useEffect(() => {
    if (!segments?.length || predictionState !== 'idle' || !fullExcerpt) return;
    setPredictionState('loading');
    videoRef.current?.pause();
    callAi<PredictionOutput>('prediction', { title: resource.title, excerpt: fullExcerpt, language })
      .then(p => {
        setPrediction(p);
        setPredictionState('asking');
      })
      .catch(() => {
        setPredictionState('skipped');
        videoRef.current?.play().catch(() => {});
      });
  }, [segments, predictionState, fullExcerpt, resource.title, language, videoRef]);

  // Prefetch the next checkpoint's question ~30s ahead, and pause on arrival.
  useEffect(() => {
    if (active !== null || predictionState === 'asking' || predictionState === 'loading') return;
    checkpoints.forEach((cp, i) => {
      if (!cp.question && !cp.loading && currentTime > cp.time - 30 && currentTime < cp.time + 5) {
        setCheckpoints(prev => prev.map((c, j) => (j === i ? { ...c, loading: true } : c)));
        callAi<ClipQuestionOutput>('clip-question', { excerpt: cp.excerpt.slice(0, 6000), subject: resource.subject, language })
          .then(q => setCheckpoints(prev => prev.map((c, j) => (j === i ? { ...c, question: q.question, loading: false } : c))))
          .catch(() => setCheckpoints(prev => prev.map((c, j) => (j === i ? { ...c, loading: false, done: true } : c))));
      }
    });
    const due = checkpoints.findIndex(cp => !cp.done && cp.question && currentTime >= cp.time && currentTime < cp.time + 3);
    if (due >= 0) {
      videoRef.current?.pause();
      setActive(due);
      setPicked(null);
    }
  }, [currentTime, checkpoints, active, predictionState, resource.subject, language, videoRef]);

  // Reveal the prediction once most of the video has played.
  useEffect(() => {
    const v = videoRef.current;
    if (predictionState === 'answered' && v && v.duration && currentTime / v.duration > 0.7) setPredictionState('revealed');
  }, [currentTime, predictionState, videoRef]);

  const resume = () => videoRef.current?.play().catch(() => {});

  const answerCheckpoint = (idx: number) => {
    if (active === null || picked !== null) return;
    setPicked(idx);
    const q = checkpoints[active].question!;
    if (firestore && user) recordActivity(firestore, user.uid, 'review', idx === q.correctIndex ? 5 : 2);
  };

  const continueVideo = () => {
    setCheckpoints(prev => prev.map((c, j) => (j === active ? { ...c, done: true } : c)));
    setActive(null);
    resume();
  };

  if (!segments) return null;

  if (!segments.length) {
    return (
      <div className="pointer-events-none absolute left-3 top-14 rounded-full bg-black/60 px-3 py-1 text-[11px] text-white/70">
        Tip: generate a transcript in AI Studio to unlock checkpoints
      </div>
    );
  }

  const overlay = 'absolute inset-0 z-20 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm';

  if (predictionState === 'loading') {
    return (
      <div className={overlay}>
        <p className="flex items-center gap-2 text-white">
          <Loader2 className="h-5 w-5 animate-spin" /> Preparing a quick prediction...
        </p>
      </div>
    );
  }

  if (predictionState === 'asking' && prediction) {
    return (
      <div className={overlay}>
        <div className="w-full max-w-lg space-y-3 rounded-xl border border-white/10 bg-zinc-900 p-5 text-white">
          <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-400">
            <Lightbulb className="h-4 w-4" /> Try first: what do you think?
          </p>
          <p className="text-lg font-medium">{prediction.question}</p>
          <div className="grid gap-2">
            {prediction.options.map((o, i) => (
              <button
                key={i}
                onClick={() => {
                  setPredictionPick(i);
                  setPredictionState('answered');
                  resume();
                }}
                className="rounded-md border border-white/15 p-2 text-left text-sm hover:bg-white/10"
              >
                {o}
              </button>
            ))}
          </div>
          <div className="flex justify-between text-xs text-white/60">
            <span>No wrong guesses: watch to find out.</span>
            <button
              className="flex items-center gap-1 hover:text-white"
              onClick={() => {
                setPredictionState('skipped');
                resume();
              }}
            >
              <SkipForward className="h-3 w-3" /> Skip
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (active !== null && checkpoints[active]?.question) {
    const q = checkpoints[active].question!;
    return (
      <div className={overlay}>
        <div className="w-full max-w-lg space-y-3 rounded-xl border border-white/10 bg-zinc-900 p-5 text-white">
          <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-primary">
            <Brain className="h-4 w-4" /> Checkpoint {active + 1} of {checkpoints.length}
          </p>
          <p className="text-lg font-medium">{q.question}</p>
          <div className="grid gap-2">
            {q.options.map((o, i) => (
              <button
                key={i}
                disabled={picked !== null}
                onClick={() => answerCheckpoint(i)}
                className={cn(
                  'rounded-md border border-white/15 p-2 text-left text-sm',
                  picked === null && 'hover:bg-white/10',
                  picked !== null && i === q.correctIndex && 'border-green-500 bg-green-500/20',
                  picked === i && i !== q.correctIndex && 'border-red-500 bg-red-500/20'
                )}
              >
                {o}
              </button>
            ))}
          </div>
          {picked !== null && (
            <>
              <p className="text-sm text-white/70">{q.explanation}</p>
              <Button onClick={continueVideo} className="w-full gap-2">
                <Play className="h-4 w-4" /> Continue watching
              </Button>
            </>
          )}
        </div>
      </div>
    );
  }

  if (predictionState === 'revealed' && prediction) {
    const right = predictionPick === prediction.correctIndex;
    return (
      <div className="absolute left-1/2 top-4 z-20 w-[90%] max-w-lg -translate-x-1/2 rounded-lg border border-white/10 bg-zinc-900/95 p-3 text-sm text-white shadow-xl">
        <p className="font-semibold">{right ? 'Your prediction was right!' : 'Prediction check'}</p>
        <p className="text-white/80">
          Answer: {prediction.options[prediction.correctIndex]}. {prediction.reveal}
        </p>
        <button className="mt-1 text-xs text-white/50 hover:text-white" onClick={() => setPredictionState('skipped')}>
          Dismiss
        </button>
      </div>
    );
  }

  return null;
}
