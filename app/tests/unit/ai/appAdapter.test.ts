import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineCommand } from '@core/bus/types';
import { projects } from '@core/db/schema';
import {
  aiCommandsFromBus,
  aiRunCommandViaBus,
  aiSettingsFromApp,
  aiUsageLogger,
  countAutoRequestsToday,
} from '@core/ai/appAdapter';
import { buildToolSpecs, createToolExecutor } from '@core/ai';
import { createTestEnv, expectOk } from '../../helpers/db';

const rename = defineCommand({
  name: 'test_rename_project',
  description: 'Rename a project (test only).',
  input: z.object({ id: z.string(), name: z.string() }),
  output: z.object({ id: z.string() }),
  mutates: true,
  run(ctx, input) {
    ctx.update(projects, input.id, { name: input.name });
    return { id: input.id };
  },
});

describe('AI app adapter', () => {
  it('maps preferences and secrets to AiSettings', () => {
    const env = createTestEnv();
    env.platform.secrets.set('openai.api_key', 'sk-test');
    const s = aiSettingsFromApp(env.db);
    expect(s.provider).toBe('anthropic');
    expect(s.keys).toEqual({ anthropic: null, openai: 'sk-test' });
    expect(s.models).toEqual({
      anthropic: 'claude-sonnet-5-5',
      openai: 'gpt-6.2-sol',
      transcribe: 'gpt-transcribe',
    });
    expect(s.dailyAutoCap).toBe(50);
    env.close();
  });

  it('exposes bus commands as tool specs (exposeToAi:false hidden)', () => {
    const env = createTestEnv();
    const names = buildToolSpecs(aiCommandsFromBus(env.bus)).map((t) => t.name);
    expect(names).toContain('list_projects');
    expect(names).not.toContain('set_secret');
    expect(names).not.toContain('undo');
    env.close();
  });

  it('runs tool calls of one turn in one undo batch', async () => {
    const env = createTestEnv({ extraCommands: [rename] });
    const [a, b] = env.db.select().from(projects).all();
    const exec = createToolExecutor({
      commands: aiCommandsFromBus(env.bus),
      runCommand: aiRunCommandViaBus(env.bus),
      batchId: 'turn-1',
    });
    await exec.handle({ id: 'c1', name: 'test_rename_project', input: { id: a!.id, name: 'A2' } });
    await exec.handle({ id: 'c2', name: 'test_rename_project', input: { id: b!.id, name: 'B2' } });
    const undone = expectOk(await env.bus.run('undo', {}));
    expect(undone.undoneBatchId).toBe('turn-1');
    expect(undone.restored).toBe(2);
    expect(
      env.db
        .select()
        .from(projects)
        .all()
        .map((p) => p.name),
    ).toContain(a!.name);
    env.close();
  });

  it('logs usage and counts distinct auto requests for the local day', () => {
    const env = createTestEnv();
    const log = aiUsageLogger(env.db);
    const base = {
      purpose: 'inbox_extraction' as const,
      provider: 'openai' as const,
      model: 'gpt-6.2-sol',
      input_tokens: 10,
      output_tokens: 5,
      cached_input_tokens: 0,
      est_cost_usd: 0.001,
    };
    // 2026-12-15 local day in Asia/Kolkata starts at 2026-12-14T18:30Z
    void log({ ...base, at: '2026-12-14T18:00:00.000Z', mode: 'auto', request_id: 'yesterday' });
    void log({ ...base, at: '2026-12-15T04:00:00.000Z', mode: 'auto', request_id: 'r1' });
    void log({ ...base, at: '2026-12-15T04:00:01.000Z', mode: 'auto', request_id: 'r1' });
    void log({ ...base, at: '2026-12-15T05:00:00.000Z', mode: 'auto', request_id: 'r2' });
    void log({ ...base, at: '2026-12-15T05:00:00.000Z', mode: 'manual', request_id: 'm1' });
    expect(countAutoRequestsToday(env.db, new Date('2026-12-15T06:00:00Z'))).toBe(2);
    env.close();
  });
});
