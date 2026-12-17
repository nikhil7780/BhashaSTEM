'use client';

import { doc } from 'firebase/firestore';
import { useDoc, useFirestore, useMemoFirebase, useUser } from '@/firebase';
import type { UserProfile } from '@/lib/engagement/profile';

/** The signed-in user's Firestore profile, live. */
export function useProfile() {
  const { user, isUserLoading } = useUser();
  const firestore = useFirestore();
  const ref = useMemoFirebase(
    () => (firestore && user ? doc(firestore, 'users', user.uid) : null),
    [firestore, user]
  );
  const { data, isLoading, error } = useDoc<UserProfile>(ref);
  return {
    user,
    firestore,
    profile: data as (UserProfile & { id: string }) | null,
    isLoading: isUserLoading || isLoading,
    error,
  };
}
