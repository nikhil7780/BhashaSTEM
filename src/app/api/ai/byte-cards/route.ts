import { aiRoute } from '@/lib/api/ai-route';
import { CardsInputSchema, generateByteCards } from '@/ai/flows/generate-byte-content';

export const maxDuration = 60;

export const POST = aiRoute({
  name: 'byte-cards',
  schema: CardsInputSchema,
  perMinute: 6,
  handler: input => generateByteCards(input),
});
