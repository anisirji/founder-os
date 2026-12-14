/* eslint-disable @typescript-eslint/no-explicit-any */
import { z } from 'zod';
import type { CommandDef, CommandResult, RunCommand } from '@core/ai/index.js';

const block = z.object({
  title: z.string(),
  start_at: z.string(),
  end_at: z.string(),
  kind: z.enum(['fixed', 'flexible', 'break', 'meeting']).optional(),
  task_id: z.string().optional(),
});

export const COMMANDS: CommandDef[] = [
  {
    name: 'create_task',
    description: 'Create a task.',
    input: z.object({
      title: z.string().min(1),
      project: z.string().optional(),
      estimate_min: z.number().int().positive().optional(),
    }),
    mutates: true,
    confirm: 'never',
    exposeToMcp: true,
  },
  {
    name: 'list_tasks',
    description: 'List open tasks.',
    input: z.object({ project: z.string().optional() }),
    mutates: false,
    exposeToMcp: false,
  },
  {
    name: 'get_day_plan',
    description: 'Get the plan for a date.',
    input: z.object({ date: z.string() }),
    mutates: false,
    exposeToMcp: true,
  },
  {
    name: 'propose_schedule',
    description: 'Propose a schedule (read-only).',
    input: z.object({ date: z.string(), blocks: z.array(block) }),
    mutates: false,
    exposeToMcp: true,
  },
  {
    name: 'apply_schedule',
    description: 'Apply a schedule.',
    input: z.object({ date: z.string(), blocks: z.array(block) }),
    mutates: true,
    confirm: 'ai_only',
    exposeToMcp: true,
  },
  {
    name: 'move_block',
    description: 'Move one block.',
    input: z.object({ id: z.string(), start_at: z.string(), end_at: z.string() }),
    mutates: true,
    exposeToMcp: false,
  },
  {
    name: 'drop_tasks',
    description: 'Drop several tasks.',
    input: z.object({ ids: z.array(z.string()) }),
    mutates: true,
  },
  {
    name: 'restore_backup',
    description: 'Restore a backup.',
    input: z.object({ path: z.string() }),
    mutates: true,
  },
];

export function fakeRunCommand(): {
  run: RunCommand;
  calls: Array<{ name: string; input: unknown; ctx: unknown }>;
} {
  const calls: Array<{ name: string; input: unknown; ctx: unknown }> = [];
  const run: RunCommand = async (name, input, ctx) => {
    calls.push({ name, input, ctx });
    if (name === 'create_task')
      return { ok: true, data: { id: 'tsk_1', ...(input as object) } } satisfies CommandResult;
    if (name === 'propose_schedule')
      return { ok: true, data: { diff: { added: 2, moved: 1 }, blocks: (input as any).blocks } };
    if (name === 'move_block' && (input as any).id === 'blk_fixed') {
      return { ok: false, error: { code: 'locked', message: 'Fixed blocks cannot be moved.' } };
    }
    return { ok: true, data: { name } };
  };
  return { run, calls };
}
