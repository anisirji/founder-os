/**
 * Test helpers for the inbox / AI domain. Other domains' commands (create_task, create_goal, create_block,
 * log_goal_progress, complete_task, set_goal_status, record_checkin, propose_schedule) are stubbed here with
 * their expected camelCase inputs — only when the real command is not registered on this branch, so the
 * tests keep working after the integrator merges the real ones.
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { discoverCommands } from '@core/bus/registry';
import { defineCommand, type AnyCommand } from '@core/bus/types';
import { activityIntervals, checkins, goalProgress, goals, planBlocks, tasks } from '@core/db/schema';
import type { AiService } from '@core/ai/service';
import { initAi, resetAi, type AppAi } from '@core/ai/runtime';
import type { AiDeps } from '@core/ai/factory';
import { createTestEnv, type TestEnv } from '../../helpers/db';

export const calls: { name: string; input: unknown; actor: string }[] = [];

const stubs: AnyCommand[] = [
  defineCommand({
    name: 'create_task',
    description: 'stub',
    input: z.object({
      title: z.string().min(1),
      projectId: z.string().optional(),
      goalId: z.string().optional(),
      estimateMin: z.number().int().optional(),
      priority: z.number().int().optional(),
      dueAt: z.string().optional(),
      nextAction: z.string().optional(),
      doneWhen: z.string().optional(),
      sourceInboxId: z.string().optional(),
    }),
    output: z.object({ id: z.string() }),
    mutates: true,
    run(ctx, input) {
      calls.push({ name: 'create_task', input, actor: ctx.actor });
      return { id: ctx.insert(tasks, { ...input }).id };
    },
  }),
  defineCommand({
    name: 'create_goal',
    description: 'stub',
    input: z.object({
      title: z.string().min(1),
      projectId: z.string().optional(),
      kind: z.enum(['binary', 'numeric']).default('binary'),
      targetValue: z.number().optional(),
      unit: z.string().optional(),
      deadline: z.string().optional(),
      weeklyCommitMinutes: z.number().int().optional(),
    }),
    output: z.object({ id: z.string() }),
    mutates: true,
    run(ctx, input) {
      calls.push({ name: 'create_goal', input, actor: ctx.actor });
      return { id: ctx.insert(goals, { ...input }).id };
    },
  }),
  defineCommand({
    name: 'create_block',
    description: 'stub',
    input: z.object({
      title: z.string().min(1),
      projectId: z.string().optional(),
      startAt: z.string(),
      endAt: z.string(),
      kind: z.enum(['fixed', 'flexible', 'break', 'meeting']).default('flexible'),
      protected: z.boolean().default(false),
    }),
    output: z.object({ id: z.string() }),
    mutates: true,
    run(ctx, input) {
      calls.push({ name: 'create_block', input, actor: ctx.actor });
      return { id: ctx.insert(planBlocks, { ...input }).id };
    },
  }),
  defineCommand({
    name: 'log_goal_progress',
    description: 'stub',
    input: z.object({
      goalId: z.string(),
      date: z.string(),
      valueDelta: z.number(),
      note: z.string().optional(),
      evidenceRef: z.string().optional(),
    }),
    output: z.object({ id: z.string() }),
    mutates: true,
    run(ctx, input) {
      calls.push({ name: 'log_goal_progress', input, actor: ctx.actor });
      return { id: ctx.insert(goalProgress, { ...input }).id };
    },
  }),
  defineCommand({
    name: 'complete_task',
    description: 'stub',
    input: z.object({ id: z.string() }),
    output: z.object({ id: z.string() }),
    mutates: true,
    run(ctx, input) {
      calls.push({ name: 'complete_task', input, actor: ctx.actor });
      ctx.update(tasks, input.id, { status: 'done', completedAt: ctx.nowIso });
      return { id: input.id };
    },
  }),
  defineCommand({
    name: 'set_goal_status',
    description: 'stub',
    input: z.object({ id: z.string(), status: z.enum(['active', 'done', 'paused', 'dropped']) }),
    output: z.object({ id: z.string() }),
    mutates: true,
    run(ctx, input) {
      calls.push({ name: 'set_goal_status', input, actor: ctx.actor });
      ctx.update(goals, input.id, { status: input.status });
      return { id: input.id };
    },
  }),
  // record_checkin / set_checkin_feedback as the tracking domain (B) defines them
  defineCommand({
    name: 'record_checkin',
    description: 'stub',
    input: z.object({
      checkinId: z.string().optional(),
      periodStart: z.string().optional(),
      periodEnd: z.string().optional(),
      kind: z.string(),
      rawText: z.string().optional(),
      intervals: z.array(
        z.object({
          startAt: z.string(),
          endAt: z.string(),
          projectId: z.string().optional(),
          taskId: z.string().optional(),
          label: z.string().optional(),
        }),
      ),
    }),
    output: z.object({ intervalIds: z.array(z.string()) }),
    mutates: true,
    confirm: 'ai_only',
    run(ctx, input) {
      calls.push({ name: 'record_checkin', input, actor: ctx.actor });
      return {
        intervalIds: input.intervals.map(
          (iv) =>
            ctx.insert(activityIntervals, {
              startAt: iv.startAt,
              endAt: iv.endAt,
              projectId: iv.projectId ?? null,
              taskId: iv.taskId ?? null,
              label: iv.label ?? null,
              source: 'confirmed',
            }).id,
        ),
      };
    },
  }),
  defineCommand({
    name: 'set_checkin_feedback',
    description: 'stub',
    input: z.object({ checkinId: z.string(), text: z.string() }),
    output: z.object({ checkinId: z.string() }),
    mutates: true,
    exposeToAi: false,
    run(ctx, input) {
      calls.push({ name: 'set_checkin_feedback', input, actor: ctx.actor });
      ctx.update(checkins, input.checkinId, { aiFeedback: input.text });
      return { checkinId: input.checkinId };
    },
  }),
  defineCommand({
    name: 'list_tasks',
    description: 'List open tasks.',
    input: z.object({}),
    output: z.array(z.object({ id: z.string(), title: z.string() })),
    mutates: false,
    run(ctx) {
      return ctx.db.select({ id: tasks.id, title: tasks.title }).from(tasks).all();
    },
  }),
  // propose_schedule as the plan domain (A2) defines it: read-only, returns the diff and an `apply` input.
  defineCommand({
    name: 'propose_schedule',
    description: 'Propose schedule changes for a day (read-only diff).',
    input: z.object({
      date: z.string().optional(),
      scope: z.enum(['day', 'week']).default('day'),
      upserts: z
        .array(
          z.object({
            id: z.string().optional(),
            title: z.string(),
            taskId: z.string().optional(),
            projectId: z.string().optional(),
            startAt: z.string(),
            endAt: z.string(),
            kind: z.enum(['fixed', 'flexible', 'break', 'meeting']).optional(),
          }),
        )
        .optional(),
      deletes: z.array(z.string()).optional(),
      reason: z.string().optional(),
    }),
    output: z.object({
      proposalId: z.string(),
      ok: z.boolean(),
      changeCount: z.number(),
      created: z.array(z.object({ title: z.string() })),
      moved: z.array(z.unknown()),
      deleted: z.array(z.string()),
      apply: z.unknown(),
    }),
    mutates: false,
    run(ctx, input) {
      calls.push({ name: 'propose_schedule', input, actor: ctx.actor });
      const created = (input.upserts ?? []).map((b) => ({ title: b.title }));
      return {
        proposalId: 'prop1',
        ok: true,
        changeCount: created.length + (input.deletes?.length ?? 0),
        created,
        moved: [],
        deleted: input.deletes ?? [],
        apply: { proposalId: 'prop1' },
      };
    },
  }),
  // test-only bulk command gated by `confirm: 'always'` (stands in for apply_schedule in gating tests)
  defineCommand({
    name: 'test_apply_bulk',
    description: 'Apply several blocks at once (bulk, needs approval).',
    input: z.object({
      blocks: z.array(z.object({ title: z.string(), startAt: z.string(), endAt: z.string() })),
    }),
    output: z.object({ created: z.number() }),
    mutates: true,
    confirm: 'always',
    run(ctx, input) {
      calls.push({ name: 'test_apply_bulk', input, actor: ctx.actor });
      for (const b of input.blocks) ctx.insert(planBlocks, { ...b });
      return { created: input.blocks.length };
    },
  }),
];

const tmpRoot = resolve(__dirname, '../../../.tmp');

export interface InboxEnv extends TestEnv {
  attachmentsDir: string;
  cleanup(): void;
}

export function inboxEnv(opts: { now?: Date } = {}): InboxEnv {
  calls.length = 0;
  const known = new Set(discoverCommands().map((c) => c.name));
  const env = createTestEnv({
    extraCommands: stubs.filter((s) => !known.has(s.name)),
    ...(opts.now ? { now: opts.now } : {}),
  });
  mkdirSync(tmpRoot, { recursive: true });
  const userData = mkdtempSync(join(tmpRoot, 'inbox-'));
  env.platform.paths.userData = userData;
  env.platform.paths.attachments = join(userData, 'attachments');
  env.platform.paths.backups = join(userData, 'backups');
  return {
    ...env,
    attachmentsDir: env.platform.paths.attachments,
    cleanup() {
      resetAi();
      env.close();
      rmSync(userData, { recursive: true, force: true });
    },
  };
}

/** AI singleton backed by a fake high-level service (no HTTP, no keys). */
export function fakeAi(env: TestEnv, service: Partial<AiService>, oneLine?: AppAi['oneLine']): AppAi {
  const gate = { canAuto: async () => true, assertAllowed: async () => {}, remainingAuto: async () => 50 };
  return initAi({
    db: env.db,
    bus: env.bus,
    now: () => env.clock.now,
    overrides: {
      service: { gate, ...service } as AiService,
      ...(oneLine ? { oneLine } : {}),
    },
  });
}

/** AI singleton with the real service and a mocked fetch (keys are fake test strings). */
export function realAi(env: TestEnv, fetch: typeof globalThis.fetch, deps: AiDeps = {}): AppAi {
  return initAi({
    db: env.db,
    bus: env.bus,
    now: () => env.clock.now,
    deps: { fetch, maxRetries: 0, ...deps },
  });
}

export const emptyExtraction = { tasks: [], goals: [], events: [], updates: [] };
