/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { stripOptionalNulls, toProviderSchema } from '@core/ai/index.js';

const S = z.object({
  title: z.string().min(2).describe('Title'),
  estimate: z.number().int().min(5).optional(),
  pattern: z.string().optional().describe('a property literally named pattern'),
  when: z.iso.datetime(),
  tags: z.array(z.string()).max(3),
  note: z.string().nullable(),
  sub: z.object({ a: z.string(), b: z.boolean().optional() }).optional(),
});

describe('toProviderSchema', () => {
  it('anthropic-tool keeps constraints and optional fields', () => {
    const { schema } = toProviderSchema(S, 'anthropic-tool');
    expect(schema.type).toBe('object');
    expect(schema.$schema).toBeUndefined();
    const props = schema.properties as any;
    expect(props.title.minLength).toBe(2);
    expect(schema.required).toEqual(['title', 'when', 'tags', 'note']);
    // format-generated regex is removed, format kept
    expect(props.when.format).toBe('date-time');
    expect(props.when.pattern).toBeUndefined();
  });

  it('anthropic-structured strips unsupported constraints into the description and closes objects', () => {
    const { schema, strictCompatible } = toProviderSchema(S, 'anthropic-structured');
    expect(strictCompatible).toBe(true);
    const props = schema.properties as any;
    expect(schema.additionalProperties).toBe(false);
    expect(props.sub.additionalProperties).toBe(false);
    expect(props.title.minLength).toBeUndefined();
    expect(props.title.description).toContain('minLength 2');
    expect(props.tags.maxItems).toBeUndefined();
    // optional stays optional for Anthropic
    expect(schema.required).not.toContain('estimate');
    // a property NAMED "pattern" survives (we only strip keywords, not property names)
    expect(props.pattern).toBeDefined();
  });

  it('openai-strict makes every property required and optional ones nullable', () => {
    const { schema } = toProviderSchema(S, 'openai-strict');
    const props = schema.properties as any;
    expect(new Set(schema.required as string[])).toEqual(new Set(Object.keys(props)));
    expect(props.estimate.type).toEqual(['integer', 'null']);
    expect(props.sub.anyOf ?? props.sub.type).toBeDefined();
    const sub = props.sub.anyOf ? props.sub.anyOf[0] : props.sub;
    expect(sub.required).toEqual(['a', 'b']);
  });

  it('records are flagged as not strict-compatible', () => {
    const R = z.object({ m: z.record(z.string(), z.number()) });
    expect(toProviderSchema(R, 'openai-strict').strictCompatible).toBe(false);
    expect(toProviderSchema(R, 'anthropic-structured').strictCompatible).toBe(false);
  });

  it('stripOptionalNulls undoes strict nulls but keeps real nullables', () => {
    const conv = toProviderSchema(S, 'openai-strict');
    const fromModel = {
      title: 'Hi there',
      estimate: null,
      pattern: null,
      when: '2026-12-14T10:00:00Z',
      tags: [],
      note: null,
      sub: { a: 'x', b: null },
    };
    const cleaned = stripOptionalNulls(conv.original, fromModel) as any;
    expect('estimate' in cleaned).toBe(false);
    expect('pattern' in cleaned).toBe(false);
    expect(cleaned.note).toBeNull();
    expect(cleaned.sub).toEqual({ a: 'x' });
    expect(S.safeParse(cleaned).success).toBe(true);
    // without stripping, Zod rejects the nulls
    expect(S.safeParse(fromModel).success).toBe(false);
  });
});
