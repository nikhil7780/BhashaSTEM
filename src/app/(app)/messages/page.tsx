'use client';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { collection, doc, getDoc, orderBy, query, where } from 'firebase/firestore';
import { ArrowLeft, Loader2, MessageCircle, Send, Users } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';
import { useCollection, useMemoFirebase } from '@/firebase';
import { useProfile } from '@/hooks/use-profile';
import { useToast } from '@/hooks/use-toast';
import {
  isUnread,
  markRead,
  openConversation,
  sendMessage,
  type Conversation,
  type Message,
} from '@/lib/engagement/messages';

function timeLabel(t?: { seconds: number } | null) {
  if (!t) return '';
  const d = new Date(t.seconds * 1000);
  const today = new Date();
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function MessagesInner() {
  const router = useRouter();
  const params = useSearchParams();
  const { user, firestore, profile } = useProfile();
  const { toast } = useToast();
  const [activeId, setActiveId] = useState<string | null>(params.get('c'));
  const [opening, setOpening] = useState(false);

  const convQuery = useMemoFirebase(
    () => (firestore && user ? query(collection(firestore, 'conversations'), where('participants', 'array-contains', user.uid)) : null),
    [firestore, user]
  );
  const { data: convData, isLoading } = useCollection<Omit<Conversation, 'id'>>(convQuery);
  const conversations = useMemo(
    () =>
      ((convData || []) as Conversation[]).sort(
        (a, b) => (b.lastMessageAt?.seconds ?? Number.MAX_SAFE_INTEGER) - (a.lastMessageAt?.seconds ?? Number.MAX_SAFE_INTEGER)
      ),
    [convData]
  );

  // /messages?to=<uid>&ctx=<context>: open (or create) the conversation with that person.
  useEffect(() => {
    const to = params.get('to');
    if (!to || !firestore || !user || !profile || to === user.uid) return;
    setOpening(true);
    (async () => {
      try {
        const other = await getDoc(doc(firestore, 'users', to));
        const otherName = (other.data()?.name as string) || 'User';
        const id = await openConversation(firestore, { uid: user.uid, name: profile.name }, { uid: to, name: otherName }, params.get('ctx') || undefined);
        setActiveId(id);
        router.replace(`/messages?c=${id}`);
      } catch (e) {
        console.error(e);
        toast({ variant: 'destructive', title: 'Could not open the chat' });
      } finally {
        setOpening(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, firestore, user?.uid, profile?.name]);

  const active = conversations.find(c => c.id === activeId) || null;

  return (
    <div className="p-4 md:p-8">
      <div className="mb-4">
        <h1 className="flex items-center gap-2 font-headline text-3xl font-bold">
          <MessageCircle className="h-7 w-7 text-primary" /> Messages
        </h1>
        <p className="text-muted-foreground">Talk to teammates, mentors and classmates.</p>
      </div>
      <Card className="grid h-[calc(100vh-14rem)] min-h-[480px] overflow-hidden md:grid-cols-[320px_1fr]">
        <div className={cn('flex flex-col border-r', active && 'hidden md:flex')}>
          <div className="border-b p-3 text-sm font-medium text-muted-foreground">Conversations</div>
          <div className="flex-1 overflow-y-auto">
            {isLoading || opening ? (
              <div className="flex justify-center p-6">
                <Loader2 className="h-5 w-5 animate-spin" />
              </div>
            ) : conversations.length === 0 ? (
              <div className="space-y-3 p-6 text-center text-sm text-muted-foreground">
                <p>No conversations yet.</p>
                <Button asChild size="sm" variant="outline" className="gap-1">
                  <Link href="/search">
                    <Users className="h-4 w-4" /> Find your people
                  </Link>
                </Button>
              </div>
            ) : (
              conversations.map(c => {
                const otherId = c.participants.find(p => p !== user?.uid) || '';
                const name = c.names?.[otherId] || 'User';
                const unread = user ? isUnread(c, user.uid) : false;
                return (
                  <button
                    key={c.id}
                    onClick={() => {
                      setActiveId(c.id);
                      router.replace(`/messages?c=${c.id}`);
                    }}
                    className={cn('flex w-full items-center gap-3 border-b px-3 py-3 text-left hover:bg-muted/50', c.id === activeId && 'bg-muted')}
                  >
                    <Avatar className="h-10 w-10">
                      <AvatarFallback>{name.charAt(0)}</AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className={cn('truncate text-sm', unread ? 'font-bold' : 'font-medium')}>{name}</p>
                        <span className="shrink-0 text-[11px] text-muted-foreground">{timeLabel(c.lastMessageAt)}</span>
                      </div>
                      <p className={cn('truncate text-xs', unread ? 'text-foreground' : 'text-muted-foreground')}>
                        {c.lastMessage || (c.context ? `About ${c.context}` : 'Say hi 👋')}
                      </p>
                    </div>
                    {unread && <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-primary" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
        <div className={cn('flex min-h-0 flex-col', !active && 'hidden md:flex')}>
          {active ? (
            <ChatPane conversation={active} onBack={() => setActiveId(null)} />
          ) : (
            <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted-foreground">Select a conversation</div>
          )}
        </div>
      </Card>
    </div>
  );
}

function ChatPane({ conversation, onBack }: { conversation: Conversation; onBack: () => void }) {
  const { user, firestore } = useProfile();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const otherId = conversation.participants.find(p => p !== user?.uid) || '';
  const otherName = conversation.names?.[otherId] || 'User';

  const msgQuery = useMemoFirebase(
    () => (firestore ? query(collection(firestore, 'conversations', conversation.id, 'messages'), orderBy('createdAt', 'asc')) : null),
    [firestore, conversation.id]
  );
  const { data: messages } = useCollection<Omit<Message, 'id'>>(msgQuery);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
    if (firestore && user && isUnread(conversation, user.uid)) markRead(firestore, conversation.id, user.uid);
  }, [messages?.length, conversation, firestore, user]);

  const send = async () => {
    if (!firestore || !user || !text.trim()) return;
    setSending(true);
    const t = text;
    setText('');
    try {
      await sendMessage(firestore, conversation.id, user.uid, t);
    } catch (e) {
      console.error(e);
      setText(t);
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <div className="flex items-center gap-3 border-b p-3">
        <Button size="icon" variant="ghost" className="md:hidden" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <Avatar className="h-9 w-9">
          <AvatarFallback>{otherName.charAt(0)}</AvatarFallback>
        </Avatar>
        <div className="min-w-0">
          <Link href={`/profile?id=${otherId}`} className="font-medium hover:underline">
            {otherName}
          </Link>
          {conversation.context && <p className="truncate text-xs text-muted-foreground">About {conversation.context}</p>}
        </div>
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto p-4">
        {(messages || []).length === 0 && (
          <p className="pt-10 text-center text-sm text-muted-foreground">
            Start the conversation with {otherName.split(' ')[0]}.{conversation.context ? ` (re: ${conversation.context})` : ''}
          </p>
        )}
        {(messages || []).map(m => {
          const mine = m.senderId === user?.uid;
          return (
            <div key={m.id} className={cn('flex', mine ? 'justify-end' : 'justify-start')}>
              <div className={cn('max-w-[75%] rounded-2xl px-3 py-2 text-sm', mine ? 'rounded-br-sm bg-primary text-primary-foreground' : 'rounded-bl-sm bg-muted')}>
                <p className="whitespace-pre-wrap break-words">{m.text}</p>
                <p className={cn('mt-0.5 text-[10px]', mine ? 'text-primary-foreground/70' : 'text-muted-foreground')}>{timeLabel(m.createdAt)}</p>
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>
      <form
        className="flex gap-2 border-t p-3"
        onSubmit={e => {
          e.preventDefault();
          send();
        }}
      >
        <Input value={text} onChange={e => setText(e.target.value)} placeholder={`Message ${otherName.split(' ')[0]}…`} maxLength={2000} />
        <Button type="submit" size="icon" disabled={sending || !text.trim()} aria-label="Send">
          <Send className="h-4 w-4" />
        </Button>
      </form>
    </>
  );
}

export default function MessagesPage() {
  return (
    <Suspense fallback={<Loader2 className="m-8 h-6 w-6 animate-spin" />}>
      <MessagesInner />
    </Suspense>
  );
}
