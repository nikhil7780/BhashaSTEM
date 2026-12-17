// Server-only: natural dubbed voice tracks.
// 1) Rewrite the lesson as a natural spoken script in the target language (Gemini text).
// 2) Speak the whole script in one go with Gemini TTS (free tier, native voices).
// 3) Upload the audio to Cloudinary so every student reuses it.

import { ai } from '@/ai/genkit';
import {
  getGeminiApiKeys,
  isFailoverError,
  markTargetFailure,
  rotateAvailable,
} from '@/lib/api/ai-pool';
import { z } from 'genkit';

const TTS_MODELS = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts', 'gemini-2.5-flash-preview-tts'];

const scriptPrompt = ai.definePrompt({
  name: 'voiceScriptPrompt',
  input: { schema: z.object({ language: z.string(), count: z.number(), numbered: z.string() }) },
  output: { schema: z.object({ lines: z.array(z.string()) }) },
  config: { temperature: 0.4 },
  prompt: `You are dubbing a short STEM lesson for Indian college students into {{{language}}}.
Rewrite each numbered line the way a friendly, experienced {{{language}}}-speaking teacher would actually SAY it in class:
- natural, everyday spoken {{{language}}}, short sentences, warm tone;
- keep the technical English words that students really use in class (force, voltage, DNA, derivative...) but write them in the {{{language}}} script, never in brackets;
- write numbers and symbols as spoken words (e.g. "F = ma" as it is spoken);
- use the native script of {{{language}}} (not romanised letters);
- keep the same meaning and about the same length as the original line, so the timing still fits.
Return exactly {{{count}}} lines in "lines", same order, without numbers.

{{{numbered}}}`,
});

/** Natural spoken lines in the target language, one per source line. */
export async function writeVoiceScript(lines: string[], language: string): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 40) {
    const batch = lines.slice(i, i + 40);
    const { output } = await scriptPrompt({ language, count: batch.length, numbered: batch.map((l, j) => `${j + 1}. ${l}`).join('\n') });
    const got = output?.lines ?? [];
    batch.forEach((l, j) => out.push((got[j] ?? l).replace(/^\s*\d+[.)]\s*/, '')));
  }
  return out;
}

/** Wraps raw 16-bit mono PCM in a WAV header. */
function pcmToWav(pcm: Buffer, sampleRate = 24000): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** Speaks the whole script with Gemini TTS, rotating across Gemini keys and free TTS models. Returns WAV bytes. */
export async function synthesize(script: string, language: string): Promise<Buffer> {
  const keys = getGeminiApiKeys();
  if (!keys.length) throw new Error('GEMINI_API_KEY or GEMINI_API_KEYS is not set; natural voices need a Gemini key.');
  let lastError = '';
  for (const model of TTS_MODELS) {
    const candidates = keys.map((apiKey, idx) => ({
      apiKey,
      pairId: `tts:${model}:${idx}:${apiKey.slice(-6)}`,
    }));
    const { ready, cooling } = rotateAvailable(`tts-model:${model}`, candidates, c => c.pairId);
    const order = ready.length > 0 ? ready : cooling;

    for (const { apiKey, pairId } of order) {
      try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(45_000),
          body: JSON.stringify({
            contents: [{ parts: [{ text: `Read this lesson aloud in natural ${language}, warmly and clearly, like a friendly Indian teacher in class, at a steady pace. Read only the lesson text:\n\n${script}` }] }],
            generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } } },
          }),
        });
        const json = await res.json();
        const part = json?.candidates?.[0]?.content?.parts?.find((p: { inlineData?: unknown }) => p.inlineData)?.inlineData;
        if (!res.ok || !part?.data) {
          lastError = `${pairId}: ${res.status} ${json?.error?.message ?? 'no audio'}`;
          const err = new Error(lastError);
          if (isFailoverError(err)) markTargetFailure(pairId, err);
          continue;
        }
        const bytes = Buffer.from(part.data, 'base64');
        const rate = Number(/rate=(\d+)/.exec(part.mimeType || '')?.[1] || 24000);
        return /wav/i.test(part.mimeType || '') ? bytes : pcmToWav(bytes, rate);
      } catch (e) {
        lastError = `${pairId}: ${(e as Error).message}`;
        if (isFailoverError(e)) markTargetFailure(pairId, e);
      }
    }
  }
  throw new Error(`503 natural voice unavailable (${lastError})`);
}

/** Uploads audio to Cloudinary (same unsigned preset the app uses for videos); returns an MP3 URL. */
export async function uploadAudio(wav: Buffer, folder: string): Promise<{ url: string; duration: number }> {
  const cloud = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
  const preset = process.env.NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET;
  if (!cloud || !preset) throw new Error('Cloudinary is not configured.');
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'voice.wav');
  form.append('upload_preset', preset);
  form.append('folder', folder);
  const res = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/video/upload`, { method: 'POST', body: form });
  const json = await res.json();
  if (!res.ok) throw new Error(`Audio upload failed: ${json?.error?.message ?? res.status}`);
  // Cloudinary converts on delivery: .mp3 is ~10x smaller than the WAV.
  return { url: String(json.secure_url).replace(/\.wav$/i, '.mp3'), duration: Number(json.duration) || 0 };
}
