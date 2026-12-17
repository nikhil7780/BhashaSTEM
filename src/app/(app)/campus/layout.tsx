'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { CalendarDays, GraduationCap, MessagesSquare, Newspaper } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useProfile } from '@/hooks/use-profile';
import { isStaff } from '@/lib/engagement/profile';

const tabs = [
  { href: '/campus', label: 'Events & Hackathons', icon: CalendarDays, exact: false, match: (p: string) => p === '/campus' || p.startsWith('/campus/events') },
  { href: '/campus/mentors', label: 'Alumni & Seniors', icon: GraduationCap, teacherHidden: true, match: (p: string) => p.startsWith('/campus/mentors') },
  { href: '/campus/qa', label: 'Ask a Senior', icon: MessagesSquare, teacherHidden: true, match: (p: string) => p.startsWith('/campus/qa') },
  { href: '/campus/newsletter', label: 'Newsletter', icon: Newspaper, match: (p: string) => p.startsWith('/campus/newsletter') },
];

export default function CampusLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { profile } = useProfile();
  const [storedRole, setStoredRole] = useState<string | null>(null);
  useEffect(() => {
    setStoredRole(localStorage.getItem('userType'));
  }, []);

  const staff = isStaff(profile?.userType ?? storedRole);
  const visibleTabs = staff ? tabs.filter(t => !t.teacherHidden) : tabs;

  return (
    <div className="space-y-6 p-4 md:p-8">
      <div>
        <h1 className="font-headline text-3xl font-bold">Campus</h1>
        <p className="text-muted-foreground">
          {staff
            ? 'Post events, manage student teams and publish the weekly newsletter.'
            : "Events, teammates, mentors and what's happening this week."}
        </p>
      </div>
      <nav className="flex gap-1 overflow-x-auto rounded-lg border bg-muted/40 p-1">
        {visibleTabs.map(t => (
          <Link
            key={t.href}
            href={t.href}
            className={cn(
              'flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors',
              t.match(pathname) ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <t.icon className="h-4 w-4" />
            {t.label}
          </Link>
        ))}
      </nav>
      {children}
    </div>
  );
}
