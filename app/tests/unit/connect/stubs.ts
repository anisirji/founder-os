/**
 * Test-only stand-ins for other domains' commands that the connect domain calls BY NAME (create_task, create_goal,
 * create_block, record_checkin, log_goal_progress, capture_text, set_project_status, update_project). Only the ones not yet
 * discovered on this branch are added, so after integration the tests run against the real commands.
 */
import { z } from 'zod';
import { discoverCommands } from '@core/bus/registry';
import { defineCommand, type AnyCommand } from '@core/bus/types';
import {
  activityIntervals,
  BLOCK_KINDS,
  checkins,
  goalIndicators,
  goalProgress,
  goals,
  inboxItems,
  planBlocks,
  projects,
  PROJECT_STATUSES,
  TASK_STATUSES,
  tasks,
} from '@core/db/schema';
import { createTestEnv, type TestEnv } from '../../helpers/db';
import { setConnectRuntime } from '@core/importexport/runtimePort';

const id = z.object({ id: z.string() }).passthrough();

const stubs: AnyCommand[] = [
  defineCommand({
    name: 'create_goal',
    description: 'stub',
    input: z.object({
      title: z.string().min(1),
      projectId: z.string().optional(),
      outcomeDefinition: z.string().optional(),
      kind: z.enum(['binary', 'numeric']).default('binary'),
      targetValue: z.number().optional(),
      currentValue: z.number().optional(),
      unit: z.string().optional(),
      deadline: z.string().optional(),
      weeklyCommitMinutes: z.number().optional(),
      status: z.enum(['active', 'done', 'paused', 'dropped']).default('active'),
      indicators: z.array(z.object({ name: z.string(), weeklyTarget: z.number() })).optional(),
    }),
    output: id,
    mutates: true,
    exposeToMcp: true,
    run(ctx, i) {
      const { indicators, ...g } = i;
      const row = ctx.insert(goals, { ...g, currentValue: g.currentValue ?? 0 });
      for (const x of indicators ?? [])
        ctx.insert(goalIndicators, { goalId: row.id, name: x.name, weeklyTarget: x.weeklyTarget });
      return row;
    },
  }),
  defineCommand({
    name: 'create_task',
    description: 'stub',
    input: z.object({
      title: z.string().min(1),
      nextAction: z.string().optional(),
      doneWhen: z.string().optional(),
      projectId: z.string().optional(),
      goalId: z.string().optional(),
      estimateMin: z.number().int().positive().optional(),
      priority: z.number().int().min(1).max(4).optional(),
      dueAt: z.string().optional(),
      status: z.enum(TASK_STATUSES).default('todo'),
      completedAt: z.string().optional(),
      sourceImportId: z.string().optional(),
    }),
    output: id,
    mutates: true,
    exposeToMcp: true,
    run: (ctx, i) => ctx.insert(tasks, i),
  }),
  defineCommand({
    name: 'create_block',
    description: 'stub',
    input: z.object({
      title: z.string().optional(),
      taskId: z.string().optional(),
      projectId: z.string().optional(),
      startAt: z.string(),
      endAt: z.string(),
      kind: z.enum(BLOCK_KINDS).default('flexible'),
      protected: z.boolean().default(false),
    }),
    output: id,
    mutates: true,
    exposeToMcp: true,
    run(ctx, i) {
      const task = i.taskId ? ctx.getOrThrow(tasks, i.taskId) : null;
      return ctx.insert(planBlocks, {
        ...i,
        title: i.title ?? task?.title ?? 'Block',
        projectId: i.projectId ?? task?.projectId,
      });
    },
  }),
  defineCommand({
    name: 'record_checkin',
    description: 'stub',
    input: z.object({
      periodStart: z.string(),
      periodEnd: z.string(),
      label: z.string(),
      projectId: z.string().optional(),
      taskId: z.string().optional(),
      responseKind: z.string().default('confirm'),
      isWork: z.boolean().default(true),
      rawText: z.string().optional(),
      nextIntent: z.string().optional(),
    }),
    output: id,
    mutates: true,
    exposeToMcp: true,
    run(ctx, i) {
      const c = ctx.insert(checkins, {
        dueAt: i.periodEnd,
        periodStart: i.periodStart,
        periodEnd: i.periodEnd,
        status: 'answered',
        responseKind: i.responseKind as 'confirm',
        rawText: i.rawText,
        nextIntent: i.nextIntent,
        answeredAt: ctx.nowIso,
      });
      ctx.insert(activityIntervals, {
        startAt: i.periodStart,
        endAt: i.periodEnd,
        projectId: i.projectId,
        taskId: i.taskId,
        label: i.label,
        source: 'confirmed',
        isWork: i.isWork,
        checkinId: c.id,
      });
      return c;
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
    output: id,
    mutates: true,
    run(ctx, i) {
      const g = ctx.getOrThrow(goals, i.goalId);
      ctx.update(goals, g.id, { currentValue: g.currentValue + i.valueDelta });
      return ctx.insert(goalProgress, i);
    },
  }),
  defineCommand({
    name: 'capture_text',
    description: 'stub',
    input: z.object({
      text: z.string().min(1),
      capturedAt: z.string().optional(),
      attachment: z.unknown().optional(),
    }),
    output: id,
    mutates: true,
    exposeToMcp: true,
    run: (ctx, i) => ctx.insert(inboxItems, { kind: 'text', rawText: i.text, source: 'import' }),
  }),
  defineCommand({
    name: 'set_project_status',
    description: 'stub',
    input: z.object({ id: z.string(), status: z.enum(PROJECT_STATUSES) }),
    output: id,
    mutates: true,
    run: (ctx, { id: pid, status }) => ctx.update(projects, pid, { status }),
  }),
  defineCommand({
    name: 'update_project',
    description: 'stub',
    input: z.object({
      id: z.string(),
      status: z.enum(PROJECT_STATUSES).optional(),
      area: z.enum(['career', 'business']).optional(),
    }),
    output: id,
    mutates: true,
    run: (ctx, { id: pid, ...patch }) => ctx.update(projects, pid, patch),
  }),
];

export function missingStubs(): AnyCommand[] {
  const have = new Set(discoverCommands().map((c) => c.name));
  return stubs.filter((s) => !have.has(s.name));
}

/** Test env with the by-name stubs and the connect runtime port installed. */
export function connectEnv(opts: Parameters<typeof createTestEnv>[0] = {}): TestEnv {
  const env = createTestEnv({ ...opts, extraCommands: [...missingStubs(), ...(opts.extraCommands ?? [])] });
  setConnectRuntime({ bus: env.bus, db: env.db, sqlite: env.sqlite, events: env.events });
  return env;
}
