'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  addDoc,
  arrayUnion,
  collection,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { BookOpen, CalendarClock, GraduationCap, Loader2, Plus, Users } from 'lucide-react';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { useCollection, useMemoFirebase } from '@/firebase';
import { useProfile } from '@/hooks/use-profile';
import { useToast } from '@/hooks/use-toast';
import { subjects } from '@/lib/data';
import { isStaff } from '@/lib/engagement/profile';
import { SUBJECT_ACCENTS, randomJoinCode, type Course } from '@/lib/engagement/courses';

export default function CoursesPage() {
  const { user, firestore, profile, isLoading: profileLoading } = useProfile();
  const { toast } = useToast();
  const staff = isStaff(profile?.userType);
  const [code, setCode] = useState('');
  const [joining, setJoining] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);

  const coursesQuery = useMemoFirebase(() => {
    if (!firestore || !user || !profile) return null;
    return staff
      ? query(collection(firestore, 'courses'), where('teacherId', '==', user.uid))
      : query(collection(firestore, 'courses'), where('studentIds', 'array-contains', user.uid));
  }, [firestore, user, profile?.userType]);
  const { data: courses, isLoading } = useCollection<Omit<Course, 'id'>>(coursesQuery);

  const join = async () => {
    if (!firestore || !user || code.trim().length < 4) return;
    setJoining(true);
    try {
      const snap = await getDocs(query(collection(firestore, 'courses'), where('joinCode', '==', code.trim().toUpperCase()), limit(1)));
      const found = snap.docs[0];
      if (!found) {
        toast({ variant: 'destructive', title: 'No course with that code', description: 'Check the code with your teacher.' });
        return;
      }
      await updateDoc(found.ref, { studentIds: arrayUnion(user.uid) });
      toast({ title: `Joined ${found.data().code}: ${found.data().title}` });
      setCode('');
    } finally {
      setJoining(false);
    }
  };

  const list = ((courses || []) as Course[]).sort((a, b) => a.code.localeCompare(b.code));

  return (
    <div className="space-y-6 p-4 md:p-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 font-headline text-3xl font-bold">
            <BookOpen className="h-7 w-7 text-primary" /> My Courses
          </h1>
          <p className="text-muted-foreground">
            {staff ? 'Courses you teach: lessons, quizzes and how your class is doing.' : 'Your courses this semester, each with its own teacher, lessons and quizzes.'}
          </p>
        </div>
        {staff ? (
          <Button onClick={() => setCreateOpen(true)} className="gap-1">
            <Plus className="h-4 w-4" /> New course
          </Button>
        ) : (
          <div className="flex gap-2">
            <Input value={code} onChange={e => setCode(e.target.value)} placeholder="Course join code" className="w-44 font-mono uppercase" />
            <Button variant="outline" onClick={join} disabled={joining || code.trim().length < 4}>
              {joining && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Join
            </Button>
          </div>
        )}
      </div>

      {isLoading || profileLoading ? (
        <Loader2 className="h-6 w-6 animate-spin" />
      ) : list.length === 0 ? (
        <Card className="p-10 text-center text-muted-foreground">
          <GraduationCap className="mx-auto mb-3 h-10 w-10" />
          {staff ? 'You have no courses yet. Create one and share its join code with students.' : 'You are not enrolled in any course yet. Ask your teacher for a join code.'}
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {list.map(c => (
            <Card key={c.id} className={cn('flex flex-col border bg-gradient-to-br', SUBJECT_ACCENTS[c.subject] || 'border-primary/30 from-primary/20 to-transparent')}>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <Badge variant="secondary" className="font-mono">{c.code}</Badge>
                  <Badge variant="outline">{c.subject}</Badge>
                </div>
                <CardTitle className="text-xl">{c.title}</CardTitle>
                <CardDescription className="line-clamp-2">{c.description}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-1.5 text-sm">
                {!staff && (
                  <p className="flex items-center gap-2">
                    <GraduationCap className="h-4 w-4 text-muted-foreground" /> {c.teacherName}
                  </p>
                )}
                {c.schedule && (
                  <p className="flex items-center gap-2 text-muted-foreground">
                    <CalendarClock className="h-4 w-4" /> {c.schedule}
                  </p>
                )}
                <p className="flex items-center gap-2 text-muted-foreground">
                  <Users className="h-4 w-4" /> {c.studentIds.length} students
                  {staff && <span className="ml-auto font-mono text-xs">Join code: {c.joinCode}</span>}
                </p>
              </CardContent>
              <CardFooter className="mt-auto">
                <Button asChild className="w-full">
                  <Link href={`/courses/${c.id}`}>Open course</Link>
                </Button>
              </CardFooter>
            </Card>
          ))}
        </div>
      )}

      {staff && <CreateCourseDialog open={createOpen} onOpenChange={setCreateOpen} />}
    </div>
  );
}

function CreateCourseDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { user, firestore, profile } = useProfile();
  const { toast } = useToast();
  const [code, setCode] = useState('');
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState<string>(subjects[0]);
  const [description, setDescription] = useState('');
  const [schedule, setSchedule] = useState('');
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (!firestore || !user || code.trim().length < 3 || title.trim().length < 3) return;
    setBusy(true);
    try {
      const joinCode = randomJoinCode();
      await addDoc(collection(firestore, 'courses'), {
        code: code.trim().toUpperCase(),
        title: title.trim(),
        subject,
        description: description.trim(),
        schedule: schedule.trim(),
        teacherId: user.uid,
        teacherName: profile?.name || 'Teacher',
        studentIds: [],
        joinCode,
        createdAt: serverTimestamp(),
      });
      toast({ title: 'Course created', description: `Share join code ${joinCode} with your students.` });
      onOpenChange(false);
      setCode('');
      setTitle('');
      setDescription('');
      setSchedule('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New course</DialogTitle>
          <DialogDescription>Students join with the code generated for this course.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="c-code">Course code</Label>
            <Input id="c-code" value={code} onChange={e => setCode(e.target.value)} placeholder="PHY101" />
          </div>
          <div className="space-y-1">
            <Label>Subject</Label>
            <Select value={subject} onValueChange={setSubject}>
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
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor="c-title">Title</Label>
            <Input id="c-title" value={title} onChange={e => setTitle(e.target.value)} placeholder="Mechanics" />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor="c-desc">Description</Label>
            <Textarea id="c-desc" value={description} onChange={e => setDescription(e.target.value)} />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor="c-sched">Schedule (optional)</Label>
            <Input id="c-sched" value={schedule} onChange={e => setSchedule(e.target.value)} placeholder="Mon, Wed 9:00 AM · LH-201" />
          </div>
        </div>
        <DialogFooter>
          <Button onClick={create} disabled={busy || code.trim().length < 3 || title.trim().length < 3}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Create course
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
