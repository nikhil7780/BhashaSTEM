'use client';

import { getAuth } from 'firebase/auth';

export class AiRequestError extends Error {
  constructor(message: string, public status: number) {
    super(message);
    this.name = 'AiRequestError';
  }
}

/**
 * Calls one of the /api/ai/* routes as the signed-in user.
 * Throws AiRequestError with a user-friendly message on failure.
 */
export async function callAi<T>(route: string, body: unknown): Promise<T> {
  const user = getAuth().currentUser;
  if (!user) throw new AiRequestError('Please sign in again.', 401);
  const token = await user.getIdToken();

  let res: Response;
  try {
    res = await fetch(`/api/ai/${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
  } catch {
    throw new AiRequestError('Network error. Check your connection and try again.', 0);
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new AiRequestError(data?.error || `Request failed (${res.status}).`, res.status);
  return data as T;
}
