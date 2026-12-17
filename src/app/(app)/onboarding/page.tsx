'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { doc, updateDoc } from 'firebase/firestore';
import { Loader2, Sparkles } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { useProfile } from '@/hooks/use-profile';
import { ChipSelect } from '@/components/engagement/chip-select';
import {
  BRANCH_OPTIONS,
  INTEREST_OPTIONS,
  SKILL_OPTIONS,
  STYLE_OPTIONS,
  TEACHER_SKILL_OPTIONS,
  isStaff,
  type ExplanationStyle,
} from '@/lib/engagement/profile';
import { languages } from '@/lib/data';

const LEARNING_LANGUAGES = Array.from(new Set([...languages, 'Telugu']));

function OnboardingForm() {
  const router = useRouter();
  const params = useSearchParams();
  const isWelcome = params.get('welcome') === '1';
  const { toast } = useToast();
  const { user, firestore, profile, isLoading } = useProfile();

  const [storedRole, setStoredRole] = useState<string | null>(null);
  const [year, setYear] = useState<string>('');
  const [branch, setBranch] = useState<string>('');
  const [interests, setInterests] = useState<string[]>([]);
  const [favourites, setFavourites] = useState('');
  const [skills, setSkills] = useState<string[]>([]);
  const [style, setStyle] = useState<ExplanationStyle>('real-world');
  const [learningLanguage, setLearningLanguage] = useState('English');
  const [goals, setGoals] = useState('');
  const [showInterests, setShowInterests] = useState(false);
  const [saving, setSaving] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setStoredRole(localStorage.getItem('userType'));
  }, []);

  useEffect(() => {
    if (!profile || hydrated) return;
    setYear(profile.year ? String(profile.year) : '');
    setBranch(profile.branch || '');
    setInterests(profile.interests || []);
    setFavourites(profile.favourites || '');
    setSkills(profile.skills || []);
    setStyle(profile.explanationStyle || 'real-world');
    setLearningLanguage(profile.learningLanguage || 'English');
    setGoals(profile.goals || '');
    setShowInterests(!!profile.showInterestsOnProfile);
    setHydrated(true);
  }, [profile, hydrated]);

  const effectiveRole = profile?.userType ?? storedRole;
  const isTeacherUser = isStaff(effectiveRole);
  const isStudent = !isTeacherUser && effectiveRole !== 'alumni';
  const isAlumni = effectiveRole === 'alumni';

  const handleSave = async () => {
    if (!user || !firestore) return;
    if (isTeacherUser) {
      if (skills.length === 0) {
        toast({
          variant: 'destructive',
          title: 'Pick at least one skill',
          description: 'Select the subjects or teaching skills you handle.',
        });
        return;
      }
    } else if (interests.length === 0) {
      toast({
        variant: 'destructive',
        title: 'Pick at least one interest',
        description: 'We use it to explain concepts your way.',
      });
      return;
    }

    setSaving(true);
    try {
      const payload = isTeacherUser
        ? {
            branch: branch || null,
            skills,
            learningLanguage,
            goals: goals.trim(),
            profileCompletedAt: profile?.profileCompletedAt || new Date().toISOString(),
          }
        : {
            year: year ? Number(year) : null,
            branch: branch || null,
            interests,
            favourites: favourites.trim(),
            skills,
            explanationStyle: style,
            learningLanguage,
            goals: goals.trim(),
            showInterestsOnProfile: showInterests,
            profileCompletedAt: profile?.profileCompletedAt || new Date().toISOString(),
          };
      await updateDoc(doc(firestore, 'users', user.uid), payload);
      toast({
        title: 'Profile saved',
        description: isTeacherUser
          ? 'Your teaching skills and department are updated.'
          : 'Your lessons, Bytes and event matches now use it.',
      });
      router.push('/dashboard');
    } catch (e) {
      console.error(e);
      toast({ variant: 'destructive', title: 'Could not save', description: 'Please try again.' });
    } finally {
      setSaving(false);
    }
  };

  if (isLoading && !profile) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-4 md:p-8">
      <div>
        <h1 className="flex items-center gap-2 font-headline text-3xl font-bold">
          <Sparkles className="h-7 w-7 text-primary" />
          {isTeacherUser
            ? isWelcome
              ? 'Welcome! Set up your teaching profile'
              : 'Your teaching profile'
            : isWelcome
              ? 'Welcome! Make BhashaSTEM yours'
              : 'Your learning profile'}
        </h1>
        <p className="mt-1 text-muted-foreground">
          {isTeacherUser
            ? 'Select your teaching skills, subject specializations, and department.'
            : 'About 30 seconds. We use this to explain concepts through things you love, match you to hackathon teams and pick the right events.'}
        </p>
      </div>

      {!isTeacherUser && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">What do you love?</CardTitle>
            <CardDescription>"Explain it my way" turns physics, maths and code into these.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <ChipSelect options={INTEREST_OPTIONS} value={interests} onChange={setInterests} max={6} placeholder="e.g. Volleyball" />
            <div className="space-y-2">
              <Label htmlFor="favourites">Favourites (optional)</Label>
              <Input
                id="favourites"
                value={favourites}
                onChange={e => setFavourites(e.target.value)}
                placeholder="e.g. RCB, Interstellar, Valorant, AR Rahman"
                maxLength={200}
              />
            </div>
            <div className="flex items-center gap-3">
              <Switch id="show-interests" checked={showInterests} onCheckedChange={setShowInterests} />
              <Label htmlFor="show-interests" className="font-normal">
                Show my interests on my public profile
              </Label>
            </div>
          </CardContent>
        </Card>
      )}

      {!isTeacherUser && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">How should we explain things?</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-6 md:grid-cols-2">
            <RadioGroup value={style} onValueChange={v => setStyle(v as ExplanationStyle)} className="space-y-2">
              {STYLE_OPTIONS.map(o => (
                <Label
                  key={o.value}
                  htmlFor={`style-${o.value}`}
                  className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 font-normal hover:bg-muted"
                >
                  <RadioGroupItem id={`style-${o.value}`} value={o.value} className="mt-1" />
                  <span>
                    <span className="block font-medium">{o.label}</span>
                    <span className="text-xs text-muted-foreground">{o.hint}</span>
                  </span>
                </Label>
              ))}
            </RadioGroup>
            <div className="space-y-2">
              <Label>Learning language</Label>
              <Select value={learningLanguage} onValueChange={setLearningLanguage}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LEARNING_LANGUAGES.map(l => (
                    <SelectItem key={l} value={l}>
                      {l}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Explanations, Bytes and the newsletter use this language.</p>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">
            {isTeacherUser ? 'Department & teaching language' : isAlumni ? 'Your background' : 'About your studies'}
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          {isStudent && (
            <div className="space-y-2">
              <Label>Year</Label>
              <Select value={year} onValueChange={setYear}>
                <SelectTrigger>
                  <SelectValue placeholder="Select year" />
                </SelectTrigger>
                <SelectContent>
                  {[1, 2, 3, 4].map(y => (
                    <SelectItem key={y} value={String(y)}>
                      Year {y}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Years 3-4 can mentor juniors as Seniors.</p>
            </div>
          )}
          <div className="space-y-2">
            <Label>{isTeacherUser ? 'Department' : 'Branch'}</Label>
            <Select value={branch} onValueChange={setBranch}>
              <SelectTrigger>
                <SelectValue placeholder={isTeacherUser ? 'Select department' : 'Select branch'} />
              </SelectTrigger>
              <SelectContent>
                {BRANCH_OPTIONS.map(b => (
                  <SelectItem key={b} value={b}>
                    {b}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {isTeacherUser && (
            <div className="space-y-2">
              <Label>Preferred teaching language</Label>
              <Select value={learningLanguage} onValueChange={setLearningLanguage}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LEARNING_LANGUAGES.map(l => (
                    <SelectItem key={l} value={l}>
                      {l}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">{isTeacherUser ? 'Your teaching & subject skills' : 'Skills'}</CardTitle>
          <CardDescription>
            {isTeacherUser
              ? 'Choose your subject areas, technical skills, and teaching methods (or add your own).'
              : 'Used to suggest hackathon teammates who complement you.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <ChipSelect
            options={isTeacherUser ? TEACHER_SKILL_OPTIONS : SKILL_OPTIONS}
            value={skills}
            onChange={setSkills}
            max={isTeacherUser ? 12 : 10}
            placeholder={isTeacherUser ? 'e.g. Thermodynamics, Quantum Computing' : 'e.g. Flutter'}
          />
          <div className="space-y-2">
            <Label htmlFor="goals">{isTeacherUser ? 'Teaching focus (optional)' : 'Goals (optional)'}</Label>
            <Textarea
              id="goals"
              value={goals}
              onChange={e => setGoals(e.target.value)}
              placeholder={
                isTeacherUser
                  ? 'e.g. Interactive vernacular physics modules, lab workshops, assessment design'
                  : 'e.g. Crack GATE, build an ML project, get an internship'
              }
              maxLength={300}
            />
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-end gap-3 pb-8">
        {isWelcome && (
          <Button variant="ghost" onClick={() => router.push('/dashboard')}>
            Skip for now
          </Button>
        )}
        <Button onClick={handleSave} disabled={saving} size="lg">
          {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Save profile
        </Button>
      </div>
    </div>
  );
}

export default function OnboardingPage() {
  return (
    <Suspense fallback={<div className="p-8">Loading...</div>}>
      <OnboardingForm />
    </Suspense>
  );
}
