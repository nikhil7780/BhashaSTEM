'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  MessageCircle,
  Sparkles,
  Search,
  Rss,
  Zap,
  Target,
  School,
  BookOpen,
  MessagesSquare,
} from 'lucide-react';
import { UnreadBadge } from '@/components/engagement/unread-badge';
import {
  SidebarProvider,
  Sidebar,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarHeader,
  SidebarFooter,
  SidebarContent,
  SidebarInset,
} from '@/components/ui/sidebar';
import { Header } from '@/components/common/Header';
import { cn } from '@/lib/utils';
import { FirebaseClientProvider, useUser } from '@/firebase';
import { useProfile } from '@/hooks/use-profile';
import { isStaff } from '@/lib/engagement/profile';
import { useRouter } from 'next/navigation';

const TEACHER_HIDDEN_ROUTES = new Set([
  '/quests',
  '/search',
  '/messages',
  '/ask',
  '/recommendations',
]);

const TEACHER_HIDDEN_CAMPUS_ROUTES = ['/campus/mentors', '/campus/qa'];

const navItems = [
  {
    href: '/dashboard',
    icon: LayoutDashboard,
    label: 'Dashboard',
  },
  {
    href: '/courses',
    icon: BookOpen,
    label: 'My Courses',
  },
  {
    href: '/bytes',
    icon: Zap,
    label: 'Bytes',
  },
  {
    href: '/quests',
    icon: Target,
    label: 'Quests & Leagues',
  },
  {
    href: '/campus',
    icon: School,
    label: 'Campus',
  },
  {
    href: '/feed',
    icon: Rss,
    label: 'Feed',
  },
  {
    href: '/search',
    icon: Search,
    label: 'Find People',
  },
  {
    href: '/messages',
    icon: MessagesSquare,
    label: 'Messages',
  },
  {
    href: '/ask',
    icon: MessageCircle,
    label: 'Ask AI',
  },
  {
    href: '/recommendations',
    icon: Sparkles,
    label: 'Get Recommendations',
  },
];

function AppNavigation({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { user, isUserLoading } = useUser();
  const { profile } = useProfile();
  const router = useRouter();
  const [storedRole, setStoredRole] = React.useState<string | null>(null);

  React.useEffect(() => {
    setStoredRole(localStorage.getItem('userType'));
  }, []);

  const role = profile?.userType ?? storedRole;
  const staff = isStaff(role);

  React.useEffect(() => {
    if (!isUserLoading && !user) {
      router.push('/login');
    }
  }, [user, isUserLoading, router]);

  React.useEffect(() => {
    if (pathname === '/quizzes' || pathname === '/quizzes/' || pathname.startsWith('/library')) {
      router.replace('/courses');
      return;
    }
    if (!staff) return;
    if (TEACHER_HIDDEN_CAMPUS_ROUTES.some(r => pathname.startsWith(r))) {
      router.replace('/campus');
    } else if (Array.from(TEACHER_HIDDEN_ROUTES).some(r => pathname.startsWith(r))) {
      router.replace('/dashboard');
    }
  }, [staff, pathname, router]);

  if (isUserLoading) {
    // You can show a loading spinner here
    return (
      <div className="flex h-screen w-full items-center justify-center">
        Loading...
      </div>
    );
  }

  if (!user) {
    return null;
  }

  const visibleNavItems = staff
    ? navItems.filter(item => !TEACHER_HIDDEN_ROUTES.has(item.href))
    : navItems;

  return (
    <SidebarProvider>
      <Sidebar
        variant="sidebar"
        collapsible="icon"
        className="border-sidebar-border"
      >
        <SidebarContent>
          <SidebarHeader className="p-4">
            <div
              className={cn(
                'flex items-center gap-2',
                'group-data-[collapsible=icon]:hidden'
              )}
            >
              <h2 className="font-headline text-2xl font-semibold text-sidebar-primary">
                BhashaSTEM
              </h2>
            </div>
          </SidebarHeader>

          <SidebarMenu>
            {visibleNavItems.map(item => (
              <SidebarMenuItem key={item.href}>
                <SidebarMenuButton
                  isActive={pathname.startsWith(item.href)}
                  tooltip={{ children: item.label }}
                  asChild
                >
                  <Link href={item.href}>
                    <item.icon />
                    <span>{item.label}</span>
                    {item.href === '/messages' && <UnreadBadge />}
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarContent>
        <SidebarFooter>{/* Footer content if any */}</SidebarFooter>
      </Sidebar>
      <SidebarInset>
        <Header />
        <main className="flex-1 overflow-auto">{children}</main>
      </SidebarInset>
    </SidebarProvider>
  );
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <FirebaseClientProvider>
      <AppNavigation>{children}</AppNavigation>
    </FirebaseClientProvider>
  );
}

