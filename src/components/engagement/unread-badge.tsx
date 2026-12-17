'use client';

import { collection, query, where } from 'firebase/firestore';
import { useCollection, useMemoFirebase } from '@/firebase';
import { useProfile } from '@/hooks/use-profile';
import { isUnread, type Conversation } from '@/lib/engagement/messages';

/** Count of conversations with unread messages, for the sidebar. */
export function UnreadBadge() {
  const { user, firestore } = useProfile();
  const q = useMemoFirebase(
    () => (firestore && user ? query(collection(firestore, 'conversations'), where('participants', 'array-contains', user.uid)) : null),
    [firestore, user]
  );
  const { data } = useCollection<Omit<Conversation, 'id'>>(q);
  const n = user ? ((data || []) as Conversation[]).filter(c => isUnread(c, user.uid)).length : 0;
  if (!n) return null;
  return (
    <span className="ml-auto rounded-full bg-primary px-1.5 text-[10px] font-bold leading-4 text-primary-foreground group-data-[collapsible=icon]:hidden">
      {n}
    </span>
  );
}
