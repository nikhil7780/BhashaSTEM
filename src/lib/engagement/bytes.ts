// Bytes: short-form lessons (video clips cut from library videos, or swipeable
// card stacks), each ending with one recall question.

import type { ByteQuestion } from '@/ai/flows/generate-byte-content';

export type ByteType = 'clip' | 'cards';

export interface ByteCard {
  heading: string;
  body: string;
  emoji?: string;
}

export interface Byte {
  id: string;
  type: ByteType;
  title: string;
  subject: string;
  topic: string;
  language: string;
  question: ByteQuestion;
  // clips
  resourceId?: string;
  videoUrl?: string;
  start?: number; // seconds
  end?: number; // seconds
  transcript?: string;
  // cards
  cards?: ByteCard[];
  createdBy: string;
  createdAt?: { seconds: number; nanoseconds: number };
}

export const DAILY_BYTE_LIMIT = 10;
export const BYTE_XP_CORRECT = 10;
export const BYTE_XP_ATTEMPT = 3;

export interface TimedSegment {
  start: number;
  end: number;
  text: string;
}

/**
 * Groups transcript segments into self-contained clips of 30-90 seconds,
 * breaking at segment boundaries.
 */
export function groupIntoClips(segments: TimedSegment[], maxClips = 5): TimedSegment[] {
  const clips: TimedSegment[] = [];
  let current: TimedSegment | null = null;
  for (const s of segments) {
    if (s.end <= s.start) continue;
    if (!current) {
      current = { ...s };
      continue;
    }
    const wouldBe = s.end - current.start;
    const len = current.end - current.start;
    if (len >= 45 || (len >= 30 && wouldBe > 90)) {
      clips.push(current);
      if (clips.length >= maxClips) return clips;
      current = { ...s };
    } else {
      current = { start: current.start, end: s.end, text: `${current.text} ${s.text}` };
    }
  }
  if (current && current.end - current.start >= 20 && clips.length < maxClips) clips.push(current);
  return clips;
}
