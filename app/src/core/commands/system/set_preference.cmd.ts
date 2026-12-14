import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { preferences, PREFERENCE_SOURCES } from '../../db/schema';
import { preferenceRegistry } from '../../preferences/registry';

/**
 * Upsert one preference. Known keys (see *.prefs.ts) are validated against their schema;
 * unknown keys are allowed (free-form learned preferences, e.g. from the AI with source 'ai_suggested').
 */
const command = defineCommand({
  name: 'set_preference',
  description: 'Set a preference value by key.',
  input: z.object({
    key: z.string().min(1).max(120),
    value: z.json(),
    source: z.enum(PREFERENCE_SOURCES).default('user'),
    accepted: z.boolean().optional(),
  }),
  output: z.object({ key: z.string(), value: z.unknown() }),
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const def = preferenceRegistry().get(input.key);
    let value: unknown = input.value;
    if (def) {
      const parsed = def.schema.safeParse(value);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const sub = issue?.path.length ? '.' + issue.path.join('.') : '';
        throw new CommandError(
          'validation_error',
          `${input.key}${sub}: ${issue?.message ?? 'invalid'}`,
          `value${sub}`,
        );
      }
      value = parsed.data;
    }
    // AI suggestions start unaccepted unless explicitly accepted; user values are accepted.
    const accepted = input.accepted ?? input.source === 'user';
    const existing = ctx.db.select().from(preferences).where(eq(preferences.key, input.key)).get();
    if (!existing) {
      ctx.insert(preferences, { key: input.key, value, source: input.source, accepted });
    } else if (existing.deletedAt) {
      ctx.replaceRow(preferences, existing.id, {
        ...existing,
        value,
        source: input.source,
        accepted,
        deletedAt: null,
        updatedAt: ctx.nowIso,
      });
    } else {
      ctx.update(preferences, existing.id, { value, source: input.source, accepted });
    }
    return { key: input.key, value };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    set_preference: typeof command;
  }
}
