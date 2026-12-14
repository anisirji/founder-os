import type { z } from 'zod';

export interface PreferenceDef<K extends string = string, S extends z.ZodType = z.ZodType> {
  /** dotted key, e.g. "checkin.cadence_minutes". Prefix with your domain. */
  key: K;
  schema: S;
  default: z.output<S>;
  description: string;
}

export type AnyPreference = PreferenceDef<string, z.ZodType>;

export function definePreference<const K extends string, S extends z.ZodType>(
  def: PreferenceDef<K, S>,
): PreferenceDef<K, S> {
  return def;
}
