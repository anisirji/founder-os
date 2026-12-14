import { describe, expect, it } from 'vitest';
import {
  fillOmittedNulls,
  makeCheckinSchema,
  makeInboxExtractionSchema,
  makeReviewSchema,
  toProviderSchema,
  type JsonSchema,
} from '@core/ai';
import { vocabularyParams } from '@core/ai/transcribe';

const PROJECTS = ['Career', 'Side project', 'Client work', 'Learning', 'Personal'];
const ANTHROPIC_UNION_PARAM_LIMIT = 16;

const isObj = (v: unknown): v is JsonSchema => typeof v === 'object' && v !== null && !Array.isArray(v);
const isUnion = (n: JsonSchema) =>
  Array.isArray(n.anyOf) ||
  Array.isArray(n.oneOf) ||
  Array.isArray(n.type) ||
  (Array.isArray(n.enum) && n.enum.includes(null));

/** Counts properties (at any depth) whose schema is a union — what Anthropic limits to 16. */
function unionParams(node: unknown): number {
  if (!isObj(node)) return 0;
  let n = 0;
  if (isObj(node.properties)) for (const p of Object.values(node.properties)) if (isObj(p) && isUnion(p)) n++;
  for (const v of Object.values(node)) {
    if (Array.isArray(v)) for (const x of v) n += unionParams(x);
    else if (isObj(v)) n += unionParams(v);
  }
  return n;
}

const STRUCTURED = {
  inbox: makeInboxExtractionSchema(PROJECTS),
  inboxNoProjects: makeInboxExtractionSchema(),
  checkin: makeCheckinSchema(
    { start: '2026-12-15T03:30:00.000Z', end: '2026-12-15T04:30:00.000Z' },
    PROJECTS,
  ),
  review: makeReviewSchema(['iv_1', 'blk_2'], ['create_task']),
};

describe('Anthropic structured schemas', () => {
  for (const [name, schema] of Object.entries(STRUCTURED)) {
    it(`${name}: at most ${ANTHROPIC_UNION_PARAM_LIMIT} union-typed parameters`, () => {
      const { schema: sent } = toProviderSchema(schema, 'anthropic-structured');
      expect(unionParams(sent)).toBeLessThanOrEqual(ANTHROPIC_UNION_PARAM_LIMIT);
    });
  }

  it('the inbox schema had more than 16 nullable params before the fix (regression guard)', () => {
    const { original } = toProviderSchema(STRUCTURED.inbox, 'anthropic-structured');
    expect(unionParams(original)).toBeGreaterThan(ANTHROPIC_UNION_PARAM_LIMIT);
  });

  it('omitted nullable fields are filled back with null so Zod validates', () => {
    const conv = toProviderSchema(STRUCTURED.inbox, 'anthropic-structured');
    const modelOutput = {
      tasks: [
        {
          title: 'Fix Learning driver login',
          project: 'Learning',
          estimate_min: 90,
          evidence: 'Fix Learning driver login',
        },
      ],
      goals: [],
      events: [
        {
          title: 'Call with Riya',
          start_at: '2026-12-16T16:00:00+05:30',
          project: 'Career',
          kind: 'meeting',
          evidence: 'Call with Riya Wed 4pm',
        },
      ],
      updates: [],
    };
    expect(STRUCTURED.inbox.safeParse(modelOutput).success).toBe(false);
    const filled = fillOmittedNulls(conv.original, modelOutput);
    const parsed = STRUCTURED.inbox.parse(filled);
    expect(parsed.tasks[0]).toMatchObject({
      next_action: null,
      due_at: null,
      priority: null,
      estimate_min: 90,
    });
    expect(parsed.events[0]!.end_at).toBeNull();
  });

  it('nullable properties are optional, not null-typed, in the schema sent to Anthropic', () => {
    const { schema } = toProviderSchema(STRUCTURED.inbox, 'anthropic-structured');
    const task = ((schema.properties as JsonSchema).tasks as JsonSchema).items as JsonSchema;
    expect(task.required).toEqual(['title', 'evidence']);
    expect((task.properties as JsonSchema).project).toMatchObject({ enum: PROJECTS });
  });
});

describe('transcription vocabulary', () => {
  it('uses keywords for gpt-transcribe and a prompt for older models', () => {
    expect(vocabularyParams('gpt-transcribe', ['Side project', 'Learning', 'Side project', ' '])).toEqual({
      keywords: ['Side project', 'Learning'],
    });
    expect(vocabularyParams('gpt-4o-transcribe', ['Side project'])).toEqual({
      prompt: 'Names and terms that may appear: Side project.',
    });
    expect(vocabularyParams('gpt-transcribe', undefined)).toEqual({});
  });
});
