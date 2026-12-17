'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { collection, doc, getDoc, getDocs, serverTimestamp, setDoc } from 'firebase/firestore';
import { Languages, Loader2, Volume2, VolumeX } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { useFirestore } from '@/firebase';
import { callAi, AiRequestError } from '@/lib/api/ai-client';
import { hasVoiceFor, isBrowserTtsSupported } from '@/lib/browser-tts';

export interface TimedLine {
  start: string;
  end: string;
  text: string;
}

export const VIEW_LANGUAGES = ['English', 'Hindi', 'Tamil', 'Telugu', 'Kannada', 'Bengali', 'Malayalam', 'Marathi', 'Gujarati'] as const;

type Status = 'idle' | 'loading' | 'ready' | 'error';

/**
 * Lets any library video be watched in any language: uses a saved transcript
 * in that language, otherwise translates an existing transcript (keeping the
 * timestamps), otherwise transcribes the video itself. New translations are
 * saved, so the next viewer gets them instantly.
 */
export function useVideoLanguage(resource: { id: string; fileUrl: string } | null) {
  const firestore = useFirestore();
  const [language, setLanguageState] = useState<string>('Original');
  const [loaded, setLoaded] = useState<{ language: string; segments: TimedLine[] } | null>(null);
  const [status, setStatus] = useState<Status>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const [voiceOn, setVoiceOn] = useState(true);
  const request = useRef(0);
  // Natural AI voice track (one continuous dub per video + language, shared by everyone).
  const [voiceTrack, setVoiceTrack] = useState<{ language: string; url: string; duration: number } | null>(null);
  const [voiceStatus, setVoiceStatus] = useState<Status>('idle');
  const voiceRequest = useRef(0);

  // Reset when another video opens.
  useEffect(() => {
    setLanguageState('Original');
    setLoaded(null);
    setVoiceTrack(null);
    setVoiceStatus('idle');
    setStatus('idle');
    setMessage(null);
  }, [resource?.id]);

  const setLanguage = useCallback(
    async (lang: string) => {
      setLanguageState(lang);
      setMessage(null);
      const ticket = ++request.current; // any newer choice cancels this one
      setLoaded(null); // never show the previous language's subtitles under the new label
      if (lang === 'Original' || !resource || !firestore) {
        setStatus('idle');
        return;
      }
      setStatus('loading');
      try {
        const ref = doc(firestore, 'resources', resource.id, 'transcripts', lang);
        const saved = await getDoc(ref);
        let lines = (saved.data()?.segments as TimedLine[] | undefined) || null;

        if (!lines?.length) {
          const all = await getDocs(collection(firestore, 'resources', resource.id, 'transcripts'));
          const sources = all.docs
            .map(d => ({ id: d.id, segments: (d.data().segments || []) as TimedLine[] }))
            .filter(d => d.segments.length);
          const source = sources.find(d => d.id === 'English') || sources[0];
          if (source) {
            const res = await callAi<{ segments: TimedLine[] }>('translate-transcript', {
              segments: source.segments.map(s => ({ start: s.start, end: s.end, text: s.text })),
              targetLanguage: lang,
            });
            lines = res.segments;
          } else {
            const res = await callAi<{ segments: TimedLine[] }>('transcript', { fileUrl: resource.fileUrl, targetLanguage: lang });
            lines = res.segments;
          }
          if (lines?.length) {
            setDoc(ref, { language: lang, segments: lines, createdAt: serverTimestamp() }).catch(() => {});
          }
        }
        if (ticket !== request.current) return; // a newer choice won
        if (!lines?.length) throw new Error('No speech found in this video.');
        setLoaded({ language: lang, segments: lines });
        setStatus('ready');
        if (isBrowserTtsSupported() && !(await hasVoiceFor(lang))) {
          setMessage(`No ${lang} voice on this device; subtitles still work. Chrome or Android has the best Indian-language voices.`);
        }
      } catch (e) {
        if (ticket !== request.current) return;
        setStatus('error');
        setLoaded(null);
        setMessage(e instanceof AiRequestError ? e.message : (e as Error).message || 'Could not load this language.');
      }
    },
    [resource, firestore]
  );

  // Load (or create once) the natural voice track for the chosen language.
  useEffect(() => {
    const ready = loaded && loaded.language === language;
    if (!ready || !voiceOn || !resource || !firestore) return;
    if (voiceTrack?.language === language) return;
    const ticket = ++voiceRequest.current;
    setVoiceStatus('loading');
    (async () => {
      try {
        const ref = doc(firestore, 'resources', resource.id, 'voices', language);
        const saved = (await getDoc(ref)).data() as { url?: string; duration?: number } | undefined;
        let track = saved?.url ? { url: saved.url, duration: saved.duration || 0 } : null;
        if (!track) {
          // Dub from the English transcript when there is one (best source for natural phrasing).
          const en = (await getDoc(doc(firestore, 'resources', resource.id, 'transcripts', 'English'))).data()?.segments as TimedLine[] | undefined;
          const source = (en?.length ? en : loaded!.segments).map(s => s.text);
          const res = await callAi<{ url: string; duration: number }>('voice-track', { resourceId: resource.id, language, lines: source });
          track = { url: res.url, duration: res.duration };
          setDoc(ref, { language, url: res.url, duration: res.duration, createdAt: serverTimestamp() }).catch(() => {});
        }
        if (ticket !== voiceRequest.current) return;
        setVoiceTrack({ language, ...track });
        setVoiceStatus('ready');
      } catch (e) {
        if (ticket !== voiceRequest.current) return;
        console.warn('Natural voice unavailable, using device voice', e);
        setVoiceStatus('error');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, language, voiceOn, resource?.id, firestore]);

  // Only expose subtitles that belong to the currently selected language.
  const segments = loaded && loaded.language === language ? loaded.segments : null;
  const naturalVoice = voiceTrack && voiceTrack.language === language ? voiceTrack : null;
  return { language, setLanguage, segments, status, message, voiceOn, setVoiceOn, naturalVoice, voiceStatus };
}

export function VideoLanguageBar({
  language,
  onLanguage,
  status,
  message,
  voiceOn,
  onVoice,
  suggested,
  voiceStatus = 'idle',
  natural = false,
}: {
  language: string;
  onLanguage: (lang: string) => void;
  status: Status;
  message: string | null;
  voiceOn: boolean;
  onVoice: (on: boolean) => void;
  suggested?: string;
  voiceStatus?: Status;
  natural?: boolean;
}) {
  return (
    <div className="space-y-2 border-t border-zinc-800 bg-zinc-950 px-4 py-3 text-white">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-400">
          <Languages className="h-4 w-4" /> Watch in
        </span>
        {['Original', ...VIEW_LANGUAGES].map(l => (
          <button
            key={l}
            type="button"
            onClick={() => onLanguage(l)}
            className={cn(
              'rounded-full border px-3 py-1 text-xs transition-colors',
              language === l ? 'border-primary bg-primary text-primary-foreground' : 'border-zinc-700 hover:bg-zinc-800',
              l === suggested && language !== l && 'border-primary/60'
            )}
          >
            {l}
            {l === suggested && language !== l ? ' ★' : ''}
          </button>
        ))}
        {language !== 'Original' && (
          <label className="ml-auto flex items-center gap-2 text-xs text-zinc-300">
            {voiceOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            Voice
            <Switch checked={voiceOn} onCheckedChange={onVoice} />
          </label>
        )}
      </div>
      {status === 'loading' && (
        <p className="flex items-center gap-2 text-xs text-zinc-400">
          <Loader2 className="h-3 w-3 animate-spin" /> Preparing {language} (first time takes a few seconds, then it's saved for everyone)...
        </p>
      )}
      {status === 'ready' && voiceOn && language !== 'Original' && (
        <p className="flex items-center gap-2 text-xs text-zinc-400">
          {natural ? (
            <>✨ Natural {language} voice</>
          ) : voiceStatus === 'loading' ? (
            <>
              <Loader2 className="h-3 w-3 animate-spin" /> Creating a natural {language} voice (about 20s, once for everyone). Device voice meanwhile…
            </>
          ) : (
            <>Device voice{voiceStatus === 'error' ? ' (natural voice busy, try again later)' : ''}</>
          )}
        </p>
      )}
      {message && !natural && <p className={cn('text-xs', status === 'error' ? 'text-red-400' : 'text-amber-300')}>{message}</p>}
    </div>
  );
}
