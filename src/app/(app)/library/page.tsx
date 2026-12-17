'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BookOpen, Loader2 } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';

export default function LibraryRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace('/courses');
  }, [router]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center p-6">
      <Card className="max-w-md text-center">
        <CardContent className="space-y-4 p-8">
          <BookOpen className="mx-auto h-10 w-10 text-primary" />
          <p className="font-medium">Content Library lives inside each course</p>
          <p className="text-sm text-muted-foreground">
            Open a course in My Courses to upload or watch its lessons.
          </p>
          <Button asChild className="gap-2">
            <Link href="/courses">
              <Loader2 className="h-4 w-4 animate-spin" /> Going to My Courses
            </Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
