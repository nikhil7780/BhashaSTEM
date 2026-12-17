// Types and constants for the campus hub: events & hackathons, mentors,
// Ask a Senior and the weekly newsletter.

import type { NewsletterContent } from '@/ai/flows/campus-ai';

type Timestamp = { seconds: number; nanoseconds: number };

export const EVENT_TYPES = ['Hackathon', 'Workshop', 'Fest', 'Talk', 'Competition', 'Club activity'] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const AVAILABILITY_OPTIONS = ['Weekday mornings', 'Weekday evenings', 'Weekends', 'Late nights'] as const;

export interface CampusEvent {
  id: string;
  title: string;
  description: string;
  type: EventType;
  startDate: string; // YYYY-MM-DD
  endDate?: string;
  deadline: string; // YYYY-MM-DD
  venue?: string;
  link?: string;
  teamSize: { min: number; max: number };
  requiredSkills: string[];
  tags: string[];
  organizerId: string;
  organizerName: string;
  status: 'open' | 'teams-formed' | 'completed';
  applicantCount?: number;
  resultsSummary?: string;
  createdAt?: Timestamp;
}

export type ApplicationMode = 'match' | 'solo' | 'team';

export interface EventApplication {
  id: string;
  uid: string;
  name: string;
  skills: string[];
  year?: number;
  availability: string[];
  mode: ApplicationMode;
  teamName?: string;
  teammates?: string;
  note?: string;
  xpClaimed?: boolean;
  createdAt?: Timestamp;
}

export interface EventTeam {
  id: string;
  memberIds: string[];
  memberNames: string[];
  score: number;
  coverage: number;
  coveredSkills: string[];
  missingSkills: string[];
  explanation?: string;
  responses?: Record<string, 'accepted' | 'declined'>;
}

export const MENTOR_OFFERINGS = ['Resume review', 'Mock interview', 'Project guidance', 'Higher studies', 'Internships', 'Placements prep'] as const;

export interface MentorProfile {
  id: string;
  uid: string;
  name: string;
  roleLabel: string;
  company?: string;
  domain?: string;
  skills: string[];
  openTo: string[];
  bio?: string;
  studentsHelped: number;
  active: boolean;
}

export interface MentorSlot {
  id: string;
  startsAt: string; // ISO datetime
  durationMin: number;
  link: string;
  topic?: string;
  bookedBy?: string | null;
  bookedByName?: string | null;
}

export const QA_TOPICS = ['Placements', 'Internships', 'Electives', 'Higher Studies', 'Projects', 'Exams', 'Campus Life'] as const;

export interface QaQuestion {
  id: string;
  question: string;
  details?: string;
  topic: string;
  askedBy: string;
  askedByName: string;
  answerCount: number;
  createdAt?: Timestamp;
}

export interface QaAnswer {
  id: string;
  body: string;
  authorId: string;
  authorName: string;
  authorRole: string;
  upvotes: number;
  voters?: string[];
  createdAt?: Timestamp;
}

export interface Newsletter {
  id: string;
  weekKey: string;
  weekLabel: string;
  status: 'draft' | 'published';
  content: NewsletterContent;
  translations?: Record<string, NewsletterContent>;
  createdBy: string;
  publishedAt?: Timestamp;
}

export const EVENT_PARTICIPATION_XP = 50;

export function formatDate(key?: string) {
  if (!key) return '';
  const [y, m, d] = key.split('-').map(Number);
  if (!y || !m || !d) return key;
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
