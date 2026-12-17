import { z } from 'zod';
import { aiRoute } from '@/lib/api/ai-route';
import { synthesize, uploadAudio, writeVoiceScript } from '@/lib/api/voice-track';

export const maxDuration = 60;

// Builds a natural dubbed voice track for a video in one language (generated once, then cached by the client).
export const POST = aiRoute({
  name: 'voice-track',
  schema: z.object({
    resourceId: z.string().min(1).max(100).regex(/^[\w-]+$/),
    language: z.string().min(2).max(40),
    lines: z.array(z.string().max(2000)).min(1).max(300),
  }),
  perMinute: 4,
  handler: async ({ resourceId, language, lines }) => {
    const script = language.toLowerCase() === 'english' ? lines : await writeVoiceScript(lines, language);
    const wav = await synthesize(script.join('\n'), language);
    const { url, duration } = await uploadAudio(wav, `voices/${resourceId}`);
    return { url, duration, script };
  },
});
