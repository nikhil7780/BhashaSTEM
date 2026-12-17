// Courses: a teacher's class with enrolled students. Library resources and
// quizzes link to a course through their `courseId` field.

export interface Course {
  id: string;
  code: string; // e.g. PHY101
  title: string;
  subject: string;
  description: string;
  schedule?: string;
  teacherId: string;
  teacherName: string;
  studentIds: string[];
  joinCode: string;
  createdAt?: { seconds: number; nanoseconds: number };
}

export function randomJoinCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}

export const SUBJECT_ACCENTS: Record<string, string> = {
  Physics: 'from-blue-500/25 to-blue-500/5 border-blue-500/30',
  Math: 'from-amber-500/25 to-amber-500/5 border-amber-500/30',
  Chemistry: 'from-emerald-500/25 to-emerald-500/5 border-emerald-500/30',
  Biology: 'from-pink-500/25 to-pink-500/5 border-pink-500/30',
};
