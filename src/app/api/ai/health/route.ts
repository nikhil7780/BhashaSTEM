import { NextResponse } from 'next/server';
import { ai, AI_PROVIDER, MODEL_CHAIN, VERTEX_PROJECT_ID } from '@/ai/genkit';
import { getAiPoolSummary } from '@/lib/api/ai-pool';
import { getGoogleCredentials } from '@/lib/google-auth';
import { getRequestUser } from '@/lib/api/server-auth';
import { checkRateLimit } from '@/lib/api/ai-route';

export const maxDuration = 30;
export const dynamic = 'force-dynamic';

/**
 * GET /api/ai/health: which AI setup the server is using (never secrets).
 * GET /api/ai/health?probe=1 (signed in): also makes one tiny model call.
 */
export async function GET(req: Request) {
  const creds = getGoogleCredentials();
  const pool = getAiPoolSummary();
  const report: Record<string, unknown> = {
    provider: AI_PROVIDER,
    model:
      AI_PROVIDER === 'googleai' || AI_PROVIDER === 'openai-compatible'
        ? 'bhasha/auto (multi-provider / multi-key router with fallback)'
        : `vertexai/${MODEL_CHAIN[0]}`,
    modelChain: MODEL_CHAIN,
    geminiKeyCount: pool.geminiKeyCount,
    fastProviders: pool.fastProviders,
    ttsMode: process.env.NEXT_PUBLIC_TTS_MODE === 'cloud' ? 'cloud (Google Cloud TTS)' : 'browser (free device voices)',
    vertexProject: AI_PROVIDER === 'vertexai' ? VERTEX_PROJECT_ID : undefined,
    serviceAccountProject: creds?.project_id ?? null,
    cloudTtsCredentials: !!creds,
  };

  if (new URL(req.url).searchParams.get('probe') === '1') {
    const user = await getRequestUser(req);
    if (!user) return NextResponse.json({ ...report, probe: 'sign in required' }, { status: 401 });
    if (!checkRateLimit(`health:${user.uid}`, 3).ok) {
      return NextResponse.json({ ...report, probe: 'rate limited' }, { status: 429 });
    }
    const started = Date.now();
    try {
      const { text } = await ai.generate({ prompt: 'Reply with just: OK', config: { maxOutputTokens: 10 } });
      report.probe = { ok: true, reply: text.trim().slice(0, 20), ms: Date.now() - started };
    } catch (e) {
      report.probe = { ok: false, error: (e as Error).message.slice(0, 300), ms: Date.now() - started };
    }
  }
  return NextResponse.json(report);
}
