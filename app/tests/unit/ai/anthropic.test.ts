/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  AiRefusalError,
  StructuredOutputError,
  buildToolSpecs,
  createAnthropicProvider,
  createToolExecutor,
  type UsageRecord,
} from '@core/ai/index.js';
import { COMMANDS, fakeRunCommand } from './helpers/commands.js';
import { aText, aToolUse, anthropicMsg, mockFetch } from './helpers/mockFetch.js';

function setup(model?: string) {
  const m = mockFetch();
  const logged: UsageRecord[] = [];
  const p = createAnthropicProvider({
    apiKey: 'sk-test',
    ...(model ? { model } : {}),
    fetch: m.fetch,
    maxRetries: 0,
    logUsage: (r) => {
      logged.push(r);
    },
    now: () => new Date('2026-12-14T05:00:00Z'),
    newId: () => 'req_1',
  });
  return { m, p, logged };
}

describe('Anthropic provider: chat + tool loop', () => {
  it('runs tool_use → tool_result → final text, and logs usage per call', async () => {
    const { m, p, logged } = setup();
    m.push(
      anthropicMsg([
        aText('Creating it.'),
        aToolUse('tu_1', 'create_task', { title: 'Fix login', project: 'Learning' }),
      ]),
      anthropicMsg([aText('Done: [tsk_1].')]),
    );
    const { run, calls } = fakeRunCommand();
    const exec = createToolExecutor({ commands: COMMANDS, runCommand: run, batchId: 'b1' });
    const res = await p.chat(
      {
        system: 'SYS',
        messages: [{ role: 'user', content: 'add task fix login for Learning' }],
        tools: buildToolSpecs(COMMANDS),
        onToolCall: exec.handle,
      },
      { purpose: 'chat', mode: 'manual' },
    );

    expect(res.text).toBe('Done: [tsk_1].');
    expect(res.finish).toBe('end');
    expect(res.toolCalls).toHaveLength(1);
    expect(calls).toEqual([
      {
        name: 'create_task',
        input: { title: 'Fix login', project: 'Learning' },
        ctx: { actor: 'ai', batchId: 'b1' },
      },
    ]);

    // Request 1 shape
    const r1 = m.requests[0]!;
    expect(r1.url).toContain('/v1/messages');
    expect(r1.headers['authorization']).toBe('Bearer sk-test'); // SDK 1.x sends API keys as Bearer
    expect(r1.headers['anthropic-beta']).toContain('server-side-fallback-2026-07-01');
    expect(r1.body.fallbacks).toBe('default');
    expect(r1.body.model).toBe('claude-sonnet-5-5');
    expect(r1.body.system[0]).toMatchObject({ text: 'SYS', cache_control: { type: 'ephemeral' } });
    expect(r1.body.output_config).toEqual({ effort: 'medium' });
    expect(r1.body.thinking).toBeUndefined();
    expect(r1.body.tool_choice).toEqual({ type: 'auto' });
    const names = r1.body.tools.map((t: any) => t.name);
    expect(names).toContain('create_task');
    expect(names).not.toContain('restore_backup');
    // Tools are sorted (byte-stable for caching)
    expect([...names].sort()).toEqual(names);

    // Request 2 carries the assistant turn unchanged + one user message with the tool_result
    const r2 = m.requests[1]!;
    const msgs = r2.body.messages;
    expect(msgs).toHaveLength(3);
    expect(msgs[1].role).toBe('assistant');
    expect(msgs[1].content[1]).toMatchObject({ type: 'tool_use', id: 'tu_1' });
    expect(msgs[2].content[0].type).toBe('tool_result');
    expect(msgs[2].content[0].tool_use_id).toBe('tu_1');
    expect(JSON.parse(msgs[2].content[0].content)).toMatchObject({ ok: true, data: { id: 'tsk_1' } });

    expect(logged).toHaveLength(2);
    expect(logged[0]).toMatchObject({
      purpose: 'chat',
      mode: 'manual',
      request_id: 'req_1',
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      input_tokens: 100,
      output_tokens: 50,
    });
    expect(res.usage).toMatchObject({
      input_tokens: 200,
      output_tokens: 100,
      calls: 2,
      est_cost_usd: 0.0028,
    });
  });

  it('sends command errors back as is_error tool results', async () => {
    const { m, p } = setup();
    m.push(
      anthropicMsg([aToolUse('tu_1', 'move_block', { id: 'blk_fixed', start_at: 'a', end_at: 'b' })]),
      anthropicMsg([aText('That block is fixed, so I left it.')]),
    );
    const { run } = fakeRunCommand();
    const exec = createToolExecutor({ commands: COMMANDS, runCommand: run, batchId: 'b' });
    const res = await p.chat({
      system: 's',
      messages: [{ role: 'user', content: 'move it' }],
      tools: buildToolSpecs(COMMANDS),
      onToolCall: exec.handle,
    });
    const tr = m.requests[1]!.body.messages[2].content[0];
    expect(tr.is_error).toBe(true);
    expect(tr.content).toContain('locked');
    expect(res.toolCalls[0]!.outcome.isError).toBe(true);
  });

  it('toolChoice required on claude-opus-5-5 uses auto + nudge (forced choice would 400)', async () => {
    const { m, p } = setup();
    m.push(
      anthropicMsg([aText('Here is a plan in prose.')]),
      anthropicMsg([aToolUse('tu_1', 'propose_schedule', { date: '2026-12-14', blocks: [] })]),
      anthropicMsg([aText('Proposed.')]),
    );
    const { run } = fakeRunCommand();
    const exec = createToolExecutor({ commands: COMMANDS, runCommand: run, batchId: 'b' });
    const res = await p.chat({
      system: 'PLAN',
      messages: [{ role: 'user', content: 'plan my day' }],
      tools: buildToolSpecs(COMMANDS, { include: ['propose_schedule'] }),
      toolChoice: 'required',
      onToolCall: exec.handle,
    });
    expect(m.requests[0]!.body.tool_choice).toEqual({ type: 'auto' });
    expect(m.requests[0]!.body.system[0].text).toContain(
      'You must answer by calling one of the provided tools',
    );
    // second request includes the nudge as a new user turn (append-only)
    const msgs = m.requests[1]!.body.messages;
    expect(msgs.at(-1)).toMatchObject({ role: 'user' });
    expect(res.toolCalls.map((t) => t.call.name)).toEqual(['propose_schedule']);
    expect(res.text).toBe('Proposed.');
  });

  it('toolChoice required on a model that allows forcing sends {type:"any"} once, then auto', async () => {
    const { m, p } = setup('claude-opus-5');
    m.push(
      anthropicMsg([aToolUse('tu_1', 'get_day_plan', { date: '2026-12-14' })], { model: 'claude-opus-5' }),
      anthropicMsg([aText('ok')], { model: 'claude-opus-5' }),
    );
    const { run } = fakeRunCommand();
    const exec = createToolExecutor({ commands: COMMANDS, runCommand: run, batchId: 'b' });
    await p.chat({
      system: 's',
      messages: [{ role: 'user', content: 'x' }],
      tools: buildToolSpecs(COMMANDS),
      toolChoice: 'required',
      onToolCall: exec.handle,
    });
    expect(m.requests[0]!.body.tool_choice).toEqual({ type: 'any' });
    expect(m.requests[1]!.body.tool_choice).toEqual({ type: 'auto' });
  });

  it('stops at maxSteps', async () => {
    const { m, p } = setup();
    for (let i = 0; i < 3; i++) m.push(anthropicMsg([aToolUse(`tu_${i}`, 'list_tasks', {})]));
    const handler = vi.fn(async () => ({ content: '[]', isError: false }));
    const res = await p.chat({
      system: 's',
      messages: [{ role: 'user', content: 'x' }],
      tools: buildToolSpecs(COMMANDS),
      onToolCall: handler,
      maxSteps: 3,
    });
    expect(res.finish).toBe('max_steps');
    expect(handler).toHaveBeenCalledTimes(3);
  });

  it('refusal → AiRefusalError', async () => {
    const { m, p } = setup();
    m.push(
      anthropicMsg([], {
        stop_reason: 'refusal',
        stop_details: { type: 'refusal', category: 'cyber', explanation: 'no' },
      }),
    );
    await expect(p.chat({ system: 's', messages: [{ role: 'user', content: 'x' }] })).rejects.toBeInstanceOf(
      AiRefusalError,
    );
  });

  it('images become base64 image blocks; HEIC is rejected before any request', async () => {
    const { m, p } = setup();
    m.push(anthropicMsg([aText('{"a":"b"}')]));
    await p.structured({
      system: 's',
      input: [
        { type: 'image', mediaType: 'image/png', data: 'AAAA' },
        { type: 'text', text: 'what is this' },
      ],
      schema: z.object({ a: z.string() }),
    });
    expect(m.requests[0]!.body.messages[0].content[0]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: 'AAAA' },
    });
    await expect(
      p.structured({
        system: 's',
        input: [{ type: 'image', mediaType: 'image/heic' as any, data: 'x' }],
        schema: z.object({ a: z.string() }),
      }),
    ).rejects.toThrow(/Unsupported media/);
    expect(m.requests).toHaveLength(1);
  });
});

describe('Anthropic provider: structured', () => {
  const Schema = z.object({
    title: z.string(),
    minutes: z.number().int().max(120),
  });

  it('sends output_config.format json_schema and validates', async () => {
    const { m, p } = setup();
    m.push(anthropicMsg([aText('{"title":"Prep","minutes":45}')]));
    const res = await p.structured({ system: 's', input: 'x', schema: Schema, purpose: 'inbox_extraction' });
    expect(res.value).toEqual({ title: 'Prep', minutes: 45 });
    expect(res.repaired).toBe(false);
    const body = m.requests[0]!.body;
    expect(body.output_config.effort).toBe('low');
    expect(body.output_config.format.type).toBe('json_schema');
    expect(body.output_config.format.schema.additionalProperties).toBe(false);
    // max(120) is enforced by Zod, not sent to the API
    expect(body.output_config.format.schema.properties.minutes.maximum).toBeUndefined();
  });

  it('validation failure → one repair turn → success', async () => {
    const { m, p, logged } = setup();
    m.push(
      anthropicMsg([aText('{"title":"Prep","minutes":300}')]),
      anthropicMsg([aText('{"title":"Prep","minutes":90}')]),
    );
    const res = await p.structured({ system: 's', input: 'x', schema: Schema });
    expect(res.value.minutes).toBe(90);
    expect(res.repaired).toBe(true);
    expect(res.usage.calls).toBe(2);
    const msgs = m.requests[1]!.body.messages;
    expect(msgs).toHaveLength(3);
    expect(msgs[1].role).toBe('assistant');
    expect(msgs[2].content).toContain('minutes');
    expect(logged).toHaveLength(2);
  });

  it('second failure → StructuredOutputError (no third call)', async () => {
    const { m, p } = setup();
    m.push(anthropicMsg([aText('not json')]), anthropicMsg([aText('{"title":1}')]));
    const err = await p.structured({ system: 's', input: 'x', schema: Schema }).catch((e) => e);
    expect(err).toBeInstanceOf(StructuredOutputError);
    expect(m.requests).toHaveLength(2);
  });

  it('max_tokens stop → OutputTruncatedError', async () => {
    const { m, p } = setup();
    m.push(anthropicMsg([aText('{"title":')], { stop_reason: 'max_tokens' }));
    await expect(p.structured({ system: 's', input: 'x', schema: Schema })).rejects.toThrow(/cut off/);
  });

  it('haiku: no effort and no fallback beta', async () => {
    const { m, p } = setup('claude-haiku-4-5');
    m.push(anthropicMsg([aText('{"title":"a","minutes":1}')], { model: 'claude-haiku-4-5' }));
    await p.structured({ system: 's', input: 'x', schema: Schema });
    const r = m.requests[0]!;
    expect(r.body.output_config.effort).toBeUndefined();
    expect(r.body.fallbacks).toBeUndefined();
    expect(r.headers['anthropic-beta']).toBeUndefined();
  });
});
