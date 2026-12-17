'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  collection,
  documentId,
  getDocs,
  query,
  where,
  type Firestore,
} from 'firebase/firestore';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  ClipboardCheck,
  GraduationCap,
  Loader2,
  Plus,
  TrendingUp,
  Users,
  Zap,
} from 'lucide-react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/chart';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { useCollection, useMemoFirebase } from '@/firebase';
import { useProfile } from '@/hooks/use-profile';
import { SUBJECT_ACCENTS, type Course } from '@/lib/engagement/courses';
import type { UserProfile } from '@/lib/engagement/profile';

interface QuizRow {
  id: string;
  name: string;
  subject: string;
  courseId?: string;
  questionCount: number;
}

interface SubmissionRow {
  id: string;
  quizId: string;
  userId: string;
  userName?: string;
  score: number;
  totalQuestions: number;
  timeTaken?: number;
}

interface ResourceRow {
  id: string;
  courseId?: string;
}

interface ByteRow {
  id: string;
  courseId?: string;
}

interface StudentPerformanceRow {
  studentId: string;
  name: string;
  branch?: string;
  year?: number;
  learningLanguage?: string;
  coursesEnrolled: string[];
  quizzesAttempted: number;
  totalQuizzes: number;
  attemptCount: number;
  avgScorePct: number | null;
  completionPct: number;
}

async function fetchInChunks<T>(
  firestore: Firestore,
  collectionPath: string,
  field: string | ReturnType<typeof documentId>,
  ids: string[]
): Promise<Array<T & { id: string }>> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (!unique.length) return [];
  const results: Array<T & { id: string }> = [];
  for (let i = 0; i < unique.length; i += 30) {
    const chunk = unique.slice(i, i + 30);
    const snap = await getDocs(query(collection(firestore, collectionPath), where(field, 'in', chunk)));
    snap.docs.forEach(d => results.push({ ...(d.data() as T), id: d.id }));
  }
  return results;
}

function performanceBand(avgScorePct: number | null): {
  label: string;
  badgeClass: string;
} {
  if (avgScorePct === null) {
    return { label: 'Not started', badgeClass: 'border-muted-foreground/30 text-muted-foreground' };
  }
  if (avgScorePct >= 85) {
    return { label: 'Distinction', badgeClass: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-500' };
  }
  if (avgScorePct >= 70) {
    return { label: 'On track', badgeClass: 'border-blue-500/40 bg-blue-500/15 text-blue-500' };
  }
  if (avgScorePct >= 50) {
    return { label: 'Developing', badgeClass: 'border-amber-500/40 bg-amber-500/15 text-amber-500' };
  }
  return { label: 'Needs support', badgeClass: 'border-rose-500/40 bg-rose-500/15 text-rose-500' };
}

const BAND_COLORS: Record<string, string> = {
  'Distinction (85%+)': '#10b981',
  'On track (70-84%)': '#3b82f6',
  'Developing (50-69%)': '#f59e0b',
  'Needs support (<50%)': '#f43f5e',
  'Not started': '#64748b',
};

export function TeacherDashboard() {
  const { user, firestore, profile } = useProfile();
  const [selectedCourseId, setSelectedCourseId] = useState<string>('all');
  const [studentFilter, setStudentFilter] = useState('');

  const coursesQuery = useMemoFirebase(() => {
    if (!firestore || !user) return null;
    return query(collection(firestore, 'courses'), where('teacherId', '==', user.uid));
  }, [firestore, user]);
  const { data: rawCourses, isLoading: coursesLoading } = useCollection<Omit<Course, 'id'>>(coursesQuery);

  const courses = useMemo(
    () => ((rawCourses || []) as Course[]).slice().sort((a, b) => a.code.localeCompare(b.code)),
    [rawCourses]
  );

  const coursesSignature = useMemo(
    () => courses.map(c => `${c.id}:${(c.studentIds || []).join(',')}`).join('|'),
    [courses]
  );

  const [quizzes, setQuizzes] = useState<QuizRow[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionRow[]>([]);
  const [resources, setResources] = useState<ResourceRow[]>([]);
  const [bytes, setBytes] = useState<ByteRow[]>([]);
  const [studentsMap, setStudentsMap] = useState<Map<string, UserProfile>>(new Map());
  const [analyticsLoading, setAnalyticsLoading] = useState(false);

  useEffect(() => {
    if (!firestore || courses.length === 0) {
      setQuizzes([]);
      setSubmissions([]);
      setResources([]);
      setBytes([]);
      setStudentsMap(new Map());
      return;
    }

    let cancelled = false;
    setAnalyticsLoading(true);

    (async () => {
      try {
        const courseIds = courses.map(c => c.id);
        const studentIds = courses.flatMap(c => c.studentIds || []);

        const [quizDocs, resourceDocs, byteDocs, userDocs] = await Promise.all([
          fetchInChunks<Omit<QuizRow, 'id'>>(firestore, 'classSections/IS-B/quizzes', 'courseId', courseIds),
          fetchInChunks<Omit<ResourceRow, 'id'>>(firestore, 'resources', 'courseId', courseIds),
          fetchInChunks<Omit<ByteRow, 'id'>>(firestore, 'bytes', 'courseId', courseIds),
          fetchInChunks<UserProfile>(firestore, 'users', documentId(), studentIds),
        ]);

        const subLists = await Promise.all(
          quizDocs.map(async q => {
            const snap = await getDocs(collection(firestore, 'classSections/IS-B/quizzes', q.id, 'submissions'));
            return snap.docs.map(d => ({ ...(d.data() as Omit<SubmissionRow, 'id' | 'quizId'>), id: d.id, quizId: q.id }));
          })
        );

        if (cancelled) return;
        setQuizzes(quizDocs);
        setResources(resourceDocs);
        setBytes(byteDocs);
        setSubmissions(subLists.flat());
        setStudentsMap(new Map(userDocs.map(u => [u.id, u])));
      } catch (e) {
        console.error('Failed to load teacher analytics:', e);
      } finally {
        if (!cancelled) setAnalyticsLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [firestore, coursesSignature]);

  // Keep selectedCourseId valid if courses change
  useEffect(() => {
    if (selectedCourseId !== 'all' && courses.length > 0 && !courses.some(c => c.id === selectedCourseId)) {
      setSelectedCourseId('all');
    }
  }, [courses, selectedCourseId]);

  const scopedCourses = useMemo(
    () => (selectedCourseId === 'all' ? courses : courses.filter(c => c.id === selectedCourseId)),
    [courses, selectedCourseId]
  );

  const scopedCourseIds = useMemo(() => new Set(scopedCourses.map(c => c.id)), [scopedCourses]);

  const scopedQuizzes = useMemo(
    () => quizzes.filter(q => q.courseId && scopedCourseIds.has(q.courseId)),
    [quizzes, scopedCourseIds]
  );

  const scopedQuizIds = useMemo(() => new Set(scopedQuizzes.map(q => q.id)), [scopedQuizzes]);

  const scopedSubmissions = useMemo(
    () => submissions.filter(s => scopedQuizIds.has(s.quizId)),
    [submissions, scopedQuizIds]
  );

  const scopedResourcesCount = useMemo(
    () => resources.filter(r => r.courseId && scopedCourseIds.has(r.courseId)).length,
    [resources, scopedCourseIds]
  );

  const scopedBytesCount = useMemo(
    () => bytes.filter(b => b.courseId && scopedCourseIds.has(b.courseId)).length,
    [bytes, scopedCourseIds]
  );

  // Per-course summary stats (for course cards and the "All Courses" comparison chart)
  const courseSummaries = useMemo(() => {
    return courses.map(c => {
      const cQuizzes = quizzes.filter(q => q.courseId === c.id);
      const cQuizIds = new Set(cQuizzes.map(q => q.id));
      const cSubs = submissions.filter(s => cQuizIds.has(s.quizId));
      const enrolledSet = new Set(c.studentIds || []);

      // Best percentage per (student, quiz) inside this course
      const bestByPair = new Map<string, number>();
      cSubs.forEach(s => {
        if (!s.totalQuestions) return;
        const pct = (s.score / s.totalQuestions) * 100;
        const key = `${s.userId}:${s.quizId}`;
        bestByPair.set(key, Math.max(bestByPair.get(key) ?? 0, pct));
      });
      const vals = Array.from(bestByPair.values());
      const avgScorePct = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : 0;

      const possiblePairs = enrolledSet.size * cQuizzes.length;
      const completedPairs = Array.from(bestByPair.keys()).filter(k => enrolledSet.has(k.split(':')[0])).length;
      const participationPct = possiblePairs > 0 ? Math.round((completedPairs / possiblePairs) * 100) : 0;

      return {
        course: c,
        studentsCount: enrolledSet.size,
        quizzesCount: cQuizzes.length,
        lessonsCount: resources.filter(r => r.courseId === c.id).length,
        submissionsCount: cSubs.length,
        avgScorePct,
        participationPct,
      };
    });
  }, [courses, quizzes, submissions, resources]);

  // Per-student performance rows for the active scope
  const studentRows = useMemo<StudentPerformanceRow[]>(() => {
    const enrolledCoursesByStudent = new Map<string, string[]>();
    scopedCourses.forEach(c => {
      (c.studentIds || []).forEach(sid => {
        const list = enrolledCoursesByStudent.get(sid) || [];
        list.push(c.code);
        enrolledCoursesByStudent.set(sid, list);
      });
    });

    const totalQuizzes = scopedQuizzes.length;
    const rows: StudentPerformanceRow[] = [];

    enrolledCoursesByStudent.forEach((courseCodes, studentId) => {
      const profileDoc = studentsMap.get(studentId);
      const studentSubs = scopedSubmissions.filter(s => s.userId === studentId && s.totalQuestions > 0);
      const bestByQuiz = new Map<string, number>();
      studentSubs.forEach(s => {
        const pct = (s.score / s.totalQuestions) * 100;
        bestByQuiz.set(s.quizId, Math.max(bestByQuiz.get(s.quizId) ?? 0, pct));
      });
      const scores = Array.from(bestByQuiz.values());
      const avgScorePct = scores.length
        ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)
        : null;
      const quizzesAttempted = bestByQuiz.size;
      const completionPct = totalQuizzes > 0 ? Math.round((quizzesAttempted / totalQuizzes) * 100) : 0;

      rows.push({
        studentId,
        name: profileDoc?.name || studentSubs[0]?.userName || 'Student',
        branch: profileDoc?.branch,
        year: profileDoc?.year,
        learningLanguage: profileDoc?.learningLanguage,
        coursesEnrolled: courseCodes,
        quizzesAttempted,
        totalQuizzes,
        attemptCount: studentSubs.length,
        avgScorePct,
        completionPct,
      });
    });

    return rows.sort((a, b) => (b.avgScorePct ?? -1) - (a.avgScorePct ?? -1) || a.name.localeCompare(b.name));
  }, [scopedCourses, scopedQuizzes, scopedSubmissions, studentsMap]);

  // Quiz-by-quiz chart data (used when examining a particular course)
  const quizChartData = useMemo(() => {
    const enrolledCount = new Set(scopedCourses.flatMap(c => c.studentIds || [])).size;
    return scopedQuizzes.map(q => {
      const qSubs = scopedSubmissions.filter(s => s.quizId === q.id && s.totalQuestions > 0);
      const bestByStudent = new Map<string, number>();
      qSubs.forEach(s => {
        const pct = (s.score / s.totalQuestions) * 100;
        bestByStudent.set(s.userId, Math.max(bestByStudent.get(s.userId) ?? 0, pct));
      });
      const vals = Array.from(bestByStudent.values());
      const avgScore = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : 0;
      const completion = enrolledCount > 0 ? Math.round((bestByStudent.size / enrolledCount) * 100) : 0;
      return {
        label: q.name.length > 22 ? `${q.name.slice(0, 20)}…` : q.name,
        fullName: q.name,
        avgScore,
        completion,
        attempted: bestByStudent.size,
      };
    });
  }, [scopedCourses, scopedQuizzes, scopedSubmissions]);

  // Distribution donut data
  const bandDistribution = useMemo(() => {
    const counts: Record<string, number> = {
      'Distinction (85%+)': 0,
      'On track (70-84%)': 0,
      'Developing (50-69%)': 0,
      'Needs support (<50%)': 0,
      'Not started': 0,
    };
    studentRows.forEach(r => {
      if (r.avgScorePct === null) counts['Not started'] += 1;
      else if (r.avgScorePct >= 85) counts['Distinction (85%+)'] += 1;
      else if (r.avgScorePct >= 70) counts['On track (70-84%)'] += 1;
      else if (r.avgScorePct >= 50) counts['Developing (50-69%)'] += 1;
      else counts['Needs support (<50%)'] += 1;
    });
    return Object.entries(counts)
      .map(([name, value]) => ({ name, value, fill: BAND_COLORS[name] }))
      .filter(d => d.value > 0);
  }, [studentRows]);

  const studentChartData = useMemo(
    () =>
      studentRows.map(r => ({
        name: r.name.split(' ')[0] || r.name,
        fullName: r.name,
        avgScore: r.avgScorePct ?? 0,
        completion: r.completionPct,
      })),
    [studentRows]
  );

  const overallAvgScore = useMemo(() => {
    const scored = studentRows.filter(r => r.avgScorePct !== null);
    if (!scored.length) return 0;
    return Math.round(scored.reduce((acc, r) => acc + (r.avgScorePct ?? 0), 0) / scored.length);
  }, [studentRows]);

  const overallParticipation = useMemo(() => {
    if (!studentRows.length || !scopedQuizzes.length) return 0;
    return Math.round(studentRows.reduce((acc, r) => acc + r.completionPct, 0) / studentRows.length);
  }, [studentRows, scopedQuizzes.length]);

  const filteredStudentRows = useMemo(() => {
    const q = studentFilter.trim().toLowerCase();
    if (!q) return studentRows;
    return studentRows.filter(
      r =>
        r.name.toLowerCase().includes(q) ||
        (r.branch || '').toLowerCase().includes(q) ||
        r.coursesEnrolled.some(c => c.toLowerCase().includes(q))
    );
  }, [studentRows, studentFilter]);

  const selectedCourse = selectedCourseId === 'all' ? null : courses.find(c => c.id === selectedCourseId) || null;
  const isLoading = coursesLoading || analyticsLoading;

  return (
    <div className="flex-1 space-y-6 p-4 pt-6 md:p-8">
      {/* Header + Course Selector */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-headline text-3xl font-bold tracking-tight">
            Welcome back, {profile?.name || 'Teacher'}
          </h2>
          <p className="text-muted-foreground">
            Course enrollment statistics, assessments, and student performance analytics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select value={selectedCourseId} onValueChange={setSelectedCourseId}>
            <SelectTrigger className="w-64">
              <SelectValue placeholder="Filter by course" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All my courses ({courses.length})</SelectItem>
              {courses.map(c => (
                <SelectItem key={c.id} value={c.id}>
                  {c.code} · {c.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button asChild variant="outline" size="sm" className="gap-1">
            <Link href="/courses">
              <Plus className="h-4 w-4" /> Manage courses
            </Link>
          </Button>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">
              {selectedCourse ? 'Selected Course' : 'Courses Designed'}
            </CardTitle>
            <BookOpen className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {selectedCourse ? selectedCourse.code : courses.length}
            </div>
            <p className="text-xs text-muted-foreground">
              {selectedCourse
                ? `${selectedCourse.title} · Code: ${selectedCourse.joinCode}`
                : `${scopedResourcesCount} video lessons · ${scopedBytesCount} Bytes`}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Students Applied / Enrolled</CardTitle>
            <Users className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{studentRows.length}</div>
            <p className="text-xs text-muted-foreground">
              {selectedCourse
                ? `Enrolled in ${selectedCourse.code}`
                : `Across ${courses.length} course${courses.length === 1 ? '' : 's'}`}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Course Assessments</CardTitle>
            <ClipboardCheck className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{scopedQuizzes.length}</div>
            <p className="text-xs text-muted-foreground">
              {scopedSubmissions.length} total submissions · {overallParticipation}% completion
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Average Class Score</CardTitle>
            <TrendingUp className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{overallAvgScore}%</div>
            <p className="text-xs text-muted-foreground">
              {studentRows.filter(r => (r.avgScorePct ?? 0) >= 70).length} of {studentRows.length} students at 70%+
            </p>
          </CardContent>
        </Card>
      </div>

      {courses.length === 0 && !coursesLoading ? (
        <Card className="p-10 text-center">
          <GraduationCap className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
          <p className="text-lg font-medium">No courses designed yet</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Create your first course to get a join code, enroll students, and track their quiz performance here.
          </p>
          <Button asChild className="mt-4">
            <Link href="/courses">Create a course</Link>
          </Button>
        </Card>
      ) : (
        <>
          {/* Graphical Analytics Row 1: Course/Quiz Bar Chart + Performance Distribution */}
          <div className="grid gap-4 lg:grid-cols-7">
            <Card className="lg:col-span-4">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 font-headline">
                  <BarChart3 className="h-5 w-5 text-primary" />
                  {selectedCourse
                    ? `${selectedCourse.code} Quiz Performance`
                    : 'Course Performance & Participation'}
                </CardTitle>
                <CardDescription>
                  {selectedCourse
                    ? 'Class average score (%) and student completion (%) per assessment in this course.'
                    : 'Average quiz score (%) and quiz participation (%) across each course you teach.'}
                </CardDescription>
              </CardHeader>
              <CardContent className="pl-2">
                {isLoading ? (
                  <div className="flex h-[280px] items-center justify-center">
                    <Loader2 className="h-6 w-6 animate-spin" />
                  </div>
                ) : selectedCourse && quizChartData.length === 0 ? (
                  <div className="flex h-[280px] flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
                    <p>No quizzes linked to {selectedCourse.code} yet.</p>
                    <Button asChild variant="outline" size="sm">
                      <Link href={`/courses/${selectedCourse.id}`}>Add assessment in course</Link>
                    </Button>
                  </div>
                ) : (
                  <ChartContainer
                    config={{
                      avgScore: { label: 'Avg Score %', color: 'hsl(var(--primary))' },
                      completion: { label: 'Completion %', color: 'hsl(var(--accent))' },
                    }}
                    className="h-[280px] w-full"
                  >
                    <ResponsiveContainer>
                      <BarChart
                        data={
                          selectedCourse
                            ? quizChartData
                            : courseSummaries.map(s => ({
                                label: s.course.code,
                                avgScore: s.avgScorePct,
                                completion: s.participationPct,
                              }))
                        }
                      >
                        <CartesianGrid vertical={false} strokeDasharray="3 3" opacity={0.3} />
                        <XAxis dataKey="label" tickLine={false} tickMargin={10} axisLine={false} />
                        <YAxis domain={[0, 100]} unit="%" axisLine={false} tickLine={false} />
                        <ChartTooltip content={<ChartTooltipContent />} />
                        <Bar dataKey="avgScore" fill="var(--color-avgScore)" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="completion" fill="var(--color-completion)" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </ChartContainer>
                )}
              </CardContent>
            </Card>

            <Card className="lg:col-span-3">
              <CardHeader>
                <CardTitle className="font-headline">Performance Distribution</CardTitle>
                <CardDescription>
                  Breakdown of {studentRows.length} student{studentRows.length === 1 ? '' : 's'} by score tier.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {isLoading ? (
                  <div className="flex h-[280px] items-center justify-center">
                    <Loader2 className="h-6 w-6 animate-spin" />
                  </div>
                ) : bandDistribution.length === 0 ? (
                  <div className="flex h-[280px] items-center justify-center text-sm text-muted-foreground">
                    No students enrolled in this selection yet.
                  </div>
                ) : (
                  <div className="space-y-4">
                    <ChartContainer
                      config={{
                        value: { label: 'Students', color: 'hsl(var(--primary))' },
                      }}
                      className="h-[200px] w-full"
                    >
                      <ResponsiveContainer>
                        <PieChart>
                          <ChartTooltip content={<ChartTooltipContent nameKey="name" />} />
                          <Pie
                            data={bandDistribution}
                            dataKey="value"
                            nameKey="name"
                            innerRadius={52}
                            outerRadius={82}
                            paddingAngle={3}
                          >
                            {bandDistribution.map(entry => (
                              <Cell key={entry.name} fill={entry.fill} />
                            ))}
                          </Pie>
                        </PieChart>
                      </ResponsiveContainer>
                    </ChartContainer>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      {bandDistribution.map(b => (
                        <div key={b.name} className="flex items-center justify-between rounded-md border px-2.5 py-1.5">
                          <span className="flex items-center gap-1.5 truncate">
                            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: b.fill }} />
                            <span className="truncate">{b.name}</span>
                          </span>
                          <span className="font-semibold">{b.value}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Graphical Analytics Row 2: Individual Student Performance Bar Chart */}
          <Card>
            <CardHeader>
              <CardTitle className="font-headline">
                {selectedCourse
                  ? `Student Performance in ${selectedCourse.code} (${selectedCourse.title})`
                  : 'Student Performance Across Your Courses'}
              </CardTitle>
              <CardDescription>
                Each enrolled student's average best quiz score (%) vs assessment completion (%).
              </CardDescription>
            </CardHeader>
            <CardContent className="pl-2">
              {isLoading ? (
                <div className="flex h-[260px] items-center justify-center">
                  <Loader2 className="h-6 w-6 animate-spin" />
                </div>
              ) : studentChartData.length === 0 ? (
                <div className="flex h-[220px] items-center justify-center text-sm text-muted-foreground">
                  No students enrolled yet. Share your course join code to see individual performance graphs.
                </div>
              ) : (
                <ChartContainer
                  config={{
                    avgScore: { label: 'Avg Score %', color: 'hsl(var(--primary))' },
                    completion: { label: 'Quizzes Done %', color: '#10b981' },
                  }}
                  className="h-[260px] w-full"
                >
                  <ResponsiveContainer>
                    <BarChart data={studentChartData}>
                      <CartesianGrid vertical={false} strokeDasharray="3 3" opacity={0.3} />
                      <XAxis dataKey="name" tickLine={false} tickMargin={8} axisLine={false} />
                      <YAxis domain={[0, 100]} unit="%" axisLine={false} tickLine={false} />
                      <ChartTooltip content={<ChartTooltipContent />} />
                      <Bar dataKey="avgScore" fill="var(--color-avgScore)" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="completion" fill="var(--color-completion)" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </ChartContainer>
              )}
            </CardContent>
          </Card>

          {/* Courses Designed by Teacher */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-headline text-xl font-semibold">Courses You Designed</h3>
              <div className="flex gap-2">
                <Button asChild variant="outline" size="sm" className="gap-1">
                  <Link href={selectedCourse ? `/courses/${selectedCourse.id}` : '/courses'}>
                    <BookOpen className="h-4 w-4" /> {selectedCourse ? `Open ${selectedCourse.code}` : 'All Courses'}
                  </Link>
                </Button>
                <Button asChild variant="outline" size="sm" className="gap-1">
                  <Link href="/bytes">
                    <Zap className="h-4 w-4" /> Bytes
                  </Link>
                </Button>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {courseSummaries.map(s => {
                const isSelected = selectedCourseId === s.course.id;
                return (
                  <Card
                    key={s.course.id}
                    className={cn(
                      'border bg-gradient-to-br transition-all',
                      SUBJECT_ACCENTS[s.course.subject] || 'border-primary/30 from-primary/15 to-transparent',
                      isSelected && 'ring-2 ring-primary'
                    )}
                  >
                    <CardHeader className="pb-2">
                      <div className="flex items-center justify-between gap-2">
                        <Badge variant="secondary" className="font-mono">{s.course.code}</Badge>
                        <Badge variant="outline" className="font-mono text-xs">Join: {s.course.joinCode}</Badge>
                      </div>
                      <CardTitle className="text-lg">{s.course.title}</CardTitle>
                      <CardDescription>{s.course.subject}</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3 text-sm">
                      <div className="grid grid-cols-3 gap-2 text-center">
                        <div className="rounded-md bg-background/60 p-2">
                          <p className="text-lg font-bold">{s.studentsCount}</p>
                          <p className="text-[11px] text-muted-foreground">Students</p>
                        </div>
                        <div className="rounded-md bg-background/60 p-2">
                          <p className="text-lg font-bold">{s.quizzesCount}</p>
                          <p className="text-[11px] text-muted-foreground">Quizzes</p>
                        </div>
                        <div className="rounded-md bg-background/60 p-2">
                          <p className="text-lg font-bold">{s.avgScorePct}%</p>
                          <p className="text-[11px] text-muted-foreground">Class Avg</p>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          variant={isSelected ? 'default' : 'outline'}
                          className="flex-1"
                          onClick={() => setSelectedCourseId(isSelected ? 'all' : s.course.id)}
                        >
                          {isSelected ? 'Showing course' : 'Inspect course'}
                        </Button>
                        <Button asChild size="sm" variant="secondary" className="gap-1">
                          <Link href={`/courses/${s.course.id}`}>
                            Open <ArrowRight className="h-3.5 w-3.5" />
                          </Link>
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </div>

          {/* Enrolled Students & Performance Table */}
          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="font-headline">
                  {selectedCourse ? `Students Enrolled in ${selectedCourse.code}` : 'Enrolled Students'}
                </CardTitle>
                <CardDescription>
                  Student enrollment details and assessment scores{selectedCourse ? ` for ${selectedCourse.title}` : ''}.
                </CardDescription>
              </div>
              <Input
                value={studentFilter}
                onChange={e => setStudentFilter(e.target.value)}
                placeholder="Search student, branch, or course..."
                className="w-full sm:w-64"
              />
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Student</TableHead>
                    <TableHead>Department & Year</TableHead>
                    {!selectedCourse && <TableHead>Courses</TableHead>}
                    <TableHead>Quizzes Done</TableHead>
                    <TableHead className="min-w-[160px]">Performance</TableHead>
                    <TableHead className="text-right">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredStudentRows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={selectedCourse ? 5 : 6} className="py-8 text-center text-muted-foreground">
                        {studentRows.length === 0
                          ? 'No students enrolled in this course yet.'
                          : 'No matching students found.'}
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredStudentRows.map(r => {
                      const band = performanceBand(r.avgScorePct);
                      return (
                        <TableRow key={r.studentId}>
                          <TableCell className="font-medium">
                            <Link href={`/profile?id=${r.studentId}`} className="hover:underline">
                              {r.name}
                            </Link>
                            {r.learningLanguage && (
                              <span className="block text-xs text-muted-foreground">{r.learningLanguage}</span>
                            )}
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground">
                            {[r.branch, r.year ? `Year ${r.year}` : null].filter(Boolean).join(' · ') || '—'}
                          </TableCell>
                          {!selectedCourse && (
                            <TableCell>
                              <div className="flex flex-wrap gap-1">
                                {r.coursesEnrolled.map(c => (
                                  <Badge key={c} variant="outline" className="font-mono text-xs">
                                    {c}
                                  </Badge>
                                ))}
                              </div>
                            </TableCell>
                          )}
                          <TableCell className="text-sm">
                            {r.quizzesAttempted}/{r.totalQuizzes}
                            {r.attemptCount > 0 && (
                              <span className="ml-1 text-xs text-muted-foreground">({r.attemptCount} tries)</span>
                            )}
                          </TableCell>
                          <TableCell>
                            {r.avgScorePct === null ? (
                              <span className="text-xs text-muted-foreground">No submissions</span>
                            ) : (
                              <div className="flex items-center gap-2">
                                <Progress value={r.avgScorePct} className="h-2 flex-1" />
                                <span className="w-10 text-right font-mono text-xs font-semibold">
                                  {r.avgScorePct}%
                                </span>
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            <Badge variant="outline" className={band.badgeClass}>
                              {band.label}
                            </Badge>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
