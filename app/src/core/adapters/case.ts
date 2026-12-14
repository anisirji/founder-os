/**
 * snake_case ⇄ camelCase helpers for module adapters.
 *
 * Some integrated modules (importexport, logic's palette parser, capture) speak SPEC-style snake_case
 * command inputs (`project_id`, `due_at`), while app commands use camelCase Zod inputs (`projectId`,
 * CONVENTIONS §4/§12). Adapters convert at the boundary instead of changing either side.
 */

export const snakeToCamel = (s: string): string =>
  s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
export const camelToSnake = (s: string): string => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && Object.getPrototypeOf(v) === Object.prototype;

function mapKeys(value: unknown, fn: (k: string) => string): unknown {
  if (Array.isArray(value)) return value.map((v) => mapKeys(v, fn));
  if (!isPlainObject(value)) return value; // Dates, Uint8Arrays etc. pass through untouched
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[fn(k)] = mapKeys(v, fn);
  return out;
}

/** Deep: `{ project_id, indicators: [{ weekly_target }] }` → `{ projectId, indicators: [{ weeklyTarget }] }`. */
export const camelizeKeys = <T = unknown>(value: unknown): T => mapKeys(value, snakeToCamel) as T;
/** Deep inverse of `camelizeKeys`. */
export const snakeifyKeys = <T = unknown>(value: unknown): T => mapKeys(value, camelToSnake) as T;
/** Dotted field path from a camelCase command error (`indicators.0.weeklyTarget`) → snake_case. */
export const snakeField = (field: string | undefined): string | undefined =>
  field === undefined ? undefined : field.split('.').map(camelToSnake).join('.');
