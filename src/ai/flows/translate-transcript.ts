// Server-only: called from /api/ai/translate-transcript.
/**
 * @fileOverview Translates a timestamped transcript into another language,
 * line by line, keeping every timestamp. Used so any library video can be
 * watched (subtitles + voice) in any language without re-transcribing it.
 */
import { ai } from '@/ai/genkit';
import { z } from 'genkit';

const SegmentSchema = z.object({ start: z.string(), end: z.string(), text: z.string().max(2000) });

export const TranslateTranscriptInputSchema = z.object({
  segments: z.array(SegmentSchema).min(1).max(400),
  targetLanguage: z.string().min(2).max(40),
});
export type TranslateTranscriptInput = z.infer<typeof TranslateTranscriptInputSchema>;
export type TranscriptSegment = z.infer<typeof SegmentSchema>;

const LinesSchema = z.object({ lines: z.array(z.string()) });

const translateLinesPrompt = ai.definePrompt({
  name: 'translateTranscriptLinesPrompt',
  input: { schema: z.object({ targetLanguage: z.string(), count: z.number(), numbered: z.string() }) },
  output: { schema: LinesSchema },
  config: { temperature: 0.2 },
  prompt: `Translate each numbered line of this STEM lesson transcript into {{{targetLanguage}}} for Indian college students.
Write it the way a friendly {{{targetLanguage}}}-speaking teacher would naturally say it in class: simple everyday {{{targetLanguage}}}, short clear sentences. Keep the technical English words students actually use (force, voltage, DNA, derivative...) but write them in the {{{targetLanguage}}} script, never in brackets. Use the native script of {{{targetLanguage}}} (not romanised letters). Do not merge, split, skip or reorder lines.

Return exactly {{{count}}} lines in "lines", in the same order, without the numbers.

{{{numbered}}}`,
});

const BATCH = 40;

export async function translateTranscript({ segments, targetLanguage }: TranslateTranscriptInput): Promise<{ segments: TranscriptSegment[] }> {
  const out: TranscriptSegment[] = [];
  for (let i = 0; i < segments.length; i += BATCH) {
    const batch = segments.slice(i, i + BATCH);
    const { output } = await translateLinesPrompt({
      targetLanguage,
      count: batch.length,
      numbered: batch.map((s, j) => `${j + 1}. ${s.text}`).join('\n'),
    });
    const lines = output?.lines ?? [];
    if (!lines.length) throw new Error('Translation returned no lines.');
    batch.forEach((s, j) => {
      // If the model returned fewer lines, keep the original text rather than misaligning subtitles.
      out.push({ start: s.start, end: s.end, text: (lines[j] ?? s.text).replace(/^\s*\d+[.)]\s*/, '') });
    });
  }
  return { segments: out };
}
