// Shared learner-profile types and option catalogs used by onboarding,
// analogies, Bytes, event matching and the campus hub.

export type UserRole = 'student' | 'teacher' | 'alumni' | 'admin';

export type ExplanationStyle = 'story' | 'real-world' | 'step-by-step';

export interface UserProfile {
  id: string;
  name: string;
  username?: string;
  email?: string;
  userType: UserRole;
  totalXp: number;
  bio?: string;
  photoURL?: string;

  // Learner profile (Phase 1)
  year?: number; // 1-4 for students
  branch?: string;
  skills?: string[];
  interests?: string[];
  favourites?: string; // free text: "RCB, Interstellar, Valorant"
  explanationStyle?: ExplanationStyle;
  learningLanguage?: string;
  goals?: string;
  showInterestsOnProfile?: boolean;
  profileCompletedAt?: string;

  // Gamification (Phase 4)
  streak?: number;
  longestStreak?: number;
  lastActiveDate?: string; // YYYY-MM-DD
  streakFreezes?: number;
  freezeWeek?: string; // week key in which the weekly free freeze was granted
  weeklyXp?: number;
  weekKey?: string; // week the weeklyXp belongs to
  squadId?: string;
}

export const INTEREST_OPTIONS = [
  'Cricket', 'Football', 'Kabaddi', 'Badminton', 'Chess', 'F1 & Cars', 'Bikes',
  'Bollywood', 'Tollywood', 'Hollywood', 'Anime', 'K-Drama', 'Web Series',
  'Gaming', 'Music', 'Dance', 'Cooking', 'Fitness', 'Fashion', 'Photography',
  'Travel', 'Space', 'Startups', 'Art & Drawing', 'Reading', 'Social Media',
] as const;

export const SKILL_OPTIONS = [
  'Frontend', 'Backend', 'Mobile Apps', 'UI/UX Design', 'Machine Learning',
  'Data Analysis', 'Cloud/DevOps', 'Cybersecurity', 'Embedded/IoT', 'Robotics',
  'Electronics', 'CAD/Mechanical', 'Blockchain', 'Game Dev', 'Competitive Coding',
  'Public Speaking', 'Writing', 'Video Editing', 'Marketing', 'Project Management',
  'Research', 'Mathematics',
] as const;

export const TEACHER_SKILL_OPTIONS = [
  'Physics',
  'Mathematics',
  'Chemistry',
  'Biology & Biotechnology',
  'Computer Science',
  'Python & Programming',
  'AI & Machine Learning',
  'Data Science',
  'Web Development',
  'Electronics & Embedded/IoT',
  'Robotics',
  'CAD & Mechanical Design',
  'Cloud & DevOps',
  'Cybersecurity',
  'Curriculum Design',
  'Vernacular / Bilingual Teaching',
  'Concept Visualization',
  'Assessment & Rubric Design',
  'Lab & Practical Instruction',
  'Project-Based Learning',
  'Research Mentoring',
  'Problem Solving & Olympiad Prep',
] as const;

export const BRANCH_OPTIONS = [
  'Computer Science', 'Information Science', 'AI & ML', 'Electronics & Communication',
  'Electrical', 'Mechanical', 'Civil', 'Biotechnology', 'Chemical', 'Other',
] as const;

export const STYLE_OPTIONS: { value: ExplanationStyle; label: string; hint: string }[] = [
  { value: 'story', label: 'Story', hint: 'Explain it like a scene or story' },
  { value: 'real-world', label: 'Real-world example', hint: 'Show where it happens in real life' },
  { value: 'step-by-step', label: 'Step-by-step comparison', hint: 'Map each part one by one' },
];

/** Staff can post events, publish newsletters and moderate. */
export function isStaff(role?: string | null): boolean {
  return role === 'teacher' || role === 'admin';
}

/** Seniors are students in year 3 or above. */
export function isSenior(profile?: Pick<UserProfile, 'userType' | 'year'> | null): boolean {
  return !!profile && profile.userType === 'student' && (profile.year ?? 0) >= 3;
}

/** Who may offer mentoring: alumni, teachers and seniors. */
export function canMentor(profile?: Pick<UserProfile, 'userType' | 'year'> | null): boolean {
  if (!profile) return false;
  return profile.userType === 'alumni' || profile.userType === 'teacher' || isSenior(profile);
}

export function roleLabel(profile?: Pick<UserProfile, 'userType' | 'year'> | null): string {
  if (!profile) return '';
  if (profile.userType === 'alumni') return 'Alumni';
  if (profile.userType === 'teacher') return 'Teacher';
  if (profile.userType === 'admin') return 'Admin';
  return isSenior(profile) ? 'Senior' : 'Student';
}

export function isTeacher(role?: string | null): boolean {
  return role === 'teacher';
}

export function isProfileComplete(profile?: UserProfile | null): boolean {
  if (!profile || !profile.profileCompletedAt) return false;
  if (isStaff(profile.userType)) return (profile.skills?.length ?? 0) > 0;
  return (profile.interests?.length ?? 0) > 0;
}
