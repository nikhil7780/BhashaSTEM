import { aiRoute } from '@/lib/api/ai-route';
import { PredictionInputSchema, generatePrediction } from '@/ai/flows/generate-byte-content';

export const maxDuration = 60;

export const POST = aiRoute({
  name: 'prediction',
  schema: PredictionInputSchema,
  perMinute: 10,
  handler: input => generatePrediction(input),
});
