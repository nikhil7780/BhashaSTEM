import { z } from 'zod';
import { aiRoute } from '@/lib/api/ai-route';
import { NewsletterOutputSchema, translateNewsletter } from '@/ai/flows/campus-ai';

export const maxDuration = 60;

export const POST = aiRoute({
  name: 'newsletter-translate',
  schema: z.object({ content: NewsletterOutputSchema, targetLanguage: z.string().min(2).max(40) }),
  perMinute: 5,
  handler: ({ content, targetLanguage }) => translateNewsletter(content, targetLanguage),
});
