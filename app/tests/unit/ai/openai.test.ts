/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  AiRefusalError,
  StructuredOutputError,
  buildToolSpecs,
  createOpenAIProvider,
  createToolExecutor,
  type UsageRecord,
} from '@core/ai/index.js';
import { COMMANDS, fakeRunCommand } from './helpers/commands.js';
import { mockFetch, oCall, oReasoning, oRefusal, oText, openaiResp } from './helpers/mockFetch.js';

function setup(model?: string) {
  const m = mockFetch();
  const logged: UsageRecord[] = [];
  const p = createOpenAIProvider({
    apiKey: 'sk-oa',
    ...(model ? { model } : {}),
    fetch: m.fetch,
    maxRetries: 0,
    logUsage: (r) => {
      logged.push(r);
    },
  });
  return { m, p, logged };
}

describe('OpenAI provider: Responses API tool loop', () => {
  it('function_call → function_call_output → final text; store:false; reasoning carried', async () => {
    const { m, p, logged } = setup();
    m.push(
      openaiResp([
        oReasoning(),
        oCall('call_1', 'create_task', { title: 'Fix login', project: null, estimate_min: null }),
      ]),
      openaiResp([oText('Created [tsk_1].')], { usage: { input: 300, output: 20, cached: 200 } }),
    );
    const { run, calls } = fakeRunCommand();
    const exec = createToolExecutor({ commands: COMMANDS, runCommand: run, batchId: 'b9' });
    const res = await p.chat(
      {
        system: 'SYS',
        messages: [{ role: 'user', content: 'add fix login' }],
        tools: buildToolSpecs(COMMANDS),
        onToolCall: exec.handle,
      },
      { purpose: 'chat', mode: 'manual', requestId: 'r1' },
    );
    expect(res.text).toBe('Created [tsk_1].');
    // strict-mode nulls for optional fields are stripped before validation/execution
    expect(calls[0]).toEqual({
      name: 'create_task',
      input: { title: 'Fix login' },
      ctx: { actor: 'ai', batchId: 'b9' },
    });

    const r1 = m.requests[0]!;
    expect(r1.url).toContain('/responses');
    expect(r1.headers['authorization']).toBe('Bearer sk-oa');
    expect(r1.body).toMatchObject({
      model: 'gpt-6.2-sol',
      instructions: 'SYS',
      store: false,
      include: ['reasoning.encrypted_content'],
      reasoning: { effort: 'medium' },
      tool_choice: 'auto',
    });
    const ct = r1.body.tools.find((t: any) => t.name === 'create_task');
    expect(ct).toMatchObject({ type: 'function', strict: true });
    expect(ct.parameters.additionalProperties).toBe(false);
    expect(new Set(ct.parameters.required)).toEqual(new Set(['title', 'project', 'estimate_min']));

    const input2 = m.requests[1]!.body.input;
    // user msg, reasoning item, function_call item, function_call_output
    expect(input2.map((i: any) => i.type ?? i.role)).toEqual([
      'user',
      'reasoning',
      'function_call',
      'function_call_output',
    ]);
    expect(input2[3].call_id).toBe('call_1');
    expect(JSON.parse(input2[3].output)).toMatchObject({ ok: true });

    expect(logged.map((l) => l.request_id)).toEqual(['r1', 'r1']);
    expect(logged[1]).toMatchObject({ input_tokens: 300, cached_input_tokens: 200, provider: 'openai' });
    // 100*2 + 200*0.1 + 20*10 per 1M = 0.00042
    expect(logged[1]!.est_cost_usd).toBeCloseTo(0.00042, 8);
  });

  it('invalid JSON arguments become an error output, loop continues', async () => {
    const { m, p } = setup();
    m.push(openaiResp([oCall('c1', 'list_tasks', '{bad json')]), openaiResp([oText('Sorry.')]));
    const res = await p.chat({
      system: 's',
      messages: [{ role: 'user', content: 'x' }],
      tools: buildToolSpecs(COMMANDS),
      onToolCall: async () => ({ content: 'unused', isError: false }),
    });
    expect(res.toolCalls[0]!.outcome.isError).toBe(true);
    expect(m.requests[1]!.body.input.at(-1).output).toContain('not valid JSON');
  });

  it('toolChoice required is native and relaxes to auto after the first call', async () => {
    const { m, p } = setup();
    m.push(
      openaiResp([oCall('c1', 'propose_schedule', { date: '2026-12-14', blocks: [] })]),
      openaiResp([oText('Proposed.')]),
    );
    const { run } = fakeRunCommand();
    const exec = createToolExecutor({ commands: COMMANDS, runCommand: run, batchId: 'b' });
    await p.chat({
      system: 's',
      messages: [{ role: 'user', content: 'plan' }],
      tools: buildToolSpecs(COMMANDS, { include: ['propose_schedule'] }),
      toolChoice: 'required',
      onToolCall: exec.handle,
    });
    expect(m.requests[0]!.body.tool_choice).toBe('required');
    expect(m.requests[1]!.body.tool_choice).toBe('auto');
  });

  it('refusal content → AiRefusalError', async () => {
    const { m, p } = setup();
    m.push(openaiResp([oRefusal('I cannot help with that.')]));
    await expect(p.chat({ system: 's', messages: [{ role: 'user', content: 'x' }] })).rejects.toBeInstanceOf(
      AiRefusalError,
    );
  });
});

describe('OpenAI provider: structured outputs', () => {
  const Schema = z.object({
    title: z.string(),
    minutes: z.number().int().max(120),
    note: z.string().optional(),
  });

  it('uses text.format json_schema strict, de-nulls optionals, validates', async () => {
    const { m, p } = setup();
    m.push(openaiResp([oReasoning(), oText('{"title":"Prep","minutes":30,"note":null}')]));
    const res = await p.structured({
      system: 's',
      input: 'x',
      schema: Schema,
      schemaName: 'inbox extraction',
    });
    expect(res.value).toEqual({ title: 'Prep', minutes: 30 });
    const fmt = m.requests[0]!.body.text.format;
    expect(fmt).toMatchObject({ type: 'json_schema', name: 'inbox_extraction', strict: true });
    expect(fmt.schema.required).toEqual(['title', 'minutes', 'note']);
  });

  it('vision input → input_image data URL', async () => {
    const { m, p } = setup();
    m.push(openaiResp([oText('{"title":"a","minutes":1,"note":null}')]));
    await p.structured({
      system: 's',
      input: [
        { type: 'image', mediaType: 'image/jpeg', data: 'QUJD' },
        { type: 'text', text: 'read' },
      ],
      schema: Schema,
    });
    expect(m.requests[0]!.body.input[0].content[0]).toEqual({
      type: 'input_image',
      image_url: 'data:image/jpeg;base64,QUJD',
      detail: 'auto',
    });
  });

  it('validation failure → repair once → success', async () => {
    const { m, p } = setup();
    m.push(
      openaiResp([oText('{"title":"Prep","minutes":500,"note":null}')]),
      openaiResp([oText('{"title":"Prep","minutes":120,"note":null}')]),
    );
    const res = await p.structured({ system: 's', input: 'x', schema: Schema });
    expect(res.repaired).toBe(true);
    expect(res.value.minutes).toBe(120);
    const last = m.requests[1]!.body.input.at(-1);
    expect(last.role).toBe('user');
    expect(last.content).toMatch(/minutes/);
  });

  it('repairAttempts: 0 fails immediately', async () => {
    const { m, p } = setup();
    m.push(openaiResp([oText('{"title":"Prep","minutes":500,"note":null}')]));
    await expect(
      p.structured({ system: 's', input: 'x', schema: Schema, repairAttempts: 0 }),
    ).rejects.toBeInstanceOf(StructuredOutputError);
    expect(m.requests).toHaveLength(1);
  });

  it('incomplete (max_output_tokens) → truncated error', async () => {
    const { m, p } = setup();
    m.push(openaiResp([oText('{"title":')], { status: 'incomplete', incomplete: 'max_output_tokens' }));
    await expect(p.structured({ system: 's', input: 'x', schema: Schema })).rejects.toThrow(/cut off/);
  });

  it('non-strict schemas (records) fall back to strict:false', async () => {
    const { m, p } = setup();
    m.push(openaiResp([oText('{"m":{"a":1}}')]));
    const res = await p.structured({
      system: 's',
      input: 'x',
      schema: z.object({ m: z.record(z.string(), z.number()) }),
    });
    expect(res.value).toEqual({ m: { a: 1 } });
    expect(m.requests[0]!.body.text.format.strict).toBe(false);
  });
});
