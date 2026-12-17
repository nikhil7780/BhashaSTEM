import { aiRoute } from '@/lib/api/ai-route';
import { TranslateTranscriptInputSchema, translateTranscript } from '@/ai/flows/translate-transcript';

export const maxDuration = 60;

export const POST = aiRoute({
  name: 'translate-transcript',
  schema: TranslateTranscriptInputSchema,
  perMinute: 10,
  handler: input => translateTranscript(input),
});
