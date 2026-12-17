'use client';

import { useEffect, useState } from 'react';
import { Timer, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useFirestore, useUser } from '@/firebase';
import { useToast } from '@/hooks/use-toast';
import { recordActivity } from '@/lib/engagement/gamification';

const STORAGE_KEY = 'focusSession';
const OPTIONS = [15, 25];

function fmt(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;
}

/**
 * Short focus sessions (pomodoro-style). Survives navigation and reloads,
 * ends with a one-line recap prompt (self-explanation) and awards XP.
 */
export function FocusTimer() {
  const firestore = useFirestore();
  const { user } = useUser();
  const { toast } = useToast();
  const [session, setSession] = useState<{ endAt: number; minutes: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [recapOpen, setRecapOpen] = useState(false);
  const [recap, setRecap] = useState('');
  const [lastMinutes, setLastMinutes] = useState(15);

  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      try {
        setSession(JSON.parse(saved));
      } catch {
        localStorage.removeItem(STORAGE_KEY);
      }
    }
  }, []);

  useEffect(() => {
    if (!session) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [session]);

  useEffect(() => {
    if (session && now >= session.endAt) {
      setLastMinutes(session.minutes);
      setSession(null);
      localStorage.removeItem(STORAGE_KEY);
      setRecapOpen(true);
      if (firestore && user) recordActivity(firestore, user.uid, 'focus', session.minutes);
      if (typeof document !== 'undefined') document.title = 'BhashaSTEM';
    } else if (session && typeof document !== 'undefined') {
      document.title = `${fmt(session.endAt - now)} · Focus`;
    }
  }, [now, session, firestore, user]);

  const start = (minutes: number) => {
    const s = { endAt: Date.now() + minutes * 60_000, minutes };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
    setSession(s);
    setNow(Date.now());
  };

  const stop = () => {
    localStorage.removeItem(STORAGE_KEY);
    setSession(null);
    document.title = 'BhashaSTEM';
  };

  return (
    <>
      <Popover>
        <PopoverTrigger asChild>
          <Button variant={session ? 'default' : 'ghost'} size="sm" className="gap-1.5 font-mono">
            <Timer className="h-4 w-4" />
            {session ? fmt(session.endAt - now) : <span className="hidden font-sans sm:inline">Focus</span>}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-64 space-y-3">
          {session ? (
            <>
              <p className="text-sm font-medium">Focus session running</p>
              <p className="font-mono text-3xl">{fmt(session.endAt - now)}</p>
              <p className="text-xs text-muted-foreground">Phone face down, one tab open. You've got this.</p>
              <Button variant="outline" size="sm" className="w-full gap-1" onClick={stop}>
                <X className="h-4 w-4" /> End early
              </Button>
            </>
          ) : (
            <>
              <p className="text-sm font-medium">Start a focus session</p>
              <p className="text-xs text-muted-foreground">Short, distraction-free blocks with a quick recap at the end. Earns XP and counts for your streak.</p>
              <div className="grid grid-cols-2 gap-2">
                {OPTIONS.map(m => (
                  <Button key={m} variant="outline" onClick={() => start(m)}>
                    {m} min
                  </Button>
                ))}
              </div>
            </>
          )}
        </PopoverContent>
      </Popover>

      <Dialog open={recapOpen} onOpenChange={setRecapOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Nice focus! +{lastMinutes} XP</DialogTitle>
            <DialogDescription>In one line: what's the most important thing you learned? Saying it in your own words helps it stick.</DialogDescription>
          </DialogHeader>
          <Textarea value={recap} onChange={e => setRecap(e.target.value)} placeholder="e.g. Current splits across parallel resistors..." />
          <DialogFooter>
            <Button
              onClick={() => {
                setRecapOpen(false);
                if (recap.trim()) toast({ title: 'Recap saved in your head 🧠', description: 'Take a 5-minute break.' });
                setRecap('');
              }}
            >
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
