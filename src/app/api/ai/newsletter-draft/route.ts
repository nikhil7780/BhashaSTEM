import { aiRoute } from '@/lib/api/ai-route';
import { NewsletterInputSchema, draftNewsletter } from '@/ai/flows/campus-ai';

export const maxDuration = 60;

export const POST = aiRoute({
  name: 'newsletter-draft',
  schema: NewsletterInputSchema,
  perMinute: 3,
  handler: input => draftNewsletter(input),
});
