import { z } from 'zod';

/**
 * Converts Zod schemas into the JSON Schema dialect each provider accepts.
 *
 * Targets:
 *  - `anthropic-tool`       tool input_schema (non-strict). Mostly untouched.
 *  - `anthropic-structured` output_config.format: every object gets additionalProperties:false;
 *                           numeric/string/array constraints are removed (validated client-side by Zod)
 *                           and folded into the description so the model still sees them. Nullable
 *                           properties become plain optional ones (dropped from `required`, no null
 *                           branch): Anthropic limits strict schemas to 16 union-typed parameters.
 *                           Use `fillOmittedNulls` on the result before validating with Zod.
 *  - `openai-strict`        Structured Outputs / strict function tools: as above, plus every property
 *                           is required; originally-optional ones become nullable. Use
 *                           `stripOptionalNulls` on the result before validating with Zod.
 *  - `openai-loose`         non-strict function tool (used when a schema can't be made strict, e.g. records).
 *
 * Zod remains the source of truth: model output is always validated with the original schema.
 */
export type SchemaTarget = 'anthropic-tool' | 'anthropic-structured' | 'openai-strict' | 'openai-loose';

export type JsonSchema = { [key: string]: unknown };

export interface ConvertedSchema {
  schema: JsonSchema;
  /** False if the schema has constructs strict mode can't express (records / open objects). */
  strictCompatible: boolean;
  /** The plain (pre-strict) JSON schema, used by stripOptionalNulls. */
  original: JsonSchema;
}

const STRIPPED_CONSTRAINTS = [
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'minLength',
  'maxLength',
  'pattern',
  'maxItems',
  'uniqueItems',
  'minProperties',
  'maxProperties',
  'propertyNames',
  'patternProperties',
  'contains',
  'minContains',
  'maxContains',
] as const;

// Zod emits these for z.number().int() etc.; they are noise to the model.
const SAFE_INT_BOUND = 9007199254740991;

function isObj(v: unknown): v is JsonSchema {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/** Raw Zod → JSON Schema (draft 2020-12), input side, without $schema. */
export function zodToJsonSchema(schema: z.ZodType): JsonSchema {
  const js = z.toJSONSchema(schema, {
    io: 'input',
    unrepresentable: 'any',
    target: 'draft-2020-12',
  }) as JsonSchema;
  delete js.$schema;
  normalize(js);
  return js;
}

/** Target-independent cleanup: type arrays → anyOf, drop format-generated regexes and int bounds. */
function normalize(node: JsonSchema): void {
  if (Array.isArray(node.type)) {
    const types = node.type as string[];
    const rest = { ...node };
    delete rest.type;
    for (const k of Object.keys(node)) delete node[k];
    node.anyOf = types.map((t) => ({ type: t }));
    for (const [k, v] of Object.entries(rest)) if (k !== 'anyOf') node[k] = v;
  }
  if (typeof node.format === 'string' && typeof node.pattern === 'string') delete node.pattern;
  if (node.maximum === SAFE_INT_BOUND) delete node.maximum;
  if (node.minimum === -SAFE_INT_BOUND) delete node.minimum;
  forEachChildSchema(node, normalize);
}

/** Visit only schema-valued keywords (never property-name maps' keys as keywords). */
function forEachChildSchema(node: JsonSchema, fn: (child: JsonSchema) => void): void {
  for (const key of ['properties', '$defs', 'definitions'] as const) {
    const map = node[key];
    if (isObj(map)) for (const v of Object.values(map)) if (isObj(v)) fn(v);
  }
  for (const key of ['items', 'additionalProperties', 'not', 'if', 'then', 'else'] as const) {
    const v = node[key];
    if (isObj(v)) fn(v);
  }
  for (const key of ['anyOf', 'oneOf', 'allOf', 'prefixItems'] as const) {
    const arr = node[key];
    if (Array.isArray(arr)) for (const v of arr) if (isObj(v)) fn(v);
  }
}

function describeConstraints(node: JsonSchema, removed: string[]): void {
  if (removed.length === 0) return;
  const note = `Constraints: ${removed.join(', ')}.`;
  node.description =
    typeof node.description === 'string' && node.description ? `${node.description} ${note}` : note;
}

interface WalkState {
  strictCompatible: boolean;
}

function makeNullable(node: JsonSchema): JsonSchema {
  if (Array.isArray(node.anyOf)) {
    const has = (node.anyOf as unknown[]).some((b) => isObj(b) && b.type === 'null');
    if (!has) (node.anyOf as unknown[]).push({ type: 'null' });
    return node;
  }
  if (node.type === 'null') return node;
  if ('$ref' in node || 'enum' in node || 'const' in node || typeof node.type !== 'string') {
    const { description, ...rest } = node;
    return { anyOf: [rest, { type: 'null' }], ...(description !== undefined ? { description } : {}) };
  }
  return { ...node, type: [node.type, 'null'] };
}

/** True when the schema node admits null directly (null branch, `type: 'null'` or null in an enum). */
function isNullable(node: JsonSchema): boolean {
  if (Array.isArray(node.anyOf) && (node.anyOf as unknown[]).some((b) => isObj(b) && b.type === 'null'))
    return true;
  return Array.isArray(node.enum) && (node.enum as unknown[]).includes(null);
}

/** `X | null` → `X` (keeps the description). Returns null when nothing but null is left. */
function withoutNull(node: JsonSchema): JsonSchema | null {
  if (Array.isArray(node.enum)) {
    const values = (node.enum as unknown[]).filter((v) => v !== null);
    return values.length ? { ...node, enum: values } : null;
  }
  const branches = (node.anyOf as unknown[]).filter((b) => !(isObj(b) && b.type === 'null'));
  if (branches.length === 0) return null;
  const { anyOf: _anyOf, ...rest } = node;
  if (branches.length > 1) return { ...rest, anyOf: branches };
  const only = branches[0] as JsonSchema;
  const merged: JsonSchema = { ...only, ...rest };
  if (rest.description === undefined && only.description !== undefined) merged.description = only.description;
  return merged;
}

function strictWalk(node: JsonSchema, target: SchemaTarget, st: WalkState): void {
  const removed: string[] = [];
  for (const key of STRIPPED_CONSTRAINTS) {
    if (key in node) {
      if (key === 'pattern' || key === 'propertyNames' || key === 'patternProperties' || key === 'contains') {
        if (key === 'pattern') removed.push(`pattern ${String(node[key])}`);
      } else {
        removed.push(`${key} ${JSON.stringify(node[key])}`);
      }
      delete node[key];
    }
  }
  if ('minItems' in node) {
    const v = node.minItems as number;
    if (v !== 0 && v !== 1) {
      removed.push(`minItems ${v}`);
      delete node.minItems;
    }
  }
  if ('default' in node) {
    removed.push(`default ${JSON.stringify(node.default)}`);
    delete node.default;
  }
  describeConstraints(node, removed);

  const isObjectType = node.type === 'object' || isObj(node.properties);
  if (isObjectType) {
    if (isObj(node.additionalProperties)) st.strictCompatible = false;
    if (node.additionalProperties === true) st.strictCompatible = false;
    if (!isObj(node.properties)) node.properties = {};
    node.additionalProperties = false;
    if (target === 'openai-strict' && isObj(node.properties)) {
      const props = node.properties;
      const req = new Set(Array.isArray(node.required) ? (node.required as string[]) : []);
      for (const key of Object.keys(props)) {
        const child = props[key];
        if (!req.has(key) && isObj(child)) props[key] = makeNullable(child);
      }
      node.required = Object.keys(props);
    }
    if (target === 'anthropic-structured' && isObj(node.properties)) {
      // Anthropic caps strict schemas at 16 union-typed parameters, and `T | null` counts as a union.
      // Non-required properties are allowed, so "may be null" becomes "may be omitted";
      // fillOmittedNulls() puts the nulls back before Zod validation.
      const props = node.properties;
      const req = Array.isArray(node.required) ? (node.required as string[]) : [];
      const dropped = new Set<string>();
      for (const key of Object.keys(props)) {
        const child = props[key];
        if (!isObj(child) || !isNullable(child)) continue;
        const plain = withoutNull(child);
        if (!plain) continue;
        props[key] = plain;
        dropped.add(key);
      }
      if (dropped.size) node.required = req.filter((k) => !dropped.has(k));
    }
  }
  forEachChildSchema(node, (child) => strictWalk(child, target, st));
}

export function toProviderSchema(schema: z.ZodType, target: SchemaTarget): ConvertedSchema {
  const original = zodToJsonSchema(schema);
  const out = clone(original);
  const st: WalkState = { strictCompatible: true };
  if (target === 'anthropic-structured' || target === 'openai-strict') {
    strictWalk(out, target, st);
  } else {
    // Loose targets: just make sure the root is an object schema.
    if (out.type !== 'object') st.strictCompatible = false;
  }
  if (out.type !== 'object') {
    // Providers require an object root for tool inputs / structured outputs.
    st.strictCompatible = false;
  }
  return { schema: out, strictCompatible: st.strictCompatible, original };
}

// ---------------------------------------------------------------------------
// Undo the "optional → nullable" rewrite for OpenAI strict outputs.
// ---------------------------------------------------------------------------

function resolveRef(root: JsonSchema, node: JsonSchema): JsonSchema {
  const ref = node.$ref;
  if (typeof ref !== 'string' || !ref.startsWith('#/')) return node;
  let cur: unknown = root;
  for (const part of ref.slice(2).split('/')) {
    if (!isObj(cur)) return node;
    cur = cur[part.replace(/~1/g, '/').replace(/~0/g, '~')];
  }
  return isObj(cur) ? cur : node;
}

function allowsNull(root: JsonSchema, node: JsonSchema): boolean {
  const n = resolveRef(root, node);
  if (n.type === 'null') return true;
  if (Array.isArray(n.type) && (n.type as string[]).includes('null')) return true;
  if (Array.isArray(n.enum) && (n.enum as unknown[]).includes(null)) return true;
  for (const key of ['anyOf', 'oneOf'] as const) {
    const arr = n[key];
    if (Array.isArray(arr) && arr.some((b) => isObj(b) && allowsNull(root, b))) return true;
  }
  return false;
}

function strip(root: JsonSchema, node: JsonSchema, value: unknown): unknown {
  const n = resolveRef(root, node);
  if (Array.isArray(value)) {
    const items = n.items;
    return isObj(items) ? value.map((v) => strip(root, items, v)) : value;
  }
  if (!isObj(value)) return value;

  const branches = [
    ...(Array.isArray(n.anyOf) ? n.anyOf : []),
    ...(Array.isArray(n.oneOf) ? n.oneOf : []),
  ].filter(isObj);
  if (branches.length > 0 && !isObj(n.properties)) {
    const keys = Object.keys(value);
    const match = branches
      .map((b) => resolveRef(root, b))
      .find((b) => isObj(b.properties) && keys.every((k) => k in (b.properties as JsonSchema)));
    return match ? strip(root, match, value) : value;
  }
  if (!isObj(n.properties)) return value;
  const props = n.properties;
  const req = new Set(Array.isArray(n.required) ? (n.required as string[]) : []);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    const child = props[k];
    if (v === null && !req.has(k) && isObj(child) && !allowsNull(root, child)) continue;
    out[k] = isObj(child) ? strip(root, child, v) : v;
  }
  return out;
}

/**
 * OpenAI strict mode forces optional fields to be present as `null`. Remove those nulls
 * (only where the original schema did not allow null) so the Zod schema validates.
 */
export function stripOptionalNulls(original: JsonSchema, value: unknown): unknown {
  return strip(original, original, value);
}

// ---------------------------------------------------------------------------
// Undo the "nullable → omitted" rewrite for Anthropic structured outputs.
// ---------------------------------------------------------------------------

function fill(root: JsonSchema, node: JsonSchema, value: unknown): unknown {
  const n = resolveRef(root, node);
  if (Array.isArray(value)) {
    const items = n.items;
    return isObj(items) ? value.map((v) => fill(root, items, v)) : value;
  }
  if (!isObj(value)) return value;
  const branches = [
    ...(Array.isArray(n.anyOf) ? n.anyOf : []),
    ...(Array.isArray(n.oneOf) ? n.oneOf : []),
  ].filter(isObj);
  if (branches.length > 0 && !isObj(n.properties)) {
    const keys = Object.keys(value);
    const match = branches
      .map((b) => resolveRef(root, b))
      .find((b) => isObj(b.properties) && keys.every((k) => k in (b.properties as JsonSchema)));
    return match ? fill(root, match, value) : value;
  }
  if (!isObj(n.properties)) return value;
  const props = n.properties;
  const req = new Set(Array.isArray(n.required) ? (n.required as string[]) : []);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    const child = props[k];
    out[k] = isObj(child) ? fill(root, child, v) : v;
  }
  for (const [k, child] of Object.entries(props)) {
    if (!(k in out) && req.has(k) && isObj(child) && allowsNull(root, child)) out[k] = null;
  }
  return out;
}

/**
 * Anthropic structured outputs omit nullable fields instead of sending `null` (see `anthropic-structured`).
 * Put the `null`s back where the original schema requires the key and allows null, so the Zod schema validates.
 */
export function fillOmittedNulls(original: JsonSchema, value: unknown): unknown {
  return fill(original, original, value);
}
