'use client';

import Link from 'next/link';
import { Flame, GraduationCap } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { isStaff, roleLabel, type UserProfile } from '@/lib/engagement/profile';
import { displayStreak } from '@/lib/engagement/gamification';

/** Role, studies/department, skills, and (for non-teachers) interests and streak on a profile. */
export function ProfileExtras({ profile, isOwn }: { profile: Partial<UserProfile>; isOwn: boolean }) {
  const staff = isStaff(profile.userType);
  const showInterests = !staff && (isOwn || profile.showInterestsOnProfile);
  const streak = staff ? 0 : displayStreak(profile);
  return (
    <div className="mt-4 space-y-3 border-t pt-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary" className="gap-1">
          <GraduationCap className="h-3 w-3" /> {roleLabel(profile as UserProfile)}
        </Badge>
        {profile.branch && (
          <span className="text-muted-foreground">
            {profile.branch}
            {!staff && profile.year ? ` · Year ${profile.year}` : ''}
          </span>
        )}
        {!staff && streak > 0 && (
          <Badge variant="outline" className="gap-1">
            <Flame className="h-3 w-3 text-orange-500" /> {streak}-day streak
          </Badge>
        )}
      </div>
      {(profile.skills?.length ?? 0) > 0 && (
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {staff ? 'Teaching Skills' : 'Skills'}
          </p>
          <div className="flex flex-wrap gap-1">
            {profile.skills!.map(s => (
              <Badge key={s} variant="outline" className="font-normal">
                {s}
              </Badge>
            ))}
          </div>
        </div>
      )}
      {showInterests && (profile.interests?.length ?? 0) > 0 && (
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Interests{isOwn && !profile.showInterestsOnProfile ? ' (only you can see these)' : ''}
          </p>
          <div className="flex flex-wrap gap-1">
            {profile.interests!.map(s => (
              <Badge key={s} variant="secondary" className="font-normal">
                {s}
              </Badge>
            ))}
          </div>
        </div>
      )}
      {isOwn && (
        <Link href="/onboarding" className="inline-block text-xs text-primary hover:underline">
          {staff ? 'Edit teaching profile' : 'Edit learning profile'}
        </Link>
      )}
    </div>
  );
}
