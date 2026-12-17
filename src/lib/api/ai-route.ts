import { NextResponse } from 'next/server';
import type { ZodTypeAny, infer as ZodInfer } from 'zod';
import { AI_PROVIDER } from '@/ai/genkit';
import { getRequestUser, type RequestUser } from './server-auth';

// ---------- Rate limiting ----------
// Fixed one-minute windows per user and route. In-memory, so on serverless
// each instance counts separately: a guard against runaway loops and abuse,
// not exact quota accounting.

const windows = new Map<string, { start: number; count: number }>();

export function checkRateLimit(key: string, perMinute: number): { ok: boolean; retryAfter: number } {
  const now = Date.now();
  const w = windows.get(key);
  if (!w || now - w.start >= 60_000) {
    windows.set(key, { start: now, count: 1 });
    if (windows.size > 5000) {
      windows.forEach((v, k) => {
        if (now - v.start >= 60_000) windows.delete(k);
      });
    }
    return { ok: true, retryAfter: 0 };
  }
  if (w.count >= perMinute) return { ok: false, retryAfter: Math.ceil((60_000 - (now - w.start)) / 1000) };
  w.count++;
  return { ok: true, retryAfter: 0 };
}

// ---------- Error classification ----------

function errorText(e: unknown): string {
  const err = e as { message?: string; status?: unknown; code?: unknown };
  return `${err?.status ?? ''} ${err?.code ?? ''} ${err?.message ?? String(e)}`;
}

export function isRetryable(e: unknown): boolean {
  return /\b429\b|RESOURCE_EXHAUSTED|\b503\b|UNAVAILABLE|overloaded|ECONNRESET|ETIMEDOUT/i.test(errorText(e));
}

function isConfigError(e: unknown): boolean {
  return /PERMISSION_DENIED|has not been used in project|is disabled|invalid_grant|account not found|API key not valid|UNAUTHENTICATED|billing/i.test(
    errorText(e)
  );
}

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

/**
 * Retries rate-limit and "high demand" errors with exponential backoff
 * (one retry after 2s). Model-level fallback in src/ai/genkit.ts already tries
 * several free models, so this only covers a fully busy moment.
 */
export async function withRetry<T>(fn: () => Promise<T>, retries = 1, delayMs = 2000): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (retries > 0 && isRetryable(e)) {
      await wait(delayMs);
      return withRetry(fn, retries - 1, delayMs * 2);
    }
    throw e;
  }
}

// ---------- Route factory ----------

export interface AiRouteOptions<S extends ZodTypeAny, R> {
  /** Name used in logs and the rate-limit key. */
  name: string;
  /** Input schema; the request body is validated against it. */
  schema: S;
  /** Requests per user per minute. */
  perMinute: number;
  handler: (input: ZodInfer<S>, user: RequestUser) => Promise<R>;
}

/**
 * Builds a POST handler for an AI feature: requires a signed-in Firebase
 * user, validates the JSON body, rate-limits per user, retries transient AI
 * errors and maps failures to clear HTTP errors.
 */
export function aiRoute<S extends ZodTypeAny, R>(opts: AiRouteOptions<S, R>) {
  return async function POST(req: Request) {
    const user = await getRequestUser(req);
    if (!user) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });

    if (AI_PROVIDER === 'none') {
      return NextResponse.json(
        { error: 'AI is not configured on the server. Set GEMINI_API_KEY, GROQ_API_KEY, or GOOGLE_SERVICE_ACCOUNT_JSON.' },
        { status: 503 }
      );
    }

    const limit = checkRateLimit(`${opts.name}:${user.uid}`, opts.perMinute);
    if (!limit.ok) {
      return NextResponse.json(
        { error: `Too many requests. Try again in ${limit.retryAfter}s.` },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfter) } }
      );
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Request body must be JSON.' }, { status: 400 });
    }
    const parsed = opts.schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid input.', details: parsed.error.flatten() }, { status: 400 });
    }

    const started = Date.now();
    try {
      const result = await withRetry(() => opts.handler(parsed.data, user));
      console.log(`[api/ai/${opts.name}] ok in ${Date.now() - started}ms`);
      return NextResponse.json(result);
    } catch (e) {
      console.error(`[api/ai/${opts.name}] failed after ${Date.now() - started}ms:`, errorText(e));
      if (isRetryable(e)) {
        return NextResponse.json({ error: 'The AI service is busy. Please try again in a moment.' }, { status: 429 });
      }
      if (isConfigError(e)) {
        return NextResponse.json(
          { error: 'The AI service is not set up correctly on the server. Ask an admin to check /api/ai/health.' },
          { status: 503 }
        );
      }
      return NextResponse.json({ error: 'Something went wrong generating this. Please try again.' }, { status: 500 });
    }
  };
}
