// Server-only: called from /api/ai/* routes.
/**
 * @fileOverview Content for Bytes (short-form lessons) and video checkpoints:
 * - generateByteCards: a 3-5 card micro-lesson + one recall question on a topic.
 * - generateClipQuestion: a title + recall question for a transcript excerpt.
 * - generatePrediction: a "try first" prediction question before a video.
 */

import { ai, LITE_MODEL } from '@/ai/genkit';
import { z } from 'genkit';

const QuestionSchema = z.object({
  question: z.string(),
  options: z.array(z.string()).length(4),
  correctIndex: z.number().int().min(0).max(3),
  explanation: z.string().describe('One line explaining the right answer.'),
});
export type ByteQuestion = z.infer<typeof QuestionSchema>;

// ---------- Card stacks ----------

export const CardsInputSchema = z.object({
  subject: z.string(),
  topic: z.string().min(2).max(200),
  sourceText: z.string().max(12000).optional().describe('Optional lesson text to base the cards on.'),
  language: z.string().default('English'),
  count: z.number().int().min(1).max(5).default(3),
});
export type ByteCardsInput = z.infer<typeof CardsInputSchema>;

const CardsOutputSchema = z.object({
  bytes: z.array(
    z.object({
      title: z.string(),
      topic: z.string(),
      cards: z
        .array(z.object({ heading: z.string(), body: z.string().describe('Max 45 words.'), emoji: z.string().optional() }))
        .min(3)
        .max(5),
      question: QuestionSchema,
    })
  ),
});
export type ByteCardsOutput = z.infer<typeof CardsOutputSchema>;

const cardsPrompt = ai.definePrompt({
  name: 'generateByteCardsPrompt',
  input: { schema: CardsInputSchema },
  output: { schema: CardsOutputSchema },
  prompt: `Create {{{count}}} "Bytes": micro-lessons that take about 60 seconds each, for college students.
Subject: {{{subject}}}
Topic: {{{topic}}}
Language: {{{language}}}. Write in {{{language}}} using its own native script (for example Devanagari for Hindi, Tamil script for Tamil, Telugu script for Telugu, Kannada script for Kannada, Bengali script for Bengali), NOT romanised/Latin letters, unless the language is English.
{{#if sourceText}}Base them on this lesson material:
{{{sourceText}}}{{/if}}

Each Byte covers ONE self-contained idea (split the topic into sub-ideas if count > 1) with 3-5 cards:
- card 1 hooks with a surprising fact or everyday question,
- middle cards explain the idea in plain words (max 45 words each, one idea per card),
- last card gives a memorable takeaway.
Then one recall question testing understanding, not trivia, with 4 options.
Be scientifically accurate.`,
});

const byteCardsFlow = ai.defineFlow(
  { name: 'generateByteCardsFlow', inputSchema: CardsInputSchema, outputSchema: CardsOutputSchema },
  async input => {
    const { output } = await cardsPrompt(input);
    if (!output) throw new Error('No Bytes were generated.');
    return output;
  }
);

export async function generateByteCards(input: ByteCardsInput): Promise<ByteCardsOutput> {
  return byteCardsFlow(input);
}

// ---------- Clip questions & checkpoints ----------

export const ClipInputSchema = z.object({
  excerpt: z.string().min(10).max(6000).describe('Transcript text of the clip.'),
  subject: z.string().optional(),
  language: z.string().default('English'),
});
export type ClipQuestionInput = z.infer<typeof ClipInputSchema>;

const ClipOutputSchema = z.object({
  title: z.string().describe('A 3-7 word title for the clip.'),
  topic: z.string().describe('The topic in 1-4 words.'),
  question: QuestionSchema,
});
export type ClipQuestionOutput = z.infer<typeof ClipOutputSchema>;

const clipPrompt = ai.definePrompt({
  name: 'generateClipQuestionPrompt',
  model: LITE_MODEL,
  input: { schema: ClipInputSchema },
  output: { schema: ClipOutputSchema },
  prompt: `This is the transcript of a short lesson clip{{#if subject}} ({{{subject}}}){{/if}}:
"""
{{{excerpt}}}
"""
Write in {{{language}}} using its own native script (for example Devanagari for Hindi, Tamil script for Tamil, Telugu script for Telugu, Kannada script for Kannada, Bengali script for Bengali), NOT romanised/Latin letters, unless the language is English.
Write, in {{{language}}}: a short title, the topic, and ONE multiple-choice question (4 options) that checks whether the viewer understood the key idea of this clip. Avoid questions answerable without watching.`,
});

const clipQuestionFlow = ai.defineFlow(
  { name: 'generateClipQuestionFlow', inputSchema: ClipInputSchema, outputSchema: ClipOutputSchema },
  async input => {
    const { output } = await clipPrompt(input);
    if (!output) throw new Error('No question was generated.');
    return output;
  }
);

export async function generateClipQuestion(input: ClipQuestionInput): Promise<ClipQuestionOutput> {
  return clipQuestionFlow(input);
}

// ---------- "Try first" prediction ----------

export const PredictionInputSchema = z.object({
  title: z.string(),
  excerpt: z.string().min(10).max(8000),
  language: z.string().default('English'),
});

const PredictionOutputSchema = z.object({
  question: z.string().describe('A "what do you think will happen / why" question the video answers.'),
  options: z.array(z.string()).length(4),
  correctIndex: z.number().int().min(0).max(3),
  reveal: z.string().describe('One line, shown after watching, explaining the answer.'),
});
export type PredictionOutput = z.infer<typeof PredictionOutputSchema>;

const predictionPrompt = ai.definePrompt({
  name: 'generatePredictionPrompt',
  model: LITE_MODEL,
  input: { schema: PredictionInputSchema },
  output: { schema: PredictionOutputSchema },
  prompt: `A student is about to watch the lesson "{{{title}}}". Transcript:
"""
{{{excerpt}}}
"""
Write in {{{language}}} using its own native script (for example Devanagari for Hindi, Tamil script for Tamil, Telugu script for Telugu, Kannada script for Kannada, Bengali script for Bengali), NOT romanised/Latin letters, unless the language is English.
Write ONE prediction question in {{{language}}} that the student answers BEFORE watching, about the central idea the video explains (e.g. "What happens if...?", "Why does...?"). It should be guessable but not obvious, so the student watches to find out. 4 options.`,
});

const predictionFlow = ai.defineFlow(
  { name: 'generatePredictionFlow', inputSchema: PredictionInputSchema, outputSchema: PredictionOutputSchema },
  async input => {
    const { output } = await predictionPrompt(input);
    if (!output) throw new Error('No prediction was generated.');
    return output;
  }
);

export async function generatePrediction(input: z.infer<typeof PredictionInputSchema>): Promise<PredictionOutput> {
  return predictionFlow(input);
}
