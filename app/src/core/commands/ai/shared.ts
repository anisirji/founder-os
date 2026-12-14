import { z } from 'zod';
import { CommandError } from '../../bus/types';
import { classifyError } from '../../ai/errors';

/**
 * Run an AI call from a command and turn AI errors into command errors the UI can show:
 * `needs_key` (with the provider message), `cap_reached`, `ai_unavailable` (network / rate limit, try again)
 * and `ai_error` (bad request, refusal, invalid output).
 */
export async function aiCommandCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof CommandError) throw e;
    const c = classifyError(e);
    switch (c.kind) {
      case 'needs_key':
        throw new CommandError('needs_key', c.message);
      case 'cap_reached':
        throw new CommandError('cap_reached', c.message);
      case 'retryable':
        throw new CommandError('ai_unavailable', `The AI service could not be reached: ${c.message}`);
      case 'aborted':
        throw new CommandError('aborted', c.message);
      default:
        throw new CommandError(
          'ai_error',
          c.code === 'auth' ? 'The API key was rejected. Check it in Settings → AI.' : c.message,
        );
    }
  }
}

/** A proposed check-in interval as shown to the user for confirmation. */
export const proposedInterval = z.object({
  startAt: z.string(),
  endAt: z.string(),
  projectId: z.string().nullable(),
  taskId: z.string().nullable(),
  label: z.string().min(1).max(300),
  isWork: z.boolean(),
});
export type ProposedInterval = z.infer<typeof proposedInterval>;

/** Human label for a tool call chip, e.g. "Create task: Fix login". */
export function toolLabel(name: string, input: unknown): string {
  const verb = name.replace(/_/g, ' ');
  const title =
    input && typeof input === 'object' && typeof (input as { title?: unknown }).title === 'string'
      ? (input as { title: string }).title
      : null;
  const label = verb.charAt(0).toUpperCase() + verb.slice(1);
  return title ? `${label}: ${title}` : label;
}
