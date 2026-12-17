import { z } from 'zod';
import { aiRoute } from '@/lib/api/ai-route';
import { generateTranscript } from '@/ai/flows/generate-transcript';
import { audioOnlyUrl } from '@/lib/api/media';

export const maxDuration = 60;

export const POST = aiRoute({
  name: 'transcript',
  schema: z.object({
    fileUrl: z.string().url().refine(u => u.startsWith('https://'), 'Video URL must be https.'),
    targetLanguage: z.string().min(2).max(40),
  }),
  perMinute: 4,
  handler: ({ fileUrl, targetLanguage }) => {
    const { url, contentType } = audioOnlyUrl(fileUrl);
    return generateTranscript({ fileUrl: url, targetLanguage, contentType });
  },
});
