'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  addDoc,
  collection,
  doc,
  documentId,
  getDocs,
  query,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowLeft,
  BarChart3,
  CalendarClock,
  ClipboardCheck,
  GraduationCap,
  Loader2,
  Lock,
  Plus,
  Trash2,
  UploadCloud,
  Users,
  Zap,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Progress } from '@/components/ui/progress';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { useCollection, useDoc, useMemoFirebase, type WithId } from '@/firebase';
import { useProfile } from '@/hooks/use-profile';
import { useToast } from '@/hooks/use-toast';
import { subjects, type Subject } from '@/lib/data';
import { isStaff, roleLabel, type UserProfile } from '@/lib/engagement/profile';
import { SUBJECT_ACCENTS, type Course } from '@/lib/engagement/courses';
import {
  CourseResourceCard,
  CreateResourceDialog,
  ResourcePlayerDialog,
  type CourseResource,
  type DubSegment,
} from '@/components/library/course-resources';

interface QuizDoc {
  name: string;
  description: string;
  subject?: Subject;
  questionCount: number;
}
interface QuizResult {
  quizId: string;
  score: number;
  totalQuestions: number;
}
interface Submission {
  userId: string;
  score: number;
  totalQuestions: number;
}
interface ByteDoc {
  title: string;
  topic: string;
  type: string;
}

export default function CourseDetailPage() {
  const { courseId } = useParams<{ courseId: string }>();
  const { user, firestore, profile } = useProfile();
  const { toast } = useToast();
  const staff = isStaff(profile?.userType);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [createQuizOpen, setCreateQuizOpen] = useState(false);
  const [playerResource, setPlayerResource] = useState<WithId<CourseResource> | null>(null);
  const [playingDubSegments, setPlayingDubSegments] = useState<DubSegment[] | undefined>(undefined);
  const [isPlayerOpen, setIsPlayerOpen] = useState(false);
  const [quizToDelete, setQuizToDelete] = useState<WithId<QuizDoc> | null>(null);
  const [deletingQuiz, setDeletingQuiz] = useState(false);

  const courseRef = useMemoFirebase(() => (firestore ? doc(firestore, 'courses', courseId) : null), [firestore, courseId]);
  const { data: course, isLoading } = useDoc<Omit<Course, 'id'>>(courseRef);

  const resourcesQuery = useMemoFirebase(
    () => (firestore ? query(collection(firestore, 'resources'), where('courseId', '==', courseId)) : null),
    [firestore, courseId]
  );
  const quizzesQuery = useMemoFirebase(
    () => (firestore ? query(collection(firestore, 'classSections/IS-B/quizzes'), where('courseId', '==', courseId)) : null),
    [firestore, courseId]
  );
  const bytesQuery = useMemoFirebase(
    () => (firestore ? query(collection(firestore, 'bytes'), where('courseId', '==', courseId)) : null),
    [firestore, courseId]
  );
  const myResultsRef = useMemoFirebase(
    () => (firestore && user ? collection(firestore, 'users', user.uid, 'studentQuizResults') : null),
    [firestore, user]
  );
  const rosterIds = (course?.studentIds || []).slice(0, 30);
  const rosterQuery = useMemoFirebase(
    () =>
      firestore && rosterIds.length ? query(collection(firestore, 'users'), where(documentId(), 'in', rosterIds)) : null,
    [firestore, rosterIds.join(',')]
  );

  const { data: resources } = useCollection<CourseResource>(resourcesQuery);
  const { data: quizzes } = useCollection<QuizDoc>(quizzesQuery);
  const { data: bytes } = useCollection<ByteDoc>(bytesQuery);
  const { data: myResults } = useCollection<QuizResult>(myResultsRef);
  const { data: roster } = useCollection<UserProfile>(rosterQuery);

  const bestByQuiz = useMemo(() => {
    const m = new Map<string, number>();
    (myResults || []).forEach(r => {
      const pct = r.totalQuestions ? r.score / r.totalQuestions : 0;
      m.set(r.quizId, Math.max(m.get(r.quizId) ?? 0, pct));
    });
    return m;
  }, [myResults]);

  const handlePlay = (res: WithId<CourseResource>) => {
    setPlayerResource(res);
    setPlayingDubSegments(undefined);
    setIsPlayerOpen(true);
  };

  const handlePlayDubbed = (res: WithId<CourseResource>, segments: DubSegment[]) => {
    setPlayerResource(res);
    setPlayingDubSegments(segments);
    setIsPlayerOpen(true);
  };

  const handleDeleteQuiz = async () => {
    if (!quizToDelete || !firestore) return;
    setDeletingQuiz(true);
    try {
      const quizRef = doc(firestore, 'classSections/IS-B/quizzes', quizToDelete.id);
      const questionsSnap = await getDocs(collection(quizRef, 'questions'));
      const batch = writeBatch(firestore);
      for (const qDoc of questionsSnap.docs) {
        const answersSnap = await getDocs(collection(qDoc.ref, 'answers'));
        answersSnap.docs.forEach(a => batch.delete(a.ref));
        batch.delete(qDoc.ref);
      }
      batch.delete(quizRef);
      await batch.commit();
      toast({ title: 'Quiz deleted' });
    } catch (e) {
      console.error('Failed to delete quiz:', e);
      toast({ variant: 'destructive', title: 'Could not delete quiz' });
    } finally {
      setDeletingQuiz(false);
      setQuizToDelete(null);
    }
  };

  if (isLoading) return <Loader2 className="m-8 h-6 w-6 animate-spin" />;
  if (!course) return <p className="p-8">Course not found.</p>;

  const isTeacher = staff && course.teacherId === user?.uid;
  const isEnrolled = !!user && (course.studentIds || []).includes(user.uid);
  const canAccessCourse = staff || isEnrolled;

  if (!canAccessCourse) {
    return (
      <div className="space-y-4 p-4 md:p-8 max-w-2xl mx-auto">
        <Link href="/courses" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> My Courses
        </Link>
        <Card className="p-8 text-center space-y-3">
          <Lock className="mx-auto h-10 w-10 text-muted-foreground" />
          <h2 className="font-headline text-2xl font-bold">
            {course.code} · {course.title}
          </h2>
          <p className="text-sm text-muted-foreground">
            You need to enroll in this course with its join code to access its lessons and assessments.
          </p>
          <Button asChild>
            <Link href="/courses">Go to My Courses</Link>
          </Button>
        </Card>
      </div>
    );
  }

  const lessonList = (resources || []).slice().sort((a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0));
  const quizList = (quizzes || []).slice().sort((a, b) => a.name.localeCompare(b.name));
  const done = quizList.filter(q => bestByQuiz.has(q.id)).length;
  const defaultSubject = (subjects.includes(course.subject as Subject) ? course.subject : subjects[0]) as Subject;

  return (
    <div className="space-y-6 p-4 md:p-8">
      <Link href="/courses" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> My Courses
      </Link>

      <Card className={cn('border bg-gradient-to-br', SUBJECT_ACCENTS[course.subject] || 'from-primary/20 to-transparent')}>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="font-mono">{course.code}</Badge>
            <Badge variant="outline">{course.subject}</Badge>
            {isTeacher && <Badge variant="outline" className="font-mono">Join code: {course.joinCode}</Badge>}
          </div>
          <CardTitle className="font-headline text-3xl">{course.title}</CardTitle>
          <CardDescription className="text-base">{course.description}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <Link href={`/profile?id=${course.teacherId}`} className="flex items-center gap-2 hover:underline">
            <GraduationCap className="h-4 w-4" /> {course.teacherName}
          </Link>
          {course.schedule && (
            <span className="flex items-center gap-2 text-muted-foreground">
              <CalendarClock className="h-4 w-4" /> {course.schedule}
            </span>
          )}
          <span className="flex items-center gap-2 text-muted-foreground">
            <Users className="h-4 w-4" /> {course.studentIds.length} students
          </span>
          {!staff && quizList.length > 0 && (
            <span className="flex min-w-48 items-center gap-2">
              <Progress value={(done / quizList.length) * 100} className="h-2 w-28" />
              <span className="text-muted-foreground">{done}/{quizList.length} quizzes done</span>
            </span>
          )}
        </CardContent>
      </Card>

      <Tabs defaultValue="lessons">
        <TabsList>
          <TabsTrigger value="lessons">Content Library ({lessonList.length})</TabsTrigger>
          <TabsTrigger value="quizzes">Assessments ({quizList.length})</TabsTrigger>
          <TabsTrigger value="bytes">Bytes ({bytes?.length ?? 0})</TabsTrigger>
          <TabsTrigger value="people">{isTeacher ? 'Enrolled Students' : 'Classmates'}</TabsTrigger>
        </TabsList>

        <TabsContent value="lessons" className="mt-4 space-y-4">
          {isTeacher && (
            <div className="flex justify-end">
              <Button onClick={() => setUploadOpen(true)} className="gap-1.5">
                <UploadCloud className="h-4 w-4" /> Upload Video Lesson
              </Button>
            </div>
          )}

          {lessonList.length === 0 ? (
            <Card className="p-8 text-center text-sm text-muted-foreground">
              {isTeacher
                ? 'No video lessons uploaded to this course yet. Upload one to get started.'
                : 'No lessons uploaded to this course yet.'}
            </Card>
          ) : (
            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
              {lessonList.map(r => (
                <CourseResourceCard
                  key={r.id}
                  resource={r}
                  isTeacher={isTeacher}
                  firestore={firestore}
                  onPlay={handlePlay}
                  onPlayDubbed={handlePlayDubbed}
                />
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="quizzes" className="mt-4 space-y-4">
          {isTeacher && (
            <div className="flex justify-end">
              <Button onClick={() => setCreateQuizOpen(true)} className="gap-1.5">
                <Plus className="h-4 w-4" /> Create Assessment
              </Button>
            </div>
          )}

          <div className="space-y-3">
            {quizList.map(q => {
              const best = bestByQuiz.get(q.id);
              return (
                <Card key={q.id}>
                  <CardContent className="flex flex-wrap items-center gap-4 p-4">
                    <ClipboardCheck className="h-5 w-5 text-primary" />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{q.name}</p>
                      <p className="text-sm text-muted-foreground">
                        {q.questionCount} questions · {q.description}
                      </p>
                    </div>
                    {isTeacher ? (
                      <QuizClassStats quizId={q.id} classSize={course.studentIds.length} />
                    ) : best !== undefined ? (
                      <Badge variant="secondary">Best: {Math.round(best * 100)}%</Badge>
                    ) : (
                      <Badge variant="outline">Not attempted</Badge>
                    )}
                    <div className="flex items-center gap-2">
                      <Button asChild size="sm" variant={best !== undefined || isTeacher ? 'outline' : 'default'}>
                        <Link href={`/quizzes/${q.id}`}>
                          {isTeacher ? 'Edit Questions' : best !== undefined ? 'Retake' : 'Start'}
                        </Link>
                      </Button>
                      {isTeacher && (
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-8 w-8 text-muted-foreground hover:text-destructive"
                          onClick={() => setQuizToDelete(q)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
            {quizList.length === 0 && (
              <Card className="p-8 text-center text-sm text-muted-foreground">
                {isTeacher ? 'No assessments in this course yet. Create one above.' : 'No assessments yet.'}
              </Card>
            )}
          </div>
        </TabsContent>

        <TabsContent value="bytes" className="mt-4 space-y-3">
          <div className="grid gap-2 md:grid-cols-2">
            {(bytes || []).map(b => (
              <div key={b.id} className="flex items-center gap-3 rounded-lg border p-3 text-sm">
                <Zap className="h-4 w-4 text-primary" />
                <span className="flex-1">{b.title}</span>
                <Badge variant="outline" className="text-xs">
                  {b.type === 'clip' ? 'Video clip' : 'Cards'}
                </Badge>
              </div>
            ))}
          </div>
          {bytes?.length === 0 && (
            <p className="text-sm text-muted-foreground">No Bytes linked to this course yet.</p>
          )}
          <Button asChild>
            <Link href="/bytes">Open Bytes</Link>
          </Button>
        </TabsContent>

        <TabsContent value="people" className="mt-4 space-y-3">
          <Card>
            <CardContent className="p-0">
              <table className="w-full text-sm">
                <thead className="bg-muted/50">
                  <tr>
                    <th className="p-3 text-left">Student</th>
                    <th className="p-3 text-left">Branch</th>
                    <th className="p-3 text-left">Year</th>
                    <th className="p-3 text-left">Language</th>
                  </tr>
                </thead>
                <tbody>
                  {(roster || [])
                    .slice()
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map(s => (
                      <tr key={s.id} className={cn('border-t', s.id === user?.uid && 'bg-primary/10')}>
                        <td className="p-3">
                          <Link href={`/profile?id=${s.id}`} className="font-medium hover:underline">
                            {s.name}
                          </Link>
                          <span className="ml-2 text-xs text-muted-foreground">{roleLabel(s)}</span>
                        </td>
                        <td className="p-3 text-muted-foreground">{s.branch || '—'}</td>
                        <td className="p-3">{s.year ? `Year ${s.year}` : '—'}</td>
                        <td className="p-3 text-muted-foreground">{s.learningLanguage || 'English'}</td>
                      </tr>
                    ))}
                  {(!roster || roster.length === 0) && (
                    <tr>
                      <td colSpan={4} className="p-6 text-center text-muted-foreground">
                        No students enrolled yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
          {isTeacher && (
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              <BarChart3 className="h-3 w-3" /> For graphical student performance across assessments, view your{' '}
              <Link href="/dashboard" className="text-primary hover:underline">
                Dashboard
              </Link>
              .
            </p>
          )}
        </TabsContent>
      </Tabs>

      {isTeacher && (
        <>
          <CreateResourceDialog
            isOpen={uploadOpen}
            onClose={() => setUploadOpen(false)}
            courseId={courseId}
            defaultSubject={defaultSubject}
            courseLabel={`${course.code} · ${course.title}`}
          />
          <CreateCourseQuizDialog
            open={createQuizOpen}
            onClose={() => setCreateQuizOpen(false)}
            courseId={courseId}
            defaultSubject={defaultSubject}
            courseLabel={`${course.code} · ${course.title}`}
          />
        </>
      )}

      <ResourcePlayerDialog
        resource={playerResource}
        isOpen={isPlayerOpen}
        onClose={() => {
          setIsPlayerOpen(false);
          setPlayerResource(null);
          setPlayingDubSegments(undefined);
        }}
        dubSegments={playingDubSegments}
      />

      <AlertDialog open={!!quizToDelete} onOpenChange={open => !open && setQuizToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Assessment?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete "{quizToDelete?.name}" and all its questions.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingQuiz}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDeleteQuiz} disabled={deletingQuiz} className="bg-destructive hover:bg-destructive/90">
              {deletingQuiz ? <Loader2 className="animate-spin" /> : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function CreateCourseQuizDialog({
  open,
  onClose,
  courseId,
  defaultSubject,
  courseLabel,
}: {
  open: boolean;
  onClose: () => void;
  courseId: string;
  defaultSubject: Subject;
  courseLabel: string;
}) {
  const { firestore } = useProfile();
  const { toast } = useToast();
  const router = useRouter();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [subject, setSubject] = useState<Subject>(defaultSubject);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (!firestore || !name.trim() || !description.trim()) return;
    setBusy(true);
    try {
      const ref = await addDoc(collection(firestore, 'classSections/IS-B/quizzes'), {
        name: name.trim(),
        description: description.trim(),
        subject,
        courseId,
        questionCount: 0,
      });
      toast({ title: 'Assessment created', description: 'Now add questions to your quiz.' });
      setName('');
      setDescription('');
      onClose();
      router.push(`/quizzes/${ref.id}`);
    } catch (e) {
      console.error('Create quiz failed:', e);
      toast({ variant: 'destructive', title: 'Could not create assessment' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={v => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create Assessment · {courseLabel}</DialogTitle>
          <DialogDescription>
            This assessment belongs to this course. You can add questions immediately after creating it.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label htmlFor="cq-name">Quiz Name</Label>
            <Input
              id="cq-name"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="e.g., Laws of Motion Checkpoint"
              disabled={busy}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cq-desc">Description</Label>
            <Textarea
              id="cq-desc"
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="What topics does this assessment cover?"
              disabled={busy}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Subject</Label>
            <Select value={subject} onValueChange={v => setSubject(v as Subject)} disabled={busy}>
              <SelectTrigger>
                <SelectValue />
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
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={create} disabled={busy || !name.trim() || !description.trim()}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Create & Add Questions
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function QuizClassStats({ quizId, classSize }: { quizId: string; classSize: number }) {
  const { firestore } = useProfile();
  const subsRef = useMemoFirebase(
    () => (firestore ? collection(firestore, `classSections/IS-B/quizzes/${quizId}/submissions`) : null),
    [firestore, quizId]
  );
  const { data } = useCollection<Submission>(subsRef);
  const stats = useMemo(() => {
    const best = new Map<string, number>();
    (data || []).forEach(s => {
      const pct = s.totalQuestions ? s.score / s.totalQuestions : 0;
      best.set(s.userId, Math.max(best.get(s.userId) ?? 0, pct));
    });
    const vals = Array.from(best.values());
    return { attempted: vals.length, avg: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0 };
  }, [data]);
  return (
    <div className="text-right text-xs">
      <p className="font-medium">Class avg {Math.round(stats.avg * 100)}%</p>
      <p className="text-muted-foreground">{stats.attempted}/{classSize} attempted</p>
    </div>
  );
}
