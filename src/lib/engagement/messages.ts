// One-to-one messaging between users.
// conversations/{a_b}  (a < b, the two uids) { participants, names, lastMessage, lastMessageAt, lastSenderId, lastReadAt }
// conversations/{a_b}/messages/{id}  { senderId, text, createdAt }

import {
  Firestore,
  addDoc,
  collection,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';

export interface Conversation {
  id: string;
  participants: string[];
  names: Record<string, string>;
  lastMessage?: string;
  lastMessageAt?: { seconds: number; nanoseconds: number } | null;
  lastSenderId?: string;
  lastReadAt?: Record<string, { seconds: number; nanoseconds: number } | null>;
  context?: string; // e.g. "HackBhasha 2027"
}

export interface Message {
  id: string;
  senderId: string;
  text: string;
  createdAt?: { seconds: number; nanoseconds: number } | null;
}

export function conversationId(a: string, b: string): string {
  return [a, b].sort().join('_');
}

/** Creates the conversation if needed and returns its id. */
export async function openConversation(
  firestore: Firestore,
  me: { uid: string; name: string },
  other: { uid: string; name: string },
  context?: string
): Promise<string> {
  const id = conversationId(me.uid, other.uid);
  const ref = doc(firestore, 'conversations', id);
  const snap = await getDoc(ref).catch(() => null);
  if (!snap?.exists()) {
    await setDoc(ref, {
      participants: [me.uid, other.uid].sort(),
      names: { [me.uid]: me.name, [other.uid]: other.name },
      lastMessage: '',
      lastMessageAt: null,
      lastSenderId: '',
      lastReadAt: {},
      context: context || '',
      createdAt: serverTimestamp(),
    });
  }
  return id;
}

export async function sendMessage(firestore: Firestore, conversation: string, senderId: string, text: string) {
  const clean = text.trim().slice(0, 2000);
  if (!clean) return;
  await addDoc(collection(firestore, 'conversations', conversation, 'messages'), {
    senderId,
    text: clean,
    createdAt: serverTimestamp(),
  });
  await updateDoc(doc(firestore, 'conversations', conversation), {
    lastMessage: clean.slice(0, 140),
    lastMessageAt: serverTimestamp(),
    lastSenderId: senderId,
    [`lastReadAt.${senderId}`]: serverTimestamp(),
  });
}

export function markRead(firestore: Firestore, conversation: string, uid: string) {
  return updateDoc(doc(firestore, 'conversations', conversation), { [`lastReadAt.${uid}`]: serverTimestamp() }).catch(() => {});
}

export function isUnread(c: Conversation, uid: string): boolean {
  if (!c.lastMessageAt || !c.lastSenderId || c.lastSenderId === uid) return false;
  const read = c.lastReadAt?.[uid];
  return !read || read.seconds < c.lastMessageAt.seconds;
}
