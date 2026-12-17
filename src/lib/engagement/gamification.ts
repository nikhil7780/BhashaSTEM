// Gamification core: one place that awards XP, keeps streaks (with freezes),
// tracks weekly XP for leagues, counts daily activity for quests, and
// schedules spaced reviews. Pure helpers are exported for unit testing.

import {
  Firestore,
  doc,
  runTransaction,
  setDoc,
  increment,
  serverTimestamp,
  getDoc,
} from 'firebase/firestore';
import type { UserProfile } from './profile';

// ---------- Dates ----------

function pad(n: number) {
  return n.toString().padStart(2, '0');
}

/** Local calendar day as YYYY-MM-DD. */
export function dayKey(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function addDays(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() + days);
  return dayKey(date);
}

export function daysBetween(fromKey: string, toKey: string): number {
  const [y1, m1, d1] = fromKey.split('-').map(Number);
  const [y2, m2, d2] = toKey.split('-').map(Number);
  const a = Date.UTC(y1, m1 - 1, d1);
  const b = Date.UTC(y2, m2 - 1, d2);
  return Math.round((b - a) / 86_400_000);
}

/** ISO-8601 week key, e.g. "2026-W51". */
export function weekKey(d: Date = new Date()): string {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((date.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${pad(week)}`;
}

// ---------- Streaks ----------

export const MAX_FREEZES = 2;

export interface StreakState {
  streak: number;
  longestStreak: number;
  lastActiveDate?: string;
  streakFreezes: number;
  freezeWeek?: string;
}

export interface StreakResult extends StreakState {
  freezesUsed: number;
  streakLost: boolean;
  extended: boolean;
}

/**
 * Applies today's activity to a streak. One free freeze is granted per week
 * (up to MAX_FREEZES); missed days are covered by freezes when available.
 */
export function applyStreak(prev: Partial<StreakState>, today: string, thisWeek: string): StreakResult {
  let streak = prev.streak ?? 0;
  let longestStreak = prev.longestStreak ?? 0;
  let freezes = prev.streakFreezes ?? 0;
  let freezeWeek = prev.freezeWeek;
  let freezesUsed = 0;
  let streakLost = false;
  let extended = false;

  if (freezeWeek !== thisWeek) {
    freezes = Math.min(MAX_FREEZES, freezes + 1);
    freezeWeek = thisWeek;
  }

  const last = prev.lastActiveDate;
  if (!last) {
    streak = 1;
    extended = true;
  } else {
    const gap = daysBetween(last, today);
    if (gap <= 0) {
      // Already active today: nothing changes.
    } else if (gap === 1) {
      streak += 1;
      extended = true;
    } else {
      const missed = gap - 1;
      if (missed <= freezes) {
        freezes -= missed;
        freezesUsed = missed;
        streak += 1;
        extended = true;
      } else {
        streakLost = streak > 0;
        streak = 1;
        extended = true;
      }
    }
  }

  longestStreak = Math.max(longestStreak, streak);
  return {
    streak,
    longestStreak,
    lastActiveDate: today,
    streakFreezes: freezes,
    freezeWeek,
    freezesUsed,
    streakLost,
    extended,
  };
}

/** The streak as it should be displayed today (0 if it has lapsed beyond freezes). */
export function displayStreak(profile?: Partial<UserProfile> | null, today = dayKey()): number {
  if (!profile?.lastActiveDate || !profile.streak) return 0;
  const gap = daysBetween(profile.lastActiveDate, today);
  if (gap <= 1) return profile.streak;
  return gap - 1 <= (profile.streakFreezes ?? 0) ? profile.streak : 0;
}

// ---------- Leagues ----------

export const LEAGUE_TIERS = [
  { name: 'Bronze', min: 0, color: 'from-amber-700 to-amber-500' },
  { name: 'Silver', min: 200, color: 'from-slate-400 to-slate-200' },
  { name: 'Gold', min: 600, color: 'from-yellow-500 to-amber-300' },
  { name: 'Platinum', min: 1500, color: 'from-cyan-500 to-teal-300' },
  { name: 'Diamond', min: 3000, color: 'from-violet-600 to-fuchsia-400' },
] as const;

export function leagueFor(totalXp: number) {
  let tier: (typeof LEAGUE_TIERS)[number] = LEAGUE_TIERS[0];
  for (const t of LEAGUE_TIERS) if (totalXp >= t.min) tier = t;
  return tier;
}

export function currentWeeklyXp(profile?: Partial<UserProfile> | null, thisWeek = weekKey()): number {
  return profile?.weekKey === thisWeek ? profile.weeklyXp ?? 0 : 0;
}

// ---------- Activities & quests ----------

export type ActivityKind =
  | 'byte'
  | 'review'
  | 'quiz'
  | 'analogy'
  | 'qa-answer'
  | 'qa-ask'
  | 'event-apply'
  | 'mentor-booking'
  | 'focus'
  | 'quest';

/** Counts a kind towards learning (and therefore the streak/daily goal). */
const LEARNING_KINDS: ActivityKind[] = ['byte', 'review', 'quiz', 'analogy', 'focus'];

export interface QuestDef {
  id: string;
  label: string;
  kind: ActivityKind;
  target: number;
  xp: number;
}

export const QUEST_POOL: QuestDef[] = [
  { id: 'bytes-3', label: 'Finish 3 Bytes', kind: 'byte', target: 3, xp: 15 },
  { id: 'bytes-5', label: 'Finish 5 Bytes', kind: 'byte', target: 5, xp: 25 },
  { id: 'review-2', label: 'Clear 2 reviews', kind: 'review', target: 2, xp: 15 },
  { id: 'analogy-1', label: 'Use "Explain it my way" once', kind: 'analogy', target: 1, xp: 10 },
  { id: 'analogy-2', label: 'Explain 2 concepts your way', kind: 'analogy', target: 2, xp: 15 },
  { id: 'quiz-1', label: 'Complete a quiz', kind: 'quiz', target: 1, xp: 20 },
  { id: 'focus-1', label: 'Do one 15-minute focus session', kind: 'focus', target: 1, xp: 15 },
  { id: 'qa-answer-1', label: "Answer someone's question in Ask a Senior", kind: 'qa-answer', target: 1, xp: 20 },
  { id: 'qa-ask-1', label: 'Ask a senior a question', kind: 'qa-ask', target: 1, xp: 10 },
];

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Three quests per day, the same for everyone on that day, varied in kind. */
export function dailyQuests(today: string = dayKey()): QuestDef[] {
  const sorted = [...QUEST_POOL].sort(
    (a, b) => hashString(today + a.id) - hashString(today + b.id)
  );
  const picked: QuestDef[] = [];
  const kinds = new Set<string>();
  for (const q of sorted) {
    if (kinds.has(q.kind)) continue;
    picked.push(q);
    kinds.add(q.kind);
    if (picked.length === 3) break;
  }
  return picked;
}

export interface DailyStats {
  counts?: Partial<Record<ActivityKind, number>>;
  xp?: number;
  claimed?: Record<string, boolean>;
}

export const DAILY_GOAL = { label: 'Finish 1 Byte or quiz', kinds: ['byte', 'review', 'quiz'] as ActivityKind[] };

export function dailyGoalMet(stats?: DailyStats | null): boolean {
  if (!stats?.counts) return false;
  return DAILY_GOAL.kinds.some(k => (stats.counts?.[k] ?? 0) > 0);
}

/** Per-write XP ceiling, mirrored in firestore.rules. */
export const MAX_XP_PER_AWARD = 300;

export interface ActivityResult {
  xp: number;
  streak: number;
  streakExtended: boolean;
  freezesUsed: number;
  streakLost: boolean;
}

/**
 * Records an activity for the signed-in user: XP, weekly XP, streak, daily
 * counters and squad progress. Safe to call without awaiting.
 */
export async function recordActivity(
  firestore: Firestore,
  uid: string,
  kind: ActivityKind,
  xp: number
): Promise<ActivityResult | null> {
  const award = Math.max(0, Math.min(MAX_XP_PER_AWARD, Math.round(xp)));
  const today = dayKey();
  const thisWeek = weekKey();
  const userRef = doc(firestore, 'users', uid);
  const dailyRef = doc(firestore, 'users', uid, 'daily', today);
  const isLearning = LEARNING_KINDS.includes(kind);

  try {
    const result = await runTransaction(firestore, async tx => {
      const snap = await tx.get(userRef);
      const profile = (snap.data() || {}) as Partial<UserProfile> & { bestWeeklyXp?: number };

      const update: Record<string, unknown> = {
        totalXp: increment(award),
      };

      const weekly = (profile.weekKey === thisWeek ? profile.weeklyXp ?? 0 : 0) + award;
      update.weeklyXp = weekly;
      update.weekKey = thisWeek;
      if (weekly > (profile.bestWeeklyXp ?? 0)) update.bestWeeklyXp = weekly;

      let streakInfo = {
        streak: profile.streak ?? 0,
        extended: false,
        freezesUsed: 0,
        streakLost: false,
      };
      if (isLearning) {
        const s = applyStreak(profile, today, thisWeek);
        update.streak = s.streak;
        update.longestStreak = s.longestStreak;
        update.lastActiveDate = s.lastActiveDate;
        update.streakFreezes = s.streakFreezes;
        update.freezeWeek = s.freezeWeek;
        streakInfo = { streak: s.streak, extended: s.extended, freezesUsed: s.freezesUsed, streakLost: s.streakLost };
      }

      tx.set(userRef, update, { merge: true });
      tx.set(
        dailyRef,
        { counts: { [kind]: increment(1) }, xp: increment(award), updatedAt: serverTimestamp() },
        { merge: true }
      );

      return { profile, streakInfo };
    });

    // Squad progress counts learning activities towards the shared weekly goal.
    if (isLearning && result.profile.squadId) {
      setDoc(
        doc(firestore, 'squads', result.profile.squadId),
        { progress: { [thisWeek]: increment(1) } },
        { merge: true }
      ).catch(e => console.warn('Squad progress update failed', e));
    }

    return {
      xp: award,
      streak: result.streakInfo.streak,
      streakExtended: result.streakInfo.extended,
      freezesUsed: result.streakInfo.freezesUsed,
      streakLost: result.streakInfo.streakLost,
    };
  } catch (e) {
    console.error('recordActivity failed', e);
    return null;
  }
}

/** Claims a finished daily quest's reward once. */
export async function claimQuest(firestore: Firestore, uid: string, quest: QuestDef): Promise<boolean> {
  const today = dayKey();
  const dailyRef = doc(firestore, 'users', uid, 'daily', today);
  const snap = await getDoc(dailyRef);
  const stats = (snap.data() || {}) as DailyStats;
  if (stats.claimed?.[quest.id]) return false;
  if ((stats.counts?.[quest.kind] ?? 0) < quest.target) return false;
  await setDoc(dailyRef, { claimed: { [quest.id]: true } }, { merge: true });
  await recordActivity(firestore, uid, 'quest', quest.xp);
  return true;
}

// ---------- Spaced review ----------

export const REVIEW_INTERVALS = [1, 3, 7];

export interface ReviewState {
  byteId: string;
  subject?: string;
  topic?: string;
  stage: number;
  correctStreak: number;
  attempts: number;
  correct: number;
  dueAt: string; // YYYY-MM-DD
  retired: boolean;
}

/**
 * Next review state after answering. A miss comes back tomorrow; a correct
 * answer moves to the next gap (1, 3, 7 days); two correct in a row retires it.
 */
export function nextReview(
  prev: Partial<ReviewState> | undefined,
  wasCorrect: boolean,
  today: string,
  base: { byteId: string; subject?: string; topic?: string }
): ReviewState {
  const attempts = (prev?.attempts ?? 0) + 1;
  const correct = (prev?.correct ?? 0) + (wasCorrect ? 1 : 0);
  if (!wasCorrect) {
    return { ...base, stage: 0, correctStreak: 0, attempts, correct, dueAt: addDays(today, REVIEW_INTERVALS[0]), retired: false };
  }
  const correctStreak = (prev?.correctStreak ?? 0) + 1;
  const stage = prev ? Math.min((prev.stage ?? 0) + 1, REVIEW_INTERVALS.length - 1) : 1;
  return {
    ...base,
    stage,
    correctStreak,
    attempts,
    correct,
    dueAt: addDays(today, REVIEW_INTERVALS[stage]),
    retired: correctStreak >= 2,
  };
}

/** A topic counts as mastered at 80%+ accuracy over at least 2 attempts. */
export function topicMastery(reviews: Pick<ReviewState, 'attempts' | 'correct'>[]): number {
  const attempts = reviews.reduce((a, r) => a + r.attempts, 0);
  const correct = reviews.reduce((a, r) => a + r.correct, 0);
  return attempts === 0 ? 0 : correct / attempts;
}
