// Skill-matched team formation for events and hackathons.
// Greedy, deterministic and explainable: good enough at college scale.

export interface Candidate {
  uid: string;
  name: string;
  skills: string[];
  year?: number;
  availability?: string[]; // e.g. ['weekday-evenings', 'weekends']
}

export interface EventNeeds {
  requiredSkills: string[];
  minSize: number;
  maxSize: number;
}

export interface TeamSuggestion {
  memberIds: string[];
  score: number;
  coverage: number; // 0..1 share of required skills covered
  coveredSkills: string[];
  missingSkills: string[];
}

const norm = (s: string) => s.trim().toLowerCase();

function jaccard(a: string[], b: string[]): number {
  if (!a.length && !b.length) return 0;
  const A = new Set(a.map(norm));
  const B = new Set(b.map(norm));
  let inter = 0;
  A.forEach(x => {
    if (B.has(x)) inter++;
  });
  return inter / (A.size + B.size - inter);
}

export function coverageOf(members: Candidate[], required: string[]) {
  const req = required.map(norm);
  const have = new Set(members.flatMap(m => m.skills.map(norm)));
  const covered = required.filter((_, i) => have.has(req[i]));
  const missing = required.filter((_, i) => !have.has(req[i]));
  return { coverage: required.length ? covered.length / required.length : 1, covered, missing };
}

/**
 * Team score (higher is better):
 *  + 0.55 × coverage of the event's required skills
 *  + 0.20 × complementarity (1 − mean pairwise skill overlap)
 *  + 0.15 × year mix bonus (a 3rd/4th year with juniors)
 *  + 0.10 × availability overlap shared by every member
 */
export function scoreTeam(members: Candidate[], needs: EventNeeds): number {
  if (!members.length) return 0;
  const { coverage } = coverageOf(members, needs.requiredSkills);

  let overlapSum = 0;
  let pairs = 0;
  for (let i = 0; i < members.length; i++) {
    for (let j = i + 1; j < members.length; j++) {
      overlapSum += jaccard(members[i].skills, members[j].skills);
      pairs++;
    }
  }
  const complementarity = pairs ? 1 - overlapSum / pairs : 1;

  const years = members.map(m => m.year ?? 0).filter(Boolean);
  const hasSenior = years.some(y => y >= 3);
  const hasJunior = years.some(y => y <= 2);
  const yearMix = hasSenior && hasJunior ? 1 : hasSenior ? 0.5 : 0;

  const slotSets = members.map(m => new Set(m.availability ?? []));
  const allSlots = Array.from(new Set(members.flatMap(m => m.availability ?? [])));
  const shared = allSlots.filter(s => slotSets.every(set => set.has(s)));
  const availability = members.every(m => !m.availability?.length) ? 0.5 : shared.length > 0 ? 1 : 0;

  return 0.55 * coverage + 0.2 * complementarity + 0.15 * yearMix + 0.1 * availability;
}

/**
 * Forms teams greedily: seed each team with the candidate covering the most
 * still-needed skills, then add whoever raises the team score most, until the
 * team is full or nobody improves it beyond the minimum size. Everyone ends
 * up on at most one team; leftovers below minSize are merged into the
 * weakest teams that still have room.
 */
export function formTeams(candidates: Candidate[], needs: EventNeeds): TeamSuggestion[] {
  const minSize = Math.max(1, needs.minSize);
  const maxSize = Math.max(minSize, needs.maxSize);
  const pool = [...candidates].sort((a, b) => a.uid.localeCompare(b.uid));
  const teams: Candidate[][] = [];

  while (pool.length >= minSize) {
    // Seed: the person covering the most required skills (ties: most skills).
    pool.sort((a, b) => {
      const ca = coverageOf([a], needs.requiredSkills).coverage;
      const cb = coverageOf([b], needs.requiredSkills).coverage;
      return cb - ca || b.skills.length - a.skills.length || a.uid.localeCompare(b.uid);
    });
    const team: Candidate[] = [pool.shift()!];

    while (team.length < maxSize && pool.length) {
      const current = scoreTeam(team, needs);
      let bestIdx = -1;
      let bestScore = -Infinity;
      pool.forEach((c, idx) => {
        const s = scoreTeam([...team, c], needs);
        if (s > bestScore) {
          bestScore = s;
          bestIdx = idx;
        }
      });
      const mustGrow = team.length < minSize;
      if (bestIdx === -1 || (!mustGrow && bestScore <= current + 0.01)) break;
      team.push(pool.splice(bestIdx, 1)[0]);
    }
    teams.push(team);
  }

  // Place leftovers where they help most and there is room.
  for (const c of pool) {
    let bestTeam = -1;
    let bestGain = -Infinity;
    teams.forEach((t, i) => {
      if (t.length >= maxSize) return;
      const gain = scoreTeam([...t, c], needs) - scoreTeam(t, needs);
      if (gain > bestGain) {
        bestGain = gain;
        bestTeam = i;
      }
    });
    if (bestTeam >= 0) teams[bestTeam].push(c);
    else teams.push([c]); // nobody has room: a starter team the organizer can merge
  }

  return teams.map(t => {
    const { coverage, covered, missing } = coverageOf(t, needs.requiredSkills);
    return {
      memberIds: t.map(m => m.uid),
      score: Math.round(scoreTeam(t, needs) * 100) / 100,
      coverage,
      coveredSkills: covered,
      missingSkills: missing,
    };
  });
}

/** How well one student's skills and interests fit an event (0..1), for ranking. */
export function eventFit(
  student: { skills?: string[]; interests?: string[] },
  event: { requiredSkills?: string[]; tags?: string[] }
): number {
  const skills = (student.skills ?? []).map(norm);
  const req = (event.requiredSkills ?? []).map(norm);
  const skillHit = req.length ? req.filter(r => skills.includes(r)).length / req.length : 0.3;
  const interests = (student.interests ?? []).map(norm);
  const tags = (event.tags ?? []).map(norm);
  const tagHit = tags.length ? tags.filter(t => interests.includes(t) || skills.includes(t)).length / tags.length : 0;
  return Math.min(1, 0.8 * skillHit + 0.2 * tagHit);
}
