import type { z } from 'zod';

/**
 * Type-level registry of commands, filled by declaration merging.
 * Every `*.cmd.ts` file augments this interface for its own command:
 *
 *   declare module '@shared/commands' { interface CommandMap { create_project: typeof command } }
 *
 * The renderer uses it to type `ani.run(name, input)`. Nobody edits this file to add a command.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface CommandMap {}

export type CommandName = keyof CommandMap & string;

type SchemaOf<K extends CommandName, P extends 'input' | 'output'> =
  CommandMap[K] extends Record<P, infer S> ? (S extends z.ZodType ? S : never) : never;

/** What callers pass (before defaults/coercion). */
export type CommandInput<K extends CommandName> = z.input<SchemaOf<K, 'input'>>;
/** What callers receive. */
export type CommandOutput<K extends CommandName> = z.output<SchemaOf<K, 'output'>>;
