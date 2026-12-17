'use client';

import Link from 'next/link';
import { MessageCircle } from 'lucide-react';
import { Button, type ButtonProps } from '@/components/ui/button';

/** Opens (or starts) a direct chat with a user. `context` shows what it's about, e.g. an event. */
export function MessageButton({
  userId,
  context,
  size = 'sm',
  variant = 'outline',
  label = 'Message',
}: {
  userId: string;
  context?: string;
  size?: ButtonProps['size'];
  variant?: ButtonProps['variant'];
  label?: string;
}) {
  const href = `/messages?to=${encodeURIComponent(userId)}${context ? `&ctx=${encodeURIComponent(context)}` : ''}`;
  return (
    <Button asChild size={size} variant={variant} className="gap-1.5">
      <Link href={href}>
        <MessageCircle className="h-4 w-4" /> {label}
      </Link>
    </Button>
  );
}
