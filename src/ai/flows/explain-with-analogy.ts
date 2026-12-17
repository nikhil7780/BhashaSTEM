// Server-only: called from /api/ai/explain.
/**
 * @fileOverview "Explain it my way": re-explains a STEM concept through one of
 * the student's interests, in their language. The interest must carry the
 * logic (deep personalization), the analogy's limits are stated, and the
 * concept is restated in proper terms with one check question.
 */

import { ai } from '@/ai/genkit';
import { z } from 'genkit';

export const ExplainWithAnalogyInputSchema = z.object({
  concept: z.string().min(3).max(2000).describe('The concept, question or lesson excerpt to explain.'),
  interest: z.string().min(2).max(80).describe('One interest of the student, e.g. Cricket.'),
  favourites: z.string().max(200).optional().describe('Specific favourites, e.g. RCB, Interstellar.'),
  style: z.enum(['story', 'real-world', 'step-by-step']).optional(),
  language: z.string().default('English'),
});
export type ExplainWithAnalogyInput = z.infer<typeof ExplainWithAnalogyInputSchema>;

const ExplainWithAnalogyOutputSchema = z.object({
  title: z.string().describe('A short catchy title for the analogy.'),
  analogy: z.string().describe('The explanation told through the interest, 120-220 words.'),
  mapping: z
    .array(z.object({ concept: z.string(), analogy: z.string() }))
    .describe('Each part of the concept mapped to its part in the analogy (2-5 rows).'),
  whereItBreaks: z.string().describe('One or two sentences on where the analogy stops being accurate.'),
  formalRecap: z.string().describe('The concept restated in proper STEM terms, 2-3 sentences.'),
  checkQuestion: z.object({
    question: z.string(),
    options: z.array(z.string()).length(4),
    correctIndex: z.number().int().min(0).max(3),
    explanation: z.string(),
  }),
});
export type ExplainWithAnalogyOutput = z.infer<typeof ExplainWithAnalogyOutputSchema>;

const explainPrompt = ai.definePrompt({
  name: 'explainWithAnalogyPrompt',
  input: { schema: ExplainWithAnalogyInputSchema },
  output: { schema: ExplainWithAnalogyOutputSchema },
  config: { temperature: 0.7 },
  prompt: `You are a brilliant STEM teacher for Indian college students. Explain the concept below through the student's interest.

Concept: {{{concept}}}
Student's interest: {{{interest}}}
{{#if favourites}}Their favourites (use one if it fits naturally): {{{favourites}}}{{/if}}
{{#if style}}Preferred style: {{{style}}}{{/if}}
Write everything in: {{{language}}}. Write in {{{language}}} using its own native script (for example Devanagari for Hindi, Tamil script for Tamil, Telugu script for Telugu, Kannada script for Kannada, Bengali script for Bengali), NOT romanised/Latin letters, unless the language is English. Keep standard technical terms in English in brackets where helpful.

Rules:
1. The interest must CARRY THE LOGIC. Every important part of the concept maps onto a part of the interest that behaves the same way. Never just swap names into a textbook example.
2. Fill "mapping" with those pairs.
3. In "whereItBreaks", honestly say where the analogy stops matching reality, so it does not create a misconception.
4. "formalRecap" restates the concept precisely in proper terms.
5. "checkQuestion" tests the concept itself (not the analogy), with 4 options and one correct answer.
6. Be accurate. If the concept is unclear, explain the most likely intended STEM concept.`,
});

const explainWithAnalogyFlow = ai.defineFlow(
  {
    name: 'explainWithAnalogyFlow',
    inputSchema: ExplainWithAnalogyInputSchema,
    outputSchema: ExplainWithAnalogyOutputSchema,
  },
  async input => {
    const { output } = await explainPrompt(input);
    if (!output) throw new Error('No analogy was generated.');
    return output;
  }
);

export async function explainWithAnalogy(input: ExplainWithAnalogyInput): Promise<ExplainWithAnalogyOutput> {
  return explainWithAnalogyFlow(input);
}
