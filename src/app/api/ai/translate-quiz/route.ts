import { z } from 'zod';
import { aiRoute } from '@/lib/api/ai-route';
import { translateText } from '@/ai/flows/translate-text';

export const maxDuration = 60;

// One call per quiz question; the quiz page queues these 1.5s apart.
export const POST = aiRoute({
  name: 'translate-quiz',
  schema: z.object({
    question: z.string().min(1).max(2000),
    answers: z.array(z.object({ id: z.string(), text: z.string().max(1000) })).max(10),
    targetLanguage: z.string().min(2).max(40),
  }),
  perMinute: 60,
  handler: input => translateText(input),
});
