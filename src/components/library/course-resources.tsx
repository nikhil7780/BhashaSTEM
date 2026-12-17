'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import Image from 'next/image';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { languages, subjects, Subject, Language } from '@/lib/data';
import {
  useFirestore,
  useUser,
  deleteDocumentNonBlocking,
  WithId,
  setDocumentNonBlocking,
} from '@/firebase';
import {
  collection,
  doc,
  serverTimestamp,
  getDoc,
  addDoc,
} from 'firebase/firestore';
import {
  BiologyIcon,
  ChemistryIcon,
  MathIcon,
  PhysicsIcon,
} from '@/components/common/SubjectIcons';
import {
  File,
  FileText,
  Video,
  Loader2,
  Trash2,
  BookOpen,
  PlayCircle,
  UploadCloud,
  Sparkles,
} from 'lucide-react';
import { ExplainMyWayButton } from '@/components/engagement/explain-my-way';
import { VideoCheckpoints } from '@/components/engagement/video-checkpoints';
import { MakeBytesButton } from '@/components/engagement/make-bytes';
import { VideoLanguageBar, useVideoLanguage } from '@/components/engagement/video-language';
import { useProfile } from '@/hooks/use-profile';
import { TTS_MODE, hasVoiceFor, isBrowserTtsSupported, speakSegment, stopSpeaking } from '@/lib/browser-tts';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { GenerateTranscriptOutput } from '@/ai/flows/generate-transcript';
import { callAi } from '@/lib/api/ai-client';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import { Progress } from '@/components/ui/progress';

const subjectIconMap: Record<Subject, React.ElementType> = {
  Physics: PhysicsIcon,
  Chemistry: ChemistryIcon,
  Biology: BiologyIcon,
  Math: MathIcon,
};

const resourceTypeIconMap: Record<string, React.ElementType> = {
  Video: Video,
  PDF: FileText,
  Notes: File,
};

export interface CourseResource {
  title: string;
  description: string;
  transcript?: string;
  subject: Subject;
  type: 'Video' | 'PDF' | 'Notes';
  fileUrl: string;
  language: Language;
  uploaderId: string;
  courseId?: string;
  createdAt?: { seconds: number; nanoseconds: number };
}

export interface DubSegment {
  start: string;
  end: string;
  text: string;
  audioDataUri?: string;
  language?: string;
  startTime?: number;
  endTime?: number;
}

function getYouTubeId(url: string): string | null {
  if (!url) return null;
  const regExp =
    /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=)([^#&?]*).*/;
  const match = url.match(regExp);
  return match && match[2].length === 11 ? match[2] : null;
}

const parseTimestamp = (timeStr: string) => {
  if (!timeStr) return 0;
  const parts = timeStr.split(':');
  if (parts.length === 2) {
    return parseInt(parts[0]) * 60 + parseInt(parts[1]);
  }
  return 0;
};

export function ResourcePlayerDialog({
  resource,
  isOpen,
  onClose,
  dubSegments,
}: {
  resource: WithId<CourseResource> | null;
  isOpen: boolean;
  onClose: () => void;
  dubSegments?: DubSegment[];
}) {
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const spokenSegmentRef = useRef<string | null>(null);
  const { profile } = useProfile();
  const view = useVideoLanguage(resource && isOpen ? { id: resource.id, fileUrl: resource.fileUrl } : null);

  const liveSegments: DubSegment[] | undefined = useMemo(() => {
    if (dubSegments) return dubSegments;
    if (view.segments) {
      return view.segments.map(s => ({
        ...s,
        language: view.voiceOn && !view.naturalVoice ? view.language : undefined,
      }));
    }
    return undefined;
  }, [dubSegments, view.segments, view.voiceOn, view.language, view.naturalVoice]);
  const voiceActive = !!dubSegments || (!!view.segments && view.voiceOn);
  const natural = view.voiceOn && !dubSegments ? view.naturalVoice : null;
  const dubRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    const dub = dubRef.current;
    const video = videoRef.current;
    if (!dub || !video) return;
    if (!natural) {
      dub.pause();
      return;
    }
    stopSpeaking();
    const finite = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0);
    const vDur = finite(video.duration);
    const aDur = finite(natural.duration) || finite(dub.duration);
    if (!vDur || !aDur) return;
    const ratio = aDur / vDur;
    dub.playbackRate = Math.min(1.5, Math.max(0.7, ratio));
    const target = Math.min(aDur, Math.max(0, currentTime * ratio));
    if (Number.isFinite(target) && Math.abs(dub.currentTime - target) > 0.8) {
      try {
        dub.currentTime = target;
      } catch {
        /* retry on next tick */
      }
    }
    if (isPlaying && dub.paused && target < aDur - 0.2) dub.play().catch(() => {});
    if (!isPlaying && !dub.paused) dub.pause();
  }, [currentTime, isPlaying, natural]);

  useEffect(() => {
    stopSpeaking();
    spokenSegmentRef.current = null;
  }, [view.language, view.voiceOn]);

  useEffect(() => {
    if (!isOpen) {
      stopSpeaking();
      spokenSegmentRef.current = null;
    }
    return () => stopSpeaking();
  }, [isOpen]);

  const processedSegments = useMemo(() => {
    return liveSegments
      ?.map(s => ({
        ...s,
        startTime: parseTimestamp(s.start),
        endTime: parseTimestamp(s.end),
      }))
      .sort((a, b) => (a.startTime || 0) - (b.startTime || 0));
  }, [liveSegments]);

  useEffect(() => {
    if (!processedSegments || !audioRef.current) return;

    const currentSegment = processedSegments.find(
      s => currentTime >= (s.startTime || 0) && currentTime < (s.endTime || 0)
    );

    if (currentSegment && !currentSegment.audioDataUri && currentSegment.language) {
      if (isPlaying && spokenSegmentRef.current !== currentSegment.start) {
        spokenSegmentRef.current = currentSegment.start;
        speakSegment(
          currentSegment.text,
          currentSegment.language,
          (currentSegment.endTime || 0) - (currentSegment.startTime || 0)
        );
      }
      return;
    }

    if (currentSegment && currentSegment.audioDataUri) {
      const audioEl = audioRef.current;

      if (audioEl.getAttribute('data-segment-id') !== currentSegment.start) {
        audioEl.onloadedmetadata = null;
        audioEl.onended = null;

        audioEl.onloadedmetadata = () => {
          const audioDuration = audioEl.duration;
          const segmentDuration = (currentSegment.endTime || 0) - (currentSegment.startTime || 0);
          let rate = 1.0;
          if (audioDuration > segmentDuration) {
            rate = Math.min(audioDuration / segmentDuration, 1.4);
          }
          audioEl.playbackRate = rate;
          try {
            audioEl.play().catch(e => console.error('Audio play failed', e));
          } catch (e) {
            console.error('Sync error', e);
          }
        };

        audioEl.src = currentSegment.audioDataUri;
        audioEl.setAttribute('data-segment-id', currentSegment.start);
      }
    }
  }, [currentTime, processedSegments, isPlaying]);

  if (!resource || !isOpen) return null;

  const videoId = getYouTubeId(resource.fileUrl);

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-5xl p-0 bg-black/95 border-zinc-800 shadow-2xl overflow-hidden">
        <DialogTitle className="sr-only">{resource.title}</DialogTitle>
        <DialogDescription className="sr-only">{resource.description}</DialogDescription>
        <div className="relative aspect-video w-full group">
          {videoId ? (
            <div className="flex items-center justify-center h-full text-white/50 bg-zinc-900">
              <p>Direct Video Uploads only for Live Sync.</p>
            </div>
          ) : (
            <video
              ref={videoRef}
              src={resource.fileUrl}
              controls
              autoPlay
              muted={voiceActive}
              onTimeUpdate={e => setCurrentTime(e.currentTarget.currentTime)}
              onPlay={() => setIsPlaying(true)}
              onPause={() => {
                setIsPlaying(false);
                stopSpeaking();
                spokenSegmentRef.current = null;
              }}
              className="w-full h-full object-contain bg-black"
            />
          )}

          <audio ref={audioRef} className="hidden" />
          {natural && <audio ref={dubRef} src={natural.url} preload="auto" className="hidden" />}

          {!videoId && (
            <VideoCheckpoints
              resource={{ id: resource.id, title: resource.title, subject: resource.subject }}
              videoRef={videoRef}
              currentTime={currentTime}
            />
          )}

          <div className="absolute top-0 left-0 right-0 p-4 bg-gradient-to-b from-black/80 to-transparent opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
            <h3 className="text-white font-medium tracking-tight drop-shadow-md">{resource.title}</h3>
          </div>

          {liveSegments && (
            <div className="absolute bottom-8 left-0 right-0 p-6 flex flex-col items-center text-center pointer-events-none transition-all">
              <div className="bg-black/70 backdrop-blur-md px-4 py-2 rounded-full mb-4 flex items-center gap-2 border border-white/10 shadow-xl">
                <div className="relative h-2.5 w-2.5">
                  <div className="absolute inset-0 bg-green-500 rounded-full animate-ping opacity-75"></div>
                  <div className="relative h-2.5 w-2.5 bg-green-500 rounded-full"></div>
                </div>
                <span className="text-green-400 text-xs font-bold tracking-wider uppercase">
                  {dubSegments ? 'Real-Time Sync' : `${view.language} · ${view.voiceOn ? 'voice + subtitles' : 'subtitles'}`}
                </span>
              </div>

              <div className="max-w-3xl">
                <p className="text-white/95 text-lg md:text-xl font-medium leading-relaxed drop-shadow-lg p-2 rounded bg-black/40 box-decoration-clone">
                  {processedSegments?.find(s => currentTime >= (s.startTime || 0) && currentTime < (s.endTime || 0))?.text || ''}
                </p>
              </div>
            </div>
          )}
        </div>
        {!videoId && !dubSegments && (
          <VideoLanguageBar
            language={view.language}
            onLanguage={view.setLanguage}
            status={view.status}
            message={view.message}
            voiceOn={view.voiceOn}
            onVoice={view.setVoiceOn}
            suggested={profile?.learningLanguage}
            voiceStatus={view.voiceStatus}
            natural={!!natural}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

export function CreateResourceDialog({
  isOpen,
  onClose,
  courseId,
  defaultSubject,
  courseLabel,
}: {
  isOpen: boolean;
  onClose: () => void;
  courseId: string;
  defaultSubject?: Subject;
  courseLabel?: string;
}) {
  const { user } = useUser();
  const firestore = useFirestore();
  const { toast } = useToast();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [transcript, setTranscript] = useState('');
  const [subject, setSubject] = useState<Subject | ''>(defaultSubject || '');
  const [language, setLanguage] = useState<Language | ''>('');
  const [file, setFile] = useState<File | null>(null);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  useEffect(() => {
    if (defaultSubject && !subject) setSubject(defaultSubject);
  }, [defaultSubject, subject]);

  const resetForm = () => {
    setTitle('');
    setDescription('');
    setTranscript('');
    setSubject(defaultSubject || '');
    setLanguage('');
    setFile(null);
    setUploadProgress(0);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      setFile(e.target.files[0]);
    }
  };

  const handleSubmit = async () => {
    if (!title || !description || !subject || !language || !file || !user || !firestore) {
      return;
    }

    setIsSubmitting(true);
    setUploadProgress(0);

    const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
    const uploadPreset = process.env.NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET;

    if (!cloudName || !uploadPreset) {
      console.error('Cloudinary env vars missing');
      toast({
        variant: 'destructive',
        title: 'Configuration Error',
        description: 'Cloudinary configuration is missing. Please check env variables.',
      });
      setIsSubmitting(false);
      return;
    }

    const formData = new FormData();
    formData.append('file', file);
    formData.append('upload_preset', uploadPreset);
    formData.append('folder', `resources/${user.uid}`);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', `https://api.cloudinary.com/v1_1/${cloudName}/video/upload`);

    xhr.upload.onprogress = event => {
      if (event.lengthComputable) {
        setUploadProgress((event.loaded / event.total) * 100);
      }
    };

    xhr.onload = async () => {
      if (xhr.status === 200) {
        const response = JSON.parse(xhr.responseText);
        const downloadURL = response.secure_url;

        try {
          await addDoc(collection(firestore, 'resources'), {
            title,
            description,
            transcript,
            subject,
            language,
            type: 'Video',
            fileUrl: downloadURL,
            uploaderId: user.uid,
            courseId,
            createdAt: serverTimestamp(),
          });

          toast({
            title: 'Upload Complete!',
            description: `"${title}" has been added to ${courseLabel || 'this course'}.`,
          });

          resetForm();
          onClose();
        } catch (error) {
          console.error('Firestore save failed:', error);
          toast({
            variant: 'destructive',
            title: 'Save Failed',
            description: 'Video uploaded but failed to save metadata. Please try again.',
          });
        } finally {
          setIsSubmitting(false);
          setUploadProgress(0);
        }
      } else {
        console.error('Cloudinary upload failed:', xhr.responseText);
        toast({
          variant: 'destructive',
          title: 'Upload Failed',
          description: 'Failed to upload video to Cloudinary. Please try again.',
        });
        setIsSubmitting(false);
        setUploadProgress(0);
      }
    };

    xhr.onerror = () => {
      console.error('Network error during upload');
      toast({
        variant: 'destructive',
        title: 'Network Error',
        description: 'A network error occurred during upload. Please check your connection.',
      });
      setIsSubmitting(false);
      setUploadProgress(0);
    };

    xhr.send(formData);
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={open => {
        if (!open) {
          resetForm();
          onClose();
        }
      }}
    >
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Upload Video Lesson{courseLabel ? ` · ${courseLabel}` : ''}</DialogTitle>
          <DialogDescription>
            Upload a video directly to this course so enrolled students can watch, translate, and listen.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-4 max-h-[70vh] overflow-y-auto pr-2">
          <div className="space-y-2">
            <Label htmlFor="res-title">Title</Label>
            <Input
              id="res-title"
              value={title}
              onChange={e => setTitle(e.target.value)}
              placeholder="e.g., Introduction to Thermodynamics"
              disabled={isSubmitting}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="res-desc">Description</Label>
            <Textarea
              id="res-desc"
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="A brief summary of the lesson."
              disabled={isSubmitting}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="res-transcript">Transcript (Optional)</Label>
            <Textarea
              id="res-transcript"
              value={transcript}
              onChange={e => setTranscript(e.target.value)}
              placeholder="Paste the full video transcript here for a more accurate AI summary."
              className="h-24"
              disabled={isSubmitting}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="res-subject">Subject</Label>
              <Select
                value={subject}
                onValueChange={value => setSubject(value as Subject)}
                disabled={isSubmitting}
              >
                <SelectTrigger id="res-subject">
                  <SelectValue placeholder="Select subject" />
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
            <div className="space-y-2">
              <Label htmlFor="res-language">Original Language</Label>
              <Select
                value={language}
                onValueChange={value => setLanguage(value as Language)}
                disabled={isSubmitting}
              >
                <SelectTrigger id="res-language">
                  <SelectValue placeholder="Select language" />
                </SelectTrigger>
                <SelectContent>
                  {languages.map(l => (
                    <SelectItem key={l} value={l}>
                      {l}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="res-file">Video File</Label>
            <Input
              id="res-file"
              type="file"
              accept="video/mp4,video/quicktime"
              onChange={handleFileChange}
              disabled={isSubmitting}
            />
          </div>
          {isSubmitting && (
            <div className="space-y-2 pt-2">
              <Label>Upload Progress</Label>
              <Progress value={uploadProgress} className="w-full" />
              <p className="text-sm text-muted-foreground text-center">
                {Math.round(uploadProgress)}% complete
              </p>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              resetForm();
              onClose();
            }}
            disabled={isSubmitting}
          >
            Cancel
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={isSubmitting || !title || !description || !subject || !language || !file}
          >
            {isSubmitting ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <UploadCloud className="mr-2 h-4 w-4" />
            )}
            {isSubmitting ? 'Uploading...' : 'Upload & Add Lesson'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AiTranslationEngine({
  resource,
  onPlayDubbed,
}: {
  resource: WithId<CourseResource>;
  onPlayDubbed: (segments: DubSegment[]) => void;
}) {
  const firestore = useFirestore();
  const [activeTab, setActiveTab] = useState('transcript');

  const [transLang, setTransLang] = useState('');
  const [isTransLoading, setIsTransLoading] = useState(false);
  const [transSegments, setTransSegments] = useState<DubSegment[] | null>(null);

  const [audioLang, setAudioLang] = useState('');
  const [isAudioLoading, setIsAudioLoading] = useState(false);
  const [audioSegments, setAudioSegments] = useState<DubSegment[] | null>(null);

  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
  }, [activeTab]);

  const handleGenerateTranscript = async () => {
    if (!transLang || !firestore) return;
    setIsTransLoading(true);
    setTransSegments(null);
    setError(null);

    const docRef = doc(firestore, 'resources', resource.id, 'transcripts', transLang);

    try {
      const snap = await getDoc(docRef);
      if (snap.exists() && snap.data().segments) {
        setTransSegments(snap.data().segments);
        setIsTransLoading(false);
        return;
      }

      const result = await callAi<GenerateTranscriptOutput>('transcript', {
        fileUrl: resource.fileUrl,
        targetLanguage: transLang,
      });

      const segments = result.segments || [];
      setTransSegments(segments);

      await setDocumentNonBlocking(docRef, {
        language: transLang,
        segments,
        createdAt: serverTimestamp(),
      });
    } catch (e: any) {
      console.error('Transcript gen failed:', e);
      setError('Failed to generate transcript. Please try again.');
    } finally {
      setIsTransLoading(false);
    }
  };

  const handleGenerateAudio = async () => {
    if (!audioLang || !firestore) return;
    setIsAudioLoading(true);
    setAudioSegments(null);
    setError(null);

    const dubRef = doc(firestore, 'resources', resource.id, 'dubbings', audioLang);

    try {
      const snap = await getDoc(dubRef);
      if (snap.exists() && snap.data().segments) {
        setAudioSegments(snap.data().segments);
        setIsAudioLoading(false);
        return;
      }

      const transRef = doc(firestore, 'resources', resource.id, 'transcripts', audioLang);
      const transSnap = await getDoc(transRef);
      let sourceSegments: DubSegment[] = [];

      if (transSnap.exists() && transSnap.data().segments) {
        sourceSegments = transSnap.data().segments;
      } else {
        throw new Error('No timestamped transcript found for this language. Please generate a transcript first.');
      }

      if (TTS_MODE === 'browser') {
        if (!isBrowserTtsSupported()) {
          throw new Error('This browser cannot speak. Use Chrome or an Android phone for dubbed playback.');
        }
        setAudioSegments(sourceSegments.map(s => ({ ...s, language: audioLang })));
        if (!(await hasVoiceFor(audioLang))) {
          setError(`No ${audioLang} voice on this device, so a default voice will read it. Chrome or Android has the best Indian-language voices.`);
        }
        return;
      }

      const response = await fetch('/api/generate-audio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ segments: sourceSegments, language: audioLang }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Failed to generate audio');
      }

      const result = await response.json();
      const dubbedSegments = result.segments;
      setAudioSegments(dubbedSegments);

      await setDocumentNonBlocking(dubRef, {
        language: audioLang,
        segments: dubbedSegments,
        createdAt: serverTimestamp(),
      });
    } catch (e: any) {
      console.error('Audio gen failed:', e);
      setError(e.message || 'Failed to generate audio.');
    } finally {
      setIsAudioLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
          AI Studio Control
        </Label>
        {error && <span className="text-xs text-destructive font-medium bg-destructive/10 px-2 py-0.5 rounded">{error}</span>}
      </div>

      <Tabs defaultValue="transcript" value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className="grid w-full grid-cols-2 bg-background/50 p-1 border rounded-lg">
          <TabsTrigger value="transcript" className="rounded-md data-[state=active]:bg-primary data-[state=active]:text-primary-foreground transition-all">
            Transcript
          </TabsTrigger>
          <TabsTrigger value="audio" className="rounded-md data-[state=active]:bg-primary data-[state=active]:text-primary-foreground transition-all">
            Audio Dub
          </TabsTrigger>
        </TabsList>

        <TabsContent value="transcript" className="space-y-4 mt-4">
          <div className="flex items-center gap-3">
            <Select value={transLang} onValueChange={setTransLang} disabled={isTransLoading}>
              <SelectTrigger className="flex-1 h-10 bg-background">
                <SelectValue placeholder="Target Language" />
              </SelectTrigger>
              <SelectContent>
                {languages.map(l => (
                  <SelectItem key={l} value={l}>
                    {l}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button size="sm" onClick={handleGenerateTranscript} disabled={!transLang || isTransLoading} className="h-10 px-6 font-semibold">
              {isTransLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Generate'}
            </Button>
          </div>

          {transSegments && (
            <div className="rounded-lg border bg-zinc-950 p-4 h-56 overflow-y-auto space-y-1 font-mono text-sm">
              {transSegments.map((s, i) => (
                <div key={i} className="grid grid-cols-[60px_1fr] gap-3 text-zinc-400 border-b border-zinc-900/50 pb-1 mb-1 last:border-0">
                  <span className="text-zinc-600 text-xs pt-0.5">{s.start}</span>
                  <span className="leading-relaxed">{s.text}</span>
                </div>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="audio" className="space-y-4 mt-4">
          <div className="flex items-center gap-3">
            <Select value={audioLang} onValueChange={setAudioLang} disabled={isAudioLoading}>
              <SelectTrigger className="flex-1 h-10 bg-background">
                <SelectValue placeholder="Dub Language" />
              </SelectTrigger>
              <SelectContent>
                {languages.map(l => (
                  <SelectItem key={l} value={l}>
                    {l}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button size="sm" onClick={handleGenerateAudio} disabled={!audioLang || isAudioLoading} className="h-10 px-6 font-semibold">
              {isAudioLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Generate Dub'}
            </Button>
          </div>

          {audioSegments && (
            <div className="space-y-4 pt-2">
              <div className="rounded-lg border bg-emerald-50/50 dark:bg-emerald-950/20 border-emerald-100 dark:border-emerald-900 p-4 text-center">
                <div className="bg-emerald-100 dark:bg-emerald-900/50 w-12 h-12 rounded-full flex items-center justify-center mx-auto mb-3">
                  <Sparkles className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
                </div>
                <h4 className="text-base font-semibold text-emerald-800 dark:text-emerald-300">Sync Complete</h4>
                <p className="text-sm text-emerald-600 dark:text-emerald-400/80 mb-1">
                  {audioSegments.length} {audioSegments[0]?.audioDataUri ? 'audio segments generated.' : 'segments ready, read aloud by your device voice (free).'}
                </p>
              </div>
              <Button className="w-full h-12 text-base font-medium" onClick={() => onPlayDubbed(audioSegments)}>
                <PlayCircle className="h-5 w-5 mr-2" /> Play Synced Video
              </Button>
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

export function CourseResourceCard({
  resource,
  isTeacher,
  firestore,
  onPlay,
  onPlayDubbed,
}: {
  resource: WithId<CourseResource>;
  isTeacher: boolean;
  firestore: any;
  onPlay: (resource: WithId<CourseResource>) => void;
  onPlayDubbed: (resource: WithId<CourseResource>, segments: DubSegment[]) => void;
}) {
  const [isDeleting, setIsDeleting] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [showAiStudio, setShowAiStudio] = useState(false);

  const SubjectIcon = subjectIconMap[resource.subject] || BookOpen;
  const TypeIcon = resourceTypeIconMap[resource.type] || BookOpen;

  const videoId = getYouTubeId(resource.fileUrl);
  const thumbnailUrl = videoId ? `https://img.youtube.com/vi/${videoId}/hqdefault.jpg` : null;

  const handleDelete = async () => {
    if (!firestore) return;
    setIsDeleting(true);
    try {
      await deleteDocumentNonBlocking(doc(firestore, 'resources', resource.id));
    } catch (error) {
      console.error('Failed to delete resource:', error);
    } finally {
      setIsDeleting(false);
      setIsDeleteDialogOpen(false);
    }
  };

  const handleCardClick = () => {
    if (resource.type === 'Video') {
      onPlay(resource);
      return;
    }
    window.open(resource.fileUrl, '_blank', 'noopener,noreferrer');
  };

  return (
    <>
      <div
        className={`group relative flex flex-col bg-card rounded-xl border border-border/50 hover:border-primary/50 shadow-sm hover:shadow-xl transition-all duration-300 overflow-hidden ${showAiStudio ? 'ring-2 ring-primary/20' : ''}`}
      >
        <div onClick={handleCardClick} className="relative aspect-video w-full overflow-hidden cursor-pointer">
          {thumbnailUrl ? (
            <>
              <Image
                src={thumbnailUrl}
                alt={resource.title}
                fill
                sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw"
                className="object-cover transition-transform duration-500 group-hover:scale-105"
              />
              <div className="absolute inset-0 bg-black/10 group-hover:bg-black/30 transition-colors" />
            </>
          ) : (
            <div className="flex items-center justify-center h-full bg-gradient-to-br from-indigo-500/10 via-purple-500/10 to-pink-500/10">
              <TypeIcon className="h-12 w-12 text-primary/60 group-hover:text-primary transition-colors" />
            </div>
          )}
          <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-300">
            <div className="bg-white/90 backdrop-blur rounded-full p-3 shadow-lg">
              <PlayCircle className="h-8 w-8 text-primary" />
            </div>
          </div>

          <div className="absolute top-3 right-3 flex gap-2">
            <Badge variant="secondary" className="backdrop-blur-md bg-black/60 text-white border border-white/10 gap-1">
              <SubjectIcon className="h-3 w-3" />
              {resource.subject}
            </Badge>
          </div>
        </div>

        <div className="p-5 flex flex-col flex-grow bg-card">
          <div className="space-y-1 mb-2">
            <h3
              onClick={handleCardClick}
              className="font-semibold text-lg leading-tight cursor-pointer hover:text-primary transition-colors line-clamp-1"
            >
              {resource.title}
            </h3>
            <p className="text-xs text-muted-foreground flex items-center gap-1">
              <TypeIcon className="h-3 w-3" />
              {resource.type} • {resource.language || 'English'}
            </p>
          </div>

          <p className="text-sm text-muted-foreground line-clamp-2 mb-4 min-h-[2.5rem]">{resource.description}</p>

          <div className="mt-auto flex flex-wrap items-center gap-1 pt-2 border-t border-border/50">
            <Button size="sm" className="gap-1.5" onClick={handleCardClick}>
              <PlayCircle className="h-3.5 w-3.5" /> Watch
            </Button>

            <Button
              variant={showAiStudio ? 'default' : 'outline'}
              size="sm"
              className="gap-1.5"
              onClick={e => {
                e.stopPropagation();
                setShowAiStudio(!showAiStudio);
              }}
            >
              <Sparkles className="h-3.5 w-3.5" />
              {showAiStudio ? 'Close Studio' : 'AI Studio'}
            </Button>

            {!isTeacher && (
              <ExplainMyWayButton
                concept={`${resource.title}: ${resource.description}`}
                label="My way"
                variant="ghost"
              />
            )}

            {isTeacher && <MakeBytesButton resource={resource} />}

            {isTeacher && (
              <Button
                size="icon"
                variant="ghost"
                className="ml-auto h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                onClick={e => {
                  e.stopPropagation();
                  setIsDeleteDialogOpen(true);
                }}
                disabled={isDeleting}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>

        <div
          className={`overflow-hidden transition-all duration-300 ease-in-out bg-muted/30 border-t ${
            showAiStudio ? 'max-h-[500px] opacity-100' : 'max-h-0 opacity-0'
          }`}
        >
          <div className="p-4 pt-2">
            <AiTranslationEngine resource={resource} onPlayDubbed={segments => onPlayDubbed(resource, segments)} />
          </div>
        </div>
      </div>

      <AlertDialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Lesson?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete "{resource.title}" and all associated AI generated content.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} disabled={isDeleting} className="bg-destructive hover:bg-destructive/90">
              {isDeleting ? <Loader2 className="animate-spin" /> : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
