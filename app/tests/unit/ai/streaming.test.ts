/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import {
  AiRefusalError,
  buildToolSpecs,
  createAiService,
  createAnthropicProvider,
  createContextBuilder,
  createOpenAIProvider,
  createToolExecutor,
  type ChatStreamEvent,
  type UsageRecord,
} from '@core/ai/index.js';
import type { RunCommand } from '@core/ai/tools/executor.js';
import { COMMANDS, fakeRunCommand } from './helpers/commands.js';
import {
  aText,
  aToolUse,
  anthropicMsg,
  mockFetch,
  oCall,
  oReasoning,
  oText,
  openaiResp,
  streamed,
} from './helpers/mockFetch.js';

/** Collects stream events and command runs into one ordered log. */
function recorder() {
  const log: string[] = [];
  const events: ChatStreamEvent[] = [];
  const f = fakeRunCommand();
  const run: RunCommand = async (name, input, ctx) => {
    log.push(`run ${name}`);
    return f.run(name, input, ctx);
  };
  const onStream = (e: ChatStreamEvent) => {
    events.push(e);
    log.push(e.type === 'tool' ? `tool ${e.step} ${e.name}` : `text ${e.step}`);
  };
  /** joined text per step */
  const textOf = (step: number) =>
    events
      .filter((e) => e.type === 'text' && e.step === step)
      .map((e) => (e as { text: string }).text)
      .join('');
  return { log, events, run, onStream, textOf, calls: f.calls };
}

/** "text 0", "text 0", "text 0" → "text 0" (deltas of one step are many; the order is what matters). */
const squash = (log: string[]) => log.filter((l, i) => l !== log[i - 1]);

function anthropic() {
  const m = mockFetch();
  const logged: UsageRecord[] = [];
  const p = createAnthropicProvider({
    apiKey: 'sk-test',
    fetch: m.fetch,
    maxRetries: 0,
    logUsage: (r) => void logged.push(r),
    newId: () => 'req_1',
  });
  return { m, p, logged };
}

function openai() {
  const m = mockFetch();
  const logged: UsageRecord[] = [];
  const p = createOpenAIProvider({
    apiKey: 'sk-oa',
    fetch: m.fetch,
    maxRetries: 0,
    logUsage: (r) => void logged.push(r),
    newId: () => 'req_1',
  });
  return { m, p, logged };
}

describe('Anthropic provider: streaming', () => {
  it('streams text deltas per step, reports the tool call, runs it, then streams the next step', async () => {
    const { m, p, logged } = anthropic();
    m.push(
      streamed(
        anthropicMsg([
          aText('Creating it now.'),
          aToolUse('tu_1', 'create_task', { title: 'Fix login', project: 'Learning' }),
        ]),
        { chunk: 4 },
      ),
      streamed(anthropicMsg([aText('Done: [tsk_1].')], { usage: { input_tokens: 300, output_tokens: 20 } }), {
        chunk: 3,
      }),
    );
    const r = recorder();
    const exec = createToolExecutor({ commands: COMMANDS, runCommand: r.run, batchId: 'b1' });
    const res = await p.chat(
      {
        system: 'SYS',
        messages: [{ role: 'user', content: 'add task fix login for Learning' }],
        tools: buildToolSpecs(COMMANDS),
        onToolCall: exec.handle,
        onStream: r.onStream,
      },
      { purpose: 'chat', mode: 'manual' },
    );

    // same result as the non-streaming path
    expect(res.text).toBe('Done: [tsk_1].');
    expect(res.finish).toBe('end');
    expect(res.toolCalls).toHaveLength(1);
    expect(res.toolCalls[0]!.call).toEqual({
      id: 'tu_1',
      name: 'create_task',
      input: { title: 'Fix login', project: 'Learning' },
    });
    expect(r.calls).toEqual([
      {
        name: 'create_task',
        input: { title: 'Fix login', project: 'Learning' },
        ctx: { actor: 'ai', batchId: 'b1' },
      },
    ]);

    // text of step 0, the tool call, the command run, then step 1's text
    expect(squash(r.log)).toEqual(['text 0', 'tool 0 create_task', 'run create_task', 'text 1']);
    expect(r.textOf(0)).toBe('Creating it now.');
    expect(r.textOf(1)).toBe('Done: [tsk_1].');
    expect(r.events.filter((e) => e.type === 'text' && e.step === 0).length).toBe(4); // 16 chars / 4

    // streaming requests; the second one carries the tool result
    expect(m.requests.map((q) => q.body.stream)).toEqual([true, true]);
    expect(m.requests[1]!.body.messages.at(-1).content[0]).toMatchObject({
      type: 'tool_result',
      tool_use_id: 'tu_1',
    });
    // usage from the final stream events, one row per API call
    expect(logged.map((l) => [l.input_tokens, l.output_tokens, l.request_id])).toEqual([
      [100, 50, 'req_1'],
      [300, 20, 'req_1'],
    ]);
    expect(res.usage).toMatchObject({ input_tokens: 400, output_tokens: 70, calls: 2 });
  });

  it('without onStream nothing streams (the other AI tasks stay non-streaming)', async () => {
    const { m, p } = anthropic();
    m.push(anthropicMsg([aText('Hi.')]));
    const res = await p.chat({ system: 'S', messages: [{ role: 'user', content: 'hi' }] });
    expect(res.text).toBe('Hi.');
    expect(m.requests[0]!.body.stream).toBeUndefined();
  });

  it('a throwing listener never breaks the turn', async () => {
    const { m, p } = anthropic();
    m.push(streamed(anthropicMsg([aText('Still fine.')])));
    const res = await p.chat({
      system: 'S',
      messages: [{ role: 'user', content: 'hi' }],
      onStream: () => {
        throw new Error('listener bug');
      },
    });
    expect(res.text).toBe('Still fine.');
  });

  it('a streamed refusal still throws AiRefusalError; max_tokens is reported', async () => {
    const a = anthropic();
    a.m.push(
      streamed(
        anthropicMsg([], { stop_reason: 'refusal', stop_details: { category: 'cyber', explanation: 'No.' } }),
      ),
    );
    await expect(
      a.p.chat({ system: 'S', messages: [{ role: 'user', content: 'x' }], onStream: () => {} }),
    ).rejects.toBeInstanceOf(AiRefusalError);

    const b = anthropic();
    b.m.push(streamed(anthropicMsg([aText('Cut off')], { stop_reason: 'max_tokens' })));
    const res = await b.p.chat({
      system: 'S',
      messages: [{ role: 'user', content: 'x' }],
      onStream: () => {},
    });
    expect(res).toMatchObject({ text: 'Cut off', finish: 'max_tokens' });
  });
});

describe('OpenAI provider: streaming', () => {
  it('streams output_text deltas, reports the function call, runs it, then streams the next step', async () => {
    const { m, p, logged } = openai();
    m.push(
      streamed(
        openaiResp([
          oReasoning(),
          oText('Let me add it.'),
          oCall('call_1', 'create_task', { title: 'Fix login', project: null, estimate_min: null }),
        ]),
        { chunk: 5 },
      ),
      streamed(openaiResp([oText('Created [tsk_1].')], { usage: { input: 300, output: 20, cached: 200 } })),
    );
    const r = recorder();
    const exec = createToolExecutor({ commands: COMMANDS, runCommand: r.run, batchId: 'b1' });
    const res = await p.chat(
      {
        system: 'SYS',
        messages: [{ role: 'user', content: 'add task fix login' }],
        tools: buildToolSpecs(COMMANDS),
        onToolCall: exec.handle,
        onStream: r.onStream,
      },
      { purpose: 'chat', mode: 'manual' },
    );

    expect(res.text).toBe('Created [tsk_1].');
    expect(res.finish).toBe('end');
    expect(r.calls[0]).toMatchObject({ name: 'create_task', input: { title: 'Fix login' } });
    expect(squash(r.log)).toEqual(['text 0', 'tool 0 create_task', 'run create_task', 'text 1']);
    expect(r.textOf(0)).toBe('Let me add it.');
    expect(r.textOf(1)).toBe('Created [tsk_1].');

    expect(m.requests.map((q) => q.body.stream)).toEqual([true, true]);
    // reasoning + the call travel back with the output (store:false), as without streaming
    const input2 = m.requests[1]!.body.input;
    expect(input2.some((i: any) => i.type === 'reasoning' && i.encrypted_content === 'enc')).toBe(true);
    expect(input2.at(-1)).toMatchObject({ type: 'function_call_output', call_id: 'call_1' });
    expect(logged.map((l) => [l.input_tokens, l.output_tokens, l.cached_input_tokens])).toEqual([
      [200, 40, 0],
      [300, 20, 200],
    ]);
  });

  it('an incomplete (max_output_tokens) stream finishes as max_tokens', async () => {
    const { m, p } = openai();
    m.push(
      streamed(openaiResp([oText('Partial')], { status: 'incomplete', incomplete: 'max_output_tokens' })),
    );
    const res = await p.chat({ system: 'S', messages: [{ role: 'user', content: 'x' }], onStream: () => {} });
    expect(res).toMatchObject({ text: 'Partial', finish: 'max_tokens' });
  });
});

describe('AiService: streamed chat', () => {
  const buildContext = createContextBuilder({
    now: () => new Date('2026-12-14T04:35:00Z'),
    timezone: () => 'Asia/Kolkata',
    getProjects: () => [{ id: 'p1', name: 'Learning', area: 'career' }],
    getPreferences: () => [],
    getActiveGoals: () => [],
    getTodayPlan: () => [],
    getCurrentSession: () => null,
  });

  it('chat() forwards progress in order with the tool runs in between; planDay streams too', async () => {
    const m = mockFetch();
    const r = recorder();
    const logged: UsageRecord[] = [];
    let n = 0;
    const svc = createAiService({
      getSettings: () => ({ provider: 'anthropic', keys: { anthropic: 'a' } }),
      deps: { fetch: m.fetch, maxRetries: 0, logUsage: (u) => void logged.push(u) },
      countAutoRequestsToday: () => 0,
      buildContext,
      commands: () => COMMANDS,
      runCommand: r.run,
      newId: () => `id${++n}`,
    });
    m.push(
      streamed(anthropicMsg([aText('Checking.'), aToolUse('tu_1', 'list_tasks', {})])),
      streamed(anthropicMsg([aToolUse('tu_2', 'create_task', { title: 'Fix login', project: 'Learning' })])),
      streamed(anthropicMsg([aText('Added **Fix login**.')])),
    );
    const turn = await svc.chat([], 'add fix login', { onStream: r.onStream });
    expect(turn.text).toBe('Added **Fix login**.');
    expect(turn.toolCalls.map((c) => c.call.name)).toEqual(['list_tasks', 'create_task']);
    expect(squash(r.log)).toEqual([
      'text 0',
      'tool 0 list_tasks',
      'run list_tasks',
      'tool 1 create_task',
      'run create_task',
      'text 2',
    ]);
    // one logical manual request, three API calls
    expect(logged.map((u) => [u.purpose, u.mode])).toEqual([
      ['chat', 'manual'],
      ['chat', 'manual'],
      ['chat', 'manual'],
    ]);
    expect(new Set(logged.map((u) => u.request_id)).size).toBe(1);

    r.log.length = 0;
    m.push(
      streamed(anthropicMsg([aToolUse('tu_3', 'propose_schedule', { date: '2026-12-14', blocks: [] })])),
      streamed(anthropicMsg([aText('Here is a plan.')])),
    );
    const plan = await svc.planDay('Plan today', 'manual', { onStream: r.onStream });
    expect(plan.text).toBe('Here is a plan.');
    expect(squash(r.log)).toEqual(['tool 0 propose_schedule', 'run propose_schedule', 'text 1']);
  });
});
