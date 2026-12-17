import { genkit, type GenerateRequest, type ModelReference } from 'genkit';
import { vertexAI } from '@genkit-ai/vertexai';
import { googleAI } from '@genkit-ai/google-genai';

import { getGoogleCredentials } from '@/lib/google-auth';
import {
  callOpenAICompatible,
  getFastTextTargets,
  getGeminiApiKeys,
  hasMediaOrTools,
  isAuthOrConfigFailure,
  isFailoverError,
  markTargetFailure,
  rotateAvailable,
} from '@/lib/api/ai-pool';

/**
 * AI provider selection:
 *  - GEMINI_API_KEY / GEMINI_API_KEYS: Google AI Studio (supports multiple keys,
 *    rotated round-robin with automatic failover across keys and models).
 *  - GROQ_API_KEY / CEREBRAS_API_KEY / OPENAI_API_KEY / OPENROUTER_API_KEY / CUSTOM_AI_*:
 *    Fast OpenAI-compatible text providers used first for text-only tasks (translation,
 *    analogies, Bytes, Q&A, newsletters), falling back to Gemini automatically.
 *    Media (video/audio transcription) and Gemini TTS always use Gemini.
 *  - GOOGLE_SERVICE_ACCOUNT_JSON: Vertex AI fallback when no Gemini API key is set.
 */
const geminiKeys = getGeminiApiKeys();
const fastTargets = getFastTextTargets();
const credentials = geminiKeys.length ? undefined : getGoogleCredentials();

export const AI_PROVIDER: 'googleai' | 'openai-compatible' | 'vertexai' | 'none' =
  geminiKeys.length > 0
    ? 'googleai'
    : fastTargets.length > 0
      ? 'openai-compatible'
      : credentials
        ? 'vertexai'
        : 'none';

const FREE_MODEL_CHAIN = [
  process.env.GEMINI_MODEL,
  // Measured on the free tier (Dec 2026): these three answer in ~1.5-3s.
  // (gemini-3.1-flash-lite took ~33s and gemini-3.5-flash >40s, so they are left out.)
  'gemini-flash-lite-latest',
  'gemini-3-flash-preview', // thinking switched off below
  'gemini-3.5-flash-lite',
].filter((m, i, all): m is string => !!m && all.indexOf(m) === i);

const uniqueFastChain = Array.from(new Set(fastTargets.map(t => `${t.provider}/${t.model}`)));

export const MODEL_CHAIN =
  geminiKeys.length > 0
    ? [...uniqueFastChain, ...FREE_MODEL_CHAIN]
    : fastTargets.length > 0
      ? uniqueFastChain
      : [process.env.GEMINI_MODEL || 'gemini-2.5-flash'];

export const VERTEX_PROJECT_ID =
  process.env.VERTEX_PROJECT_ID || credentials?.project_id || 'gen-lang-client-0411255761';

const useAutoRouter = geminiKeys.length > 0 || fastTargets.length > 0;

const plugins = useAutoRouter
  ? [
      googleAI({ apiKey: geminiKeys[0] ?? false }),
      ...(credentials
        ? [
            vertexAI({
              location: process.env.VERTEX_LOCATION || 'us-central1',
              projectId: VERTEX_PROJECT_ID,
              googleAuth: { credentials },
            }),
          ]
        : []),
    ]
  : [
      vertexAI({
        location: process.env.VERTEX_LOCATION || 'us-central1',
        projectId: VERTEX_PROJECT_ID,
        googleAuth: { credentials },
      }),
    ];

export const ai = genkit({
  plugins,
  // Default model for every flow; "bhasha/auto" routes across fast text providers and Gemini keys.
  model: useAutoRouter ? 'bhasha/auto' : `vertexai/${MODEL_CHAIN[0]}`,
});

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const MODEL_TIMEOUT_MS = 15_000;

type ModelActionFn = (req: GenerateRequest) => Promise<any>;

async function runWithGeminiKeys(request: GenerateRequest): Promise<{ result?: any; lastError?: unknown }> {
  let lastError: unknown;
  const authBadPairs = new Set<string>();

  for (let round = 0; round < 2; round++) {
    for (const name of FREE_MODEL_CHAIN) {
      const model = (await ai.registry.lookupAction(`/model/googleai/${name}`)) as unknown as ModelActionFn;
      if (!model) continue;

      const baseConfig = /lite/i.test(name)
        ? request.config
        : { ...(request.config || {}), thinkingConfig: { thinkingBudget: 0 } };

      const candidates = geminiKeys.map((apiKey, idx) => ({
        apiKey,
        pairId: `gemini:${name}:${idx}:${apiKey.slice(-6)}`,
      }));
      const { ready, cooling } = rotateAvailable(`gemini-model:${name}`, candidates, c => c.pairId);
      const list = round === 0 && ready.length > 0 ? ready : [...ready, ...cooling];

      for (const { apiKey, pairId } of list) {
        if (authBadPairs.has(pairId)) continue;
        try {
          const config = { ...(baseConfig || {}), apiKey };
          const result = await Promise.race([
            model({ ...request, config }),
            wait(MODEL_TIMEOUT_MS).then(() => {
              throw new Error(`503 timeout: ${name} took longer than ${MODEL_TIMEOUT_MS / 1000}s`);
            }),
          ]);
          return { result };
        } catch (e) {
          lastError = e;
          if (!isFailoverError(e)) throw e;
          if (isAuthOrConfigFailure(e)) authBadPairs.add(pairId);
          markTargetFailure(pairId, e);
          console.warn(`[ai] ${pairId} unavailable, trying next`);
        }
      }
    }
    if (round === 0) await wait(1500);
  }

  return { lastError };
}

/** "bhasha/auto": fast text providers first (for text-only calls), then multi-key Gemini fallback. */
ai.defineModel(
  {
    name: 'bhasha/auto',
    label: 'BhashaSTEM auto (multi-provider + multi-key with fallback)',
    supports: { multiturn: true, media: true, tools: true, systemRole: true, output: ['text', 'json'], constrained: 'all' },
  },
  async request => {
    let lastError: unknown;
    const mediaOrTools = hasMediaOrTools(request);

    if (!mediaOrTools && fastTargets.length > 0) {
      const { ready, cooling } = rotateAvailable('fast-text', fastTargets, t => t.id);
      const candidates = ready.length > 0 ? ready : geminiKeys.length === 0 && !credentials ? cooling : [];

      for (const target of candidates) {
        try {
          return await callOpenAICompatible(target, request);
        } catch (e) {
          lastError = e;
          if (!isFailoverError(e)) throw e;
          markTargetFailure(target.id, e);
          console.warn(`[ai] ${target.provider}/${target.model} unavailable, trying next`);
        }
      }
    }

    if (geminiKeys.length > 0) {
      const { result, lastError: geminiErr } = await runWithGeminiKeys(request);
      if (result) return result;
      if (geminiErr) lastError = geminiErr;
    }

    if (credentials) {
      const vertexName = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
      const vertexModel = (await ai.registry.lookupAction(`/model/vertexai/${vertexName}`)) as unknown as ModelActionFn;
      if (vertexModel) {
        return await vertexModel(request);
      }
    }

    if (mediaOrTools && geminiKeys.length === 0 && !credentials) {
      throw new Error(
        'Video/audio transcription and tools require GEMINI_API_KEY or GEMINI_API_KEYS in .env.'
      );
    }

    throw lastError ?? new Error('No AI provider configured.');
  }
);

function vertexRef(name: string): ModelReference<any> {
  return vertexAI.model(name, /lite/i.test(name) ? undefined : { thinkingConfig: { thinkingBudget: 0 } });
}

/** Model for writing-heavy flows (analogies, Bytes, newsletter, transcripts). */
export const DEFAULT_MODEL = useAutoRouter ? 'bhasha/auto' : vertexRef(MODEL_CHAIN[0]);
/** Model for frequent short tasks (quiz translation, checkpoints, predictions, team blurbs). */
export const LITE_MODEL = DEFAULT_MODEL;
