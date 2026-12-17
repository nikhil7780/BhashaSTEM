import { aiRoute } from '@/lib/api/ai-route';
import { ClipInputSchema, generateClipQuestion } from '@/ai/flows/generate-byte-content';

export const maxDuration = 60;

// Used for clip Bytes (teachers, ~5 per video) and video checkpoints (~1 per 2.5 min watched).
export const POST = aiRoute({
  name: 'clip-question',
  schema: ClipInputSchema,
  perMinute: 20,
  handler: input => generateClipQuestion(input),
});
