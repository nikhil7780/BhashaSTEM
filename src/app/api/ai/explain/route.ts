import { aiRoute } from '@/lib/api/ai-route';
import { ExplainWithAnalogyInputSchema, explainWithAnalogy } from '@/ai/flows/explain-with-analogy';

export const maxDuration = 60;

export const POST = aiRoute({
  name: 'explain',
  schema: ExplainWithAnalogyInputSchema,
  perMinute: 15,
  handler: input => explainWithAnalogy(input),
});
