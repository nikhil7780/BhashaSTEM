'use client';

import { useState } from 'react';
import { addDoc, collection, getDocs, serverTimestamp } from 'firebase/firestore';
import { Clapperboard, Layers, Loader2, Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useProfile } from '@/hooks/use-profile';
import { useToast } from '@/hooks/use-toast';
import type { ByteCardsOutput, ClipQuestionOutput } from '@/ai/flows/generate-byte-content';
import { callAi } from '@/lib/api/ai-client';
import { groupIntoClips } from '@/lib/engagement/bytes';
import { parseClock } from './video-checkpoints';

interface ResourceLike {
  id: string;
  title: string;
  description: string;
  subject: string;
  fileUrl: string;
  language?: string;
  courseId?: string;
}

/** Teacher tool: turn a library video into clip Bytes and card Bytes. */
export function MakeBytesButton({ resource }: { resource: ResourceLike }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<'clips' | 'cards' | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const { user, firestore } = useProfile();
  const { toast } = useToast();

  const say = (line: string) => setLog(prev => [...prev, line]);

  const loadTranscript = async () => {
    if (!firestore) return null;
    const snap = await getDocs(collection(firestore, 'resources', resource.id, 'transcripts'));
    const docs = snap.docs.map(d => ({ id: d.id, segments: (d.data().segments || []) as { start: string; end: string; text: string }[] }));
    return docs.find(d => d.id === 'English' && d.segments.length) || docs.find(d => d.segments.length) || null;
  };

  const makeClips = async () => {
    if (!firestore || !user) return;
    setBusy('clips');
    setLog([]);
    try {
      const t = await loadTranscript();
      if (!t) {
        say('No transcript yet. Open AI Studio on this video and generate a transcript first.');
        return;
      }
      const clips = groupIntoClips(
        t.segments.map(s => ({ start: parseClock(s.start), end: parseClock(s.end), text: s.text }))
      );
      if (!clips.length) {
        say('The transcript is too short to cut clips from.');
        return;
      }
      say(`Found ${clips.length} clips. Writing questions...`);
      let made = 0;
      for (const clip of clips) {
        try {
          const q = await callAi<ClipQuestionOutput>('clip-question', { excerpt: clip.text.slice(0, 6000), subject: resource.subject, language: t.id });
          await addDoc(collection(firestore, 'bytes'), {
            type: 'clip',
            title: q.title,
            topic: q.topic,
            subject: resource.subject,
            language: t.id,
            question: q.question,
            resourceId: resource.id,
            videoUrl: resource.fileUrl,
            start: clip.start,
            end: clip.end,
            transcript: clip.text.slice(0, 1500),
            ...(resource.courseId ? { courseId: resource.courseId } : {}),
            createdBy: user.uid,
            createdAt: serverTimestamp(),
          });
          made++;
          say(`✓ ${q.title} (${Math.round(clip.end - clip.start)}s)`);
        } catch (e) {
          console.error(e);
          say('✗ One clip failed, skipping.');
        }
      }
      toast({ title: `${made} clip Bytes created`, description: 'Students will see them in Bytes.' });
    } finally {
      setBusy(null);
    }
  };

  const makeCards = async () => {
    if (!firestore || !user) return;
    setBusy('cards');
    setLog([]);
    try {
      const t = await loadTranscript();
      const sourceText = t ? t.segments.map(s => s.text).join(' ').slice(0, 12000) : resource.description;
      say('Generating card stacks...');
      const result = await callAi<ByteCardsOutput>('byte-cards', {
        subject: resource.subject,
        topic: resource.title,
        sourceText,
        language: t?.id || 'English',
        count: 3,
      });
      for (const b of result.bytes) {
        await addDoc(collection(firestore, 'bytes'), {
          type: 'cards',
          title: b.title,
          topic: b.topic,
          subject: resource.subject,
          language: t?.id || 'English',
          cards: b.cards,
          question: b.question,
          resourceId: resource.id,
          ...(resource.courseId ? { courseId: resource.courseId } : {}),
          createdBy: user.uid,
          createdAt: serverTimestamp(),
        });
        say(`✓ ${b.title}`);
      }
      toast({ title: `${result.bytes.length} card Bytes created` });
    } catch (e) {
      console.error(e);
      say('Card generation failed. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className="gap-1.5"
        onClick={e => {
          e.stopPropagation();
          setOpen(true);
        }}
      >
        <Zap className="h-4 w-4" /> Make Bytes
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent onClick={e => e.stopPropagation()}>
          <DialogHeader>
            <DialogTitle>Make Bytes from "{resource.title}"</DialogTitle>
            <DialogDescription>Short lessons with one question each, for the Bytes feed.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <Button variant="outline" className="h-auto flex-col gap-1 py-4" onClick={makeClips} disabled={!!busy}>
              {busy === 'clips' ? <Loader2 className="h-5 w-5 animate-spin" /> : <Clapperboard className="h-5 w-5" />}
              <span className="font-medium">Video clips</span>
              <span className="text-xs font-normal text-muted-foreground">30-90 s cuts at natural breaks</span>
            </Button>
            <Button variant="outline" className="h-auto flex-col gap-1 py-4" onClick={makeCards} disabled={!!busy}>
              {busy === 'cards' ? <Loader2 className="h-5 w-5 animate-spin" /> : <Layers className="h-5 w-5" />}
              <span className="font-medium">Card stacks</span>
              <span className="text-xs font-normal text-muted-foreground">3 swipeable micro-lessons</span>
            </Button>
          </div>
          {log.length > 0 && (
            <div className="max-h-48 space-y-1 overflow-y-auto rounded-md bg-muted p-3 font-mono text-xs">
              {log.map((l, i) => (
                <p key={i}>{l}</p>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
