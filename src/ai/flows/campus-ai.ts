// Server-only: called from /api/ai/* routes.
/**
 * @fileOverview AI helpers for the campus hub:
 * - explainTeamMatches: one line per suggested team on why it fits.
 * - draftNewsletter: the weekly digest drafted from this week's activity.
 * - translateNewsletter: a newsletter copy in another language.
 */

import { ai, LITE_MODEL } from '@/ai/genkit';
import { z } from 'genkit';

// ---------- Team match explanations ----------

export const TeamsInputSchema = z.object({
  eventTitle: z.string(),
  requiredSkills: z.array(z.string()),
  teams: z.array(
    z.object({
      members: z.array(z.object({ name: z.string(), skills: z.array(z.string()), year: z.number().optional() })),
      missingSkills: z.array(z.string()),
    })
  ),
});
export type TeamsExplainInput = z.infer<typeof TeamsInputSchema>;

const TeamsOutputSchema = z.object({
  explanations: z.array(z.string()).describe('One sentence per team, same order as input.'),
});

const teamsPrompt = ai.definePrompt({
  name: 'explainTeamMatchesPrompt',
  model: LITE_MODEL,
  input: { schema: TeamsInputSchema },
  output: { schema: TeamsOutputSchema },
  prompt: `Event: {{{eventTitle}}}. Required skills: {{#each requiredSkills}}{{this}}, {{/each}}
For each team below, write ONE friendly sentence (max 30 words) saying who covers what, and naming any missing skill as something to pick up. Same order as given.
{{#each teams}}
Team {{@index}}: {{#each members}}{{name}} (year {{year}}: {{#each skills}}{{this}}, {{/each}}); {{/each}} Missing: {{#each missingSkills}}{{this}}, {{/each}}
{{/each}}`,
});

const teamsFlow = ai.defineFlow(
  { name: 'explainTeamMatchesFlow', inputSchema: TeamsInputSchema, outputSchema: TeamsOutputSchema },
  async input => {
    const { output } = await teamsPrompt(input);
    if (!output) throw new Error('No explanations generated.');
    return output;
  }
);

export async function explainTeamMatches(input: TeamsExplainInput): Promise<{ explanations: string[] }> {
  return teamsFlow(input);
}

// ---------- Newsletter ----------

export const NewsletterInputSchema = z.object({
  weekLabel: z.string(),
  events: z.array(z.object({ title: z.string(), type: z.string(), date: z.string() })),
  topPosts: z.array(z.string()),
  topQuestions: z.array(z.object({ question: z.string(), topAnswer: z.string().optional() })),
  newBytes: z.array(z.string()),
  leaders: z.array(z.object({ name: z.string(), weeklyXp: z.number() })),
  mentors: z.array(z.object({ name: z.string(), studentsHelped: z.number() })),
});
export type NewsletterInput = z.infer<typeof NewsletterInputSchema>;

export const NewsletterOutputSchema = z.object({
  headline: z.string(),
  intro: z.string().describe('2-3 warm sentences.'),
  sections: z.array(z.object({ title: z.string(), body: z.string().describe('Markdown-free plain text, may use line breaks and "- " bullets.') })),
  closing: z.string(),
});
export type NewsletterContent = z.infer<typeof NewsletterOutputSchema>;

const newsletterPrompt = ai.definePrompt({
  name: 'draftNewsletterPrompt',
  input: { schema: NewsletterInputSchema },
  output: { schema: NewsletterOutputSchema },
  prompt: `Write the weekly campus newsletter for BhashaSTEM, a student learning community. Week: {{{weekLabel}}}.
Tone: upbeat, concise, student-friendly. Use only the facts below; skip a section if it has no data.

Upcoming events: {{#each events}}- {{title}} ({{type}}, {{date}})
{{/each}}
Popular posts: {{#each topPosts}}- {{this}}
{{/each}}
Top questions answered by seniors: {{#each topQuestions}}- Q: {{question}} A: {{topAnswer}}
{{/each}}
New Bytes to try: {{#each newBytes}}- {{this}}
{{/each}}
Weekly XP leaders: {{#each leaders}}- {{name}}: {{weeklyXp}} XP
{{/each}}
Mentor shout-outs: {{#each mentors}}- {{name}} helped {{studentsHelped}} students
{{/each}}

Sections to use (when data exists): "Coming up", "From the community", "Ask a Senior highlights", "Learn in a minute", "Leaderboard", "Mentor shout-outs".`,
});

const newsletterFlow = ai.defineFlow(
  { name: 'draftNewsletterFlow', inputSchema: NewsletterInputSchema, outputSchema: NewsletterOutputSchema },
  async input => {
    const { output } = await newsletterPrompt(input);
    if (!output) throw new Error('No newsletter drafted.');
    return output;
  }
);

export async function draftNewsletter(input: NewsletterInput): Promise<NewsletterContent> {
  return newsletterFlow(input);
}

const TranslateNewsletterInputSchema = z.object({
  content: NewsletterOutputSchema,
  targetLanguage: z.string(),
});

const translateNewsletterPrompt = ai.definePrompt({
  name: 'translateNewsletterPrompt',
  model: LITE_MODEL,
  input: { schema: TranslateNewsletterInputSchema },
  output: { schema: NewsletterOutputSchema },
  prompt: `Translate this newsletter JSON into {{{targetLanguage}}}. Write in {{{targetLanguage}}} using its own native script (for example Devanagari for Hindi, Tamil script for Tamil, Telugu script for Telugu, Kannada script for Kannada, Bengali script for Bengali), NOT romanised/Latin letters, unless the language is English. Keep names, event titles and numbers unchanged, keep the same structure and number of sections. Natural, friendly tone.

Headline: {{{content.headline}}}
Intro: {{{content.intro}}}
{{#each content.sections}}Section "{{title}}": {{body}}
{{/each}}
Closing: {{{content.closing}}}`,
});

const translateNewsletterFlow = ai.defineFlow(
  { name: 'translateNewsletterFlow', inputSchema: TranslateNewsletterInputSchema, outputSchema: NewsletterOutputSchema },
  async input => {
    const { output } = await translateNewsletterPrompt(input);
    if (!output) throw new Error('Translation failed.');
    return output;
  }
);

export async function translateNewsletter(content: NewsletterContent, targetLanguage: string): Promise<NewsletterContent> {
  return translateNewsletterFlow({ content, targetLanguage });
}
