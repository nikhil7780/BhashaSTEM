// People matching: similar interests (to make friends / study buddies) and
// complementary skills (to build teams). Interests are only used when the
// other person chose to show them on their profile.

import { coverageOf } from './team-matching';

const norm = (s: string) => s.trim().toLowerCase();

export interface MatchPerson {
  id: string;
  name: string;
  userType?: string;
  year?: number;
  branch?: string;
  skills?: string[];
  interests?: string[];
  showInterestsOnProfile?: boolean;
}

/** Interests visible for matching (own interests always; others only if public). */
export function visibleInterests(p: MatchPerson, isMe = false): string[] {
  return isMe || p.showInterestsOnProfile ? p.interests ?? [] : [];
}

export function sharedOf(a: string[] = [], b: string[] = []): string[] {
  const B = new Set(b.map(norm));
  return a.filter(x => B.has(norm(x)));
}

export interface InterestMatch {
  person: MatchPerson;
  shared: string[];
  score: number; // 0..1
  reasons: string[];
}

/** Ranks people by shared interests, with small boosts for same year and branch. */
export function interestMatches(me: MatchPerson, others: MatchPerson[]): InterestMatch[] {
  const mine = visibleInterests(me, true);
  return others
    .filter(o => o.id !== me.id)
    .map(o => {
      const theirs = visibleInterests(o);
      const shared = sharedOf(mine, theirs);
      const union = new Set([...mine, ...theirs].map(norm)).size || 1;
      const reasons: string[] = [];
      let score = shared.length / union;
      if (shared.length) reasons.push(`${shared.length} shared interest${shared.length > 1 ? 's' : ''}`);
      if (me.year && o.year === me.year) {
        score += 0.1;
        reasons.push(`also year ${o.year}`);
      }
      if (me.branch && o.branch === me.branch) {
        score += 0.08;
        reasons.push(`same branch`);
      }
      return { person: o, shared, score: Math.min(1, score), reasons };
    })
    .filter(m => m.shared.length > 0)
    .sort((a, b) => b.score - a.score || b.shared.length - a.shared.length);
}

export interface SkillMatch {
  person: MatchPerson;
  /** Their skills that you don't have. */
  brings: string[];
  /** Required skills they add to a team with you (events only). */
  fillsGaps: string[];
  shared: string[];
  score: number;
}

/**
 * Ranks people whose skills complement yours. With `requiredSkills` (an
 * event), people who cover the event's skills you lack rank highest.
 */
export function skillMatches(me: MatchPerson, others: MatchPerson[], requiredSkills: string[] = []): SkillMatch[] {
  const mySkills = new Set((me.skills ?? []).map(norm));
  const myCoverage = coverageOf([{ uid: me.id, name: me.name, skills: me.skills ?? [] }], requiredSkills);
  const myInterests = visibleInterests(me, true);
  return others
    .filter(o => o.id !== me.id)
    .map(o => {
      const brings = (o.skills ?? []).filter(s => !mySkills.has(norm(s)));
      const fillsGaps = myCoverage.missing.filter(m => (o.skills ?? []).some(s => norm(s) === norm(m)));
      const shared = sharedOf(myInterests, visibleInterests(o));
      const gapScore = requiredSkills.length ? fillsGaps.length / Math.max(1, myCoverage.missing.length || requiredSkills.length) : 0;
      const breadth = Math.min(1, brings.length / 4);
      const seniorBonus = (o.year ?? 0) >= 3 && (me.year ?? 0) <= 2 ? 0.1 : 0;
      const score = (requiredSkills.length ? 0.6 * gapScore + 0.2 * breadth : 0.8 * breadth) + 0.1 * Math.min(1, shared.length / 2) + seniorBonus;
      return { person: o, brings, fillsGaps, shared, score };
    })
    .filter(m => m.brings.length > 0)
    .sort((a, b) => b.score - a.score);
}
