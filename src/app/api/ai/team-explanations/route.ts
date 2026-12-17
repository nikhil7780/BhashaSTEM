import { aiRoute } from '@/lib/api/ai-route';
import { TeamsInputSchema, explainTeamMatches } from '@/ai/flows/campus-ai';

export const maxDuration = 60;

export const POST = aiRoute({
  name: 'team-explanations',
  schema: TeamsInputSchema,
  perMinute: 5,
  handler: input => explainTeamMatches(input),
});
