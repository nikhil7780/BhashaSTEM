import type { GenerateRequest, ModelResponseData } from 'genkit';

export interface FastTextTarget {
  id: string;
  provider: string;
  url: string;
  model: string;
  apiKey: string;
}

interface ProviderPreset {
  provider: string;
  url: string;
  keyVars: readonly string[];
  modelVar: string;
  defaultModel: string;
}

const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    provider: 'groq',
    url: 'https://api.groq.com/openai/v1/chat/completions',
    keyVars: ['GROQ_API_KEY', 'GROQ_API_KEYS'],
    modelVar: 'GROQ_MODEL',
    defaultModel: 'llama-3.3-70b-versatile',
  },
  {
    provider: 'cerebras',
    url: 'https://api.cerebras.ai/v1/chat/completions',
    keyVars: ['CEREBRAS_API_KEY', 'CEREBRAS_API_KEYS'],
    modelVar: 'CEREBRAS_MODEL',
    defaultModel: 'llama-3.3-70b',
  },
  {
    provider: 'openai',
    url: 'https://api.openai.com/v1/chat/completions',
    keyVars: ['OPENAI_API_KEY', 'OPENAI_API_KEYS'],
    modelVar: 'OPENAI_MODEL',
    defaultModel: 'gpt-4o-mini',
  },
  {
    provider: 'openrouter',
    url: 'https://openrouter.ai/api/v1/chat/completions',
    keyVars: ['OPENROUTER_API_KEY', 'OPENROUTER_API_KEYS'],
    modelVar: 'OPENROUTER_MODEL',
    defaultModel: 'google/gemini-2.0-flash-001',
  },
];

const FAST_TIMEOUT_MS = 10_000;
const TRANSIENT_COOLDOWN_MS = 25_000;
const AUTH_COOLDOWN_MS = 120_000;

const cursors = new Map<string, number>();
const cooldownUntil = new Map<string, number>();

/** Splits comma/whitespace/semicolon-separated API keys, trimming and deduplicating. */
export function parseKeyList(...values: Array<string | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    if (!raw) continue;
    for (const part of raw.split(/[,\s;]+/)) {
      const key = part.trim();
      if (key && !seen.has(key)) {
        seen.add(key);
        out.push(key);
      }
    }
  }
  return out;
}

/** Returns all configured Gemini API keys from single or comma-separated env vars. */
export function getGeminiApiKeys(env: NodeJS.ProcessEnv = process.env): string[] {
  return parseKeyList(
    env.GEMINI_API_KEY,
    env.GEMINI_API_KEYS,
    env.GOOGLE_GENAI_API_KEY,
    env.GOOGLE_API_KEY
  );
}

function normalizeCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (trimmed.endsWith('/chat/completions')) return trimmed;
  return `${trimmed}/chat/completions`;
}

function interleaveByProvider(groups: FastTextTarget[][]): FastTextTarget[] {
  const out: FastTextTarget[] = [];
  let depth = 0;
  while (true) {
    let pushed = false;
    for (const group of groups) {
      if (depth < group.length) {
        out.push(group[depth]);
        pushed = true;
      }
    }
    if (!pushed) break;
    depth++;
  }
  return out;
}

/** Returns configured OpenAI-compatible fast text targets, interleaved across providers. */
export function getFastTextTargets(env: NodeJS.ProcessEnv = process.env): FastTextTarget[] {
  const groups: FastTextTarget[][] = [];

  for (const preset of PROVIDER_PRESETS) {
    const keys = parseKeyList(...preset.keyVars.map(v => env[v]));
    if (!keys.length) continue;
    const model = env[preset.modelVar]?.trim() || preset.defaultModel;
    groups.push(
      keys.map((apiKey, idx) => ({
        id: `fast:${preset.provider}:${idx}:${apiKey.slice(-6)}`,
        provider: preset.provider,
        url: preset.url,
        model,
        apiKey,
      }))
    );
  }

  const customUrl = env.CUSTOM_AI_BASE_URL?.trim();
  const customKeys = parseKeyList(env.CUSTOM_AI_API_KEY, env.CUSTOM_AI_API_KEYS);
  const customModel = env.CUSTOM_AI_MODEL?.trim();
  if (customUrl && customKeys.length && customModel) {
    const url = normalizeCompletionsUrl(customUrl);
    groups.push(
      customKeys.map((apiKey, idx) => ({
        id: `fast:custom:${idx}:${apiKey.slice(-6)}`,
        provider: 'custom',
        url,
        model: customModel,
        apiKey,
      }))
    );
  }

  return interleaveByProvider(groups);
}

/** True when a Genkit request contains media parts (video/audio/images) or tool calls. */
export function hasMediaOrTools(request: GenerateRequest): boolean {
  if (request.tools?.length) return true;
  return request.messages.some(m =>
    m.content.some(p => Boolean(p.media || p.toolRequest || p.toolResponse))
  );
}

/** Rotates items round-robin for `poolName`, returning non-cooling items first. */
export function rotateAvailable<T>(
  poolName: string,
  items: readonly T[],
  idOf: (item: T) => string,
  now = Date.now()
): { ready: T[]; cooling: T[] } {
  if (!items.length) return { ready: [], cooling: [] };
  const start = cursors.get(poolName) ?? 0;
  cursors.set(poolName, (start + 1) % items.length);

  const rotated: T[] = [];
  for (let i = 0; i < items.length; i++) {
    rotated.push(items[(start + i) % items.length]);
  }

  const ready: T[] = [];
  const cooling: T[] = [];
  for (const item of rotated) {
    const id = idOf(item);
    const until = cooldownUntil.get(id) ?? 0;
    if (until > now) {
      cooling.push(item);
    } else {
      ready.push(item);
    }
  }
  return { ready, cooling };
}

export function isAuthOrConfigFailure(e: unknown): boolean {
  const msg = String((e as Error)?.message ?? e);
  return /\b(401|403)\b|invalid_api_key|api key not valid|unauthorized|permission_denied|insufficient_quota|no credits remaining|billing/i.test(
    msg
  );
}

export function isFailoverError(e: unknown): boolean {
  const msg = String((e as Error)?.message ?? e);
  return (
    /\b(429|500|502|503|504|404)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded|quota|not found|no longer available|timeout|ETIMEDOUT|ECONNRESET|Invalid JSON/i.test(
      msg
    ) || isAuthOrConfigFailure(e)
  );
}

/** Records a temporary cooldown (or auth exclusion) after a target fails. */
export function markTargetFailure(id: string, error: unknown, now = Date.now()): void {
  if (isAuthOrConfigFailure(error)) {
    cooldownUntil.set(id, now + AUTH_COOLDOWN_MS);
    return;
  }
  cooldownUntil.set(id, now + TRANSIENT_COOLDOWN_MS);
}

function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

function mapRole(role: string): 'system' | 'user' | 'assistant' {
  if (role === 'system') return 'system';
  if (role === 'model') return 'assistant';
  return 'user';
}

function mapFinishReason(reason?: string | null): ModelResponseData['finishReason'] {
  if (reason === 'length') return 'length';
  if (reason === 'content_filter') return 'blocked';
  if (reason === 'stop' || !reason) return 'stop';
  return 'other';
}

/** Executes a text-only Genkit request against an OpenAI-compatible chat completions endpoint. */
export async function callOpenAICompatible(
  target: FastTextTarget,
  request: GenerateRequest
): Promise<ModelResponseData> {
  const messages = request.messages
    .map(msg => ({
      role: mapRole(msg.role),
      content: msg.content
        .filter((p): p is { text: string } => typeof p.text === 'string')
        .map(p => p.text)
        .join('\n')
        .trim(),
    }))
    .filter(m => m.content.length > 0);

  const wantsJson =
    request.output?.format === 'json' || request.output?.contentType === 'application/json';
  const schema = request.output?.schema as { type?: string; required?: string[] } | undefined;
  const schemaType = schema?.type;
  const isJsonObject = wantsJson && schemaType !== 'array';

  // Genkit skips schema prompt injection when the wrapper model declares constrained: 'all',
  // so pass the JSON schema explicitly to OpenAI-compatible providers.
  if (wantsJson) {
    const schemaInstruction = schema
      ? `Respond with valid JSON only, conforming strictly to this JSON Schema:\n${JSON.stringify(schema)}`
      : 'Respond with valid JSON only.';
    if (messages[0]?.role === 'system') {
      messages[0] = { role: 'system', content: `${messages[0].content}\n\n${schemaInstruction}` };
    } else {
      messages.unshift({ role: 'system', content: schemaInstruction });
    }
  }

  const cfg = (request.config ?? {}) as Record<string, unknown>;
  const body: Record<string, unknown> = {
    model: target.model,
    messages,
  };
  if (typeof cfg.temperature === 'number') body.temperature = cfg.temperature;
  if (typeof cfg.maxOutputTokens === 'number') body.max_tokens = cfg.maxOutputTokens;
  if (isJsonObject) body.response_format = { type: 'json_object' };

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${target.apiKey}`,
  };
  if (target.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://bhashastem.app';
    headers['X-Title'] = 'BhashaSTEM';
  }

  const res = await fetch(target.url, {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(FAST_TIMEOUT_MS),
    body: JSON.stringify(body),
  });

  const payload = (await res.json().catch(() => ({}))) as {
    error?: { message?: string };
    choices?: Array<{
      finish_reason?: string | null;
      message?: { content?: string | Array<{ text?: string }> | null };
    }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  };

  if (!res.ok) {
    throw new Error(`${res.status} ${target.provider} (${target.model}): ${payload?.error?.message || res.statusText}`);
  }

  const choice = payload.choices?.[0];
  const rawContent = choice?.message?.content;
  const text = Array.isArray(rawContent)
    ? rawContent.map(part => part?.text ?? '').join('')
    : typeof rawContent === 'string'
      ? rawContent
      : '';

  if (!text.trim()) {
    throw new Error(`503 ${target.provider} (${target.model}): empty response`);
  }

  let finalText = text;
  if (wantsJson) {
    const cleaned = stripJsonCodeFences(text);
    let parsed: unknown;
    try {
      parsed = JSON.parse(cleaned);
    } catch {
      throw new Error(`Invalid JSON from ${target.provider} (${target.model})`);
    }
    if (
      schema?.required?.length &&
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed)
    ) {
      const record = parsed as Record<string, unknown>;
      for (const key of schema.required) {
        if (!(key in record)) {
          throw new Error(`Invalid JSON from ${target.provider} (${target.model}): missing "${key}"`);
        }
      }
    }
    finalText = cleaned;
  }

  return {
    message: {
      role: 'model',
      content: [{ text: finalText }],
    },
    finishReason: mapFinishReason(choice?.finish_reason),
    usage: payload.usage
      ? {
          inputTokens: payload.usage.prompt_tokens,
          outputTokens: payload.usage.completion_tokens,
          totalTokens: payload.usage.total_tokens,
        }
      : undefined,
  };
}

/** Summarizes configured provider pools without exposing API secrets. */
export function getAiPoolSummary(env: NodeJS.ProcessEnv = process.env): {
  geminiKeyCount: number;
  fastProviders: Array<{ provider: string; model: string; keyCount: number }>;
} {
  const geminiKeyCount = getGeminiApiKeys(env).length;
  const counts = new Map<string, { provider: string; model: string; keyCount: number }>();
  for (const t of getFastTextTargets(env)) {
    const key = `${t.provider}:${t.model}`;
    const existing = counts.get(key);
    if (existing) {
      existing.keyCount++;
    } else {
      counts.set(key, { provider: t.provider, model: t.model, keyCount: 1 });
    }
  }
  return { geminiKeyCount, fastProviders: Array.from(counts.values()) };
}

/** Resets in-memory cursor/cooldown state (intended for tests). */
export function resetAiPoolStateForTests(): void {
  cursors.clear();
  cooldownUntil.clear();
}
