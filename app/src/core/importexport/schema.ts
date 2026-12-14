/**
 * `.anios.json` v1.0 — the file format shared by imports, exports and ZIP bundles (SPEC §8).
 *
 * `op` names equal command names. Each op's `data` is the *file* shape: it may use project names,
 * in-file refs (`task_ref`, `goal_ref`, `attachment_ref`) and wall-clock times without an offset.
 * The importer resolves those into the *command* input shapes in `commandInputs.ts`.
 */
import { z } from 'zod';
import { DATETIME_RE, isValidDateString, isValidDateTimeString, isValidTimeZone } from './time';

export const SCHEMA_VERSION = '1.0' as const;
export const SCHEMA_ID = 'https://ani-os.local/schema/anios-1.0.schema.json';

// ── Primitives ──────────────────────────────────────────────────────────────────────────────────

export const DateTimeString = z
  .string()
  .regex(
    DATETIME_RE,
    'Expected a date-time like "2026-12-15T14:00" (file timezone) or "2026-12-15T08:30:00Z"',
  )
  .refine(isValidDateTimeString, 'Not a real date-time')
  .describe(
    'ISO 8601 date-time. Without an offset (e.g. "2026-12-15T14:00") it is read in the file `timezone`; with "Z" or "+05:30" it is used as-is.',
  );

export const DateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected a date like "2026-12-15"')
  .refine(isValidDateString, 'Not a real calendar date')
  .describe('Calendar date YYYY-MM-DD.');

/** A due date may be a date-time or a bare date (read as 23:59 local on that day). */
export const DueString = z
  .string()
  .refine(
    (s) => isValidDateTimeString(s) || isValidDateString(s),
    'Expected a date-time like "2026-12-15T18:00" or a date like "2026-12-15"',
  )
  .describe('Due date-time, or a bare date YYYY-MM-DD meaning 23:59 that day in the file timezone.');

export const Ref = z
  .string()
  .regex(
    /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/,
    'A ref starts with a letter and uses letters, digits, "_", "." or "-" (max 64)',
  )
  .describe('In-file reference id, unique within the file. Later operations point to it with *_ref fields.');

const EntityId = z
  .string()
  .min(1)
  .max(64)
  .describe('Id of an entity that already exists in Founder OS (ULID).');
const ProjectName = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .describe(
    'Project name, matched case-insensitively. Unknown names are created (area "business" unless a create_project op says otherwise).',
  );
const Text = (max: number) => z.string().trim().min(1).max(max);

export const PROJECT_AREAS = ['career', 'business'] as const;
export const GOAL_KINDS = ['binary', 'numeric'] as const;
export const GOAL_STATUSES = ['active', 'done', 'paused', 'dropped'] as const;
export const TASK_STATUSES = ['inbox', 'todo', 'doing', 'done', 'dropped'] as const;
export const BLOCK_KINDS = ['fixed', 'flexible', 'break', 'meeting'] as const;
export const CHECKIN_RESPONSE_KINDS = ['confirm', 'correct', 'break', 'voice'] as const;
export const SOURCE_KINDS = ['chatgpt', 'claude', 'manual', 'script', 'export'] as const;

// ── Per-op data schemas ─────────────────────────────────────────────────────────────────────────

export const CreateProjectData = z
  .strictObject({
    name: ProjectName,
    area: z.enum(PROJECT_AREAS).describe('career or business — drives the 60/40 career share metric.'),
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/, 'Expected a hex colour like "#E07A3F"')
      .optional(),
    archived: z.boolean().optional(),
  })
  .describe('Create a project. If a project with this name already exists it is reused (no duplicate).');

export const CreateGoalData = z
  .strictObject({
    title: Text(200),
    project: ProjectName.optional(),
    outcome_definition: Text(1000).optional().describe('What "done" means for this goal.'),
    kind: z.enum(GOAL_KINDS).default('binary'),
    target_value: z.number().positive().optional().describe('Required when kind is "numeric".'),
    current_value: z.number().min(0).optional(),
    unit: Text(40).optional(),
    deadline: DateString.optional(),
    weekly_commit_minutes: z.number().int().min(0).max(10080).optional(),
    status: z.enum(GOAL_STATUSES).default('active'),
    indicators: z
      .array(z.strictObject({ name: Text(80), weekly_target: z.number().min(0) }))
      .max(20)
      .optional()
      .describe('Leading indicators, e.g. { "name": "Applications", "weekly_target": 10 }.'),
  })
  .superRefine((g, ctx) => {
    if (g.kind === 'numeric' && g.target_value === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['target_value'],
        message: 'target_value is required for a numeric goal',
      });
    }
  });

export const CreateTaskData = z
  .strictObject({
    title: Text(300),
    next_action: Text(300).optional(),
    done_when: Text(300).optional(),
    project: ProjectName.optional(),
    goal_ref: Ref.optional().describe('ref of an earlier create_goal op in this file.'),
    goal_id: EntityId.optional(),
    estimate_min: z.number().int().min(1).max(1440).optional(),
    priority: z.number().int().min(1).max(4).optional().describe('1 = highest, 4 = lowest.'),
    due_at: DueString.optional(),
    status: z.enum(TASK_STATUSES).default('todo'),
    completed_at: DateTimeString.optional(),
  })
  .superRefine((t, ctx) => {
    if (t.goal_ref && t.goal_id) {
      ctx.addIssue({ code: 'custom', path: ['goal_id'], message: 'Use goal_ref or goal_id, not both' });
    }
  });

export const CreateBlockData = z
  .strictObject({
    title: Text(200).optional().describe('Defaults to the linked task title.'),
    task_ref: Ref.optional().describe('ref of an earlier create_task op in this file.'),
    task_id: EntityId.optional(),
    project: ProjectName.optional().describe('Defaults to the linked task project.'),
    start_at: DateTimeString,
    end_at: DateTimeString,
    kind: z.enum(BLOCK_KINDS).default('flexible'),
    protected: z.boolean().default(false),
  })
  .superRefine((b, ctx) => {
    if (b.task_ref && b.task_id) {
      ctx.addIssue({ code: 'custom', path: ['task_id'], message: 'Use task_ref or task_id, not both' });
    }
    if (!b.title && !b.task_ref && !b.task_id) {
      ctx.addIssue({
        code: 'custom',
        path: ['title'],
        message: 'A block needs a title, task_ref or task_id',
      });
    }
  });

export const RecordCheckinData = z
  .strictObject({
    period_start: DateTimeString,
    period_end: DateTimeString,
    label: Text(200).describe('What was actually done in the period.'),
    project: ProjectName.optional(),
    task_ref: Ref.optional(),
    task_id: EntityId.optional(),
    response_kind: z.enum(CHECKIN_RESPONSE_KINDS).default('confirm'),
    is_work: z.boolean().optional().describe('Defaults to false for response_kind "break", true otherwise.'),
    raw_text: Text(5000).optional(),
    next_intent: Text(300).optional(),
  })
  .superRefine((c, ctx) => {
    if (c.task_ref && c.task_id) {
      ctx.addIssue({ code: 'custom', path: ['task_id'], message: 'Use task_ref or task_id, not both' });
    }
  })
  .describe('Record an answered check-in for a past period. It writes a confirmed activity interval.');

export const LogGoalProgressData = z
  .strictObject({
    goal_ref: Ref.optional(),
    goal_id: EntityId.optional(),
    goal: Text(200)
      .optional()
      .describe('Title of an existing goal (case-insensitive) when no ref/id is known.'),
    date: DateString,
    value_delta: z
      .number()
      .describe('Change to current_value (e.g. 3 = three more students). Use 1 for a binary goal done.'),
    note: Text(1000).optional(),
    evidence_task_ref: Ref.optional(),
    evidence_id: EntityId.optional().describe('Id of an existing task, inbox item or activity interval.'),
  })
  .superRefine((p, ctx) => {
    const n = [p.goal_ref, p.goal_id, p.goal].filter((v) => v !== undefined).length;
    if (n !== 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['goal_ref'],
        message: 'Give exactly one of goal_ref, goal_id or goal',
      });
    }
    if (p.evidence_task_ref && p.evidence_id) {
      ctx.addIssue({
        code: 'custom',
        path: ['evidence_id'],
        message: 'Use evidence_task_ref or evidence_id, not both',
      });
    }
  });

export const CaptureTextData = z
  .strictObject({
    text: Text(20000),
    attachment_ref: Ref.optional().describe('ref of an entry in the top-level attachments list.'),
    captured_at: DateTimeString.optional().describe(
      'When it was originally captured (defaults to import time).',
    ),
  })
  .describe('Add an item to the Inbox (status new). AI processing happens later as usual.');

// ── Operations ──────────────────────────────────────────────────────────────────────────────────

const op = <N extends string, D extends z.ZodType>(name: N, data: D, description: string) =>
  z
    .strictObject({
      op: z.literal(name),
      ref: Ref.optional(),
      data,
    })
    .describe(description);

export const CreateProjectOp = op('create_project', CreateProjectData, 'Create (or reuse) a project.');
export const CreateGoalOp = op('create_goal', CreateGoalData, 'Create a goal.');
export const CreateTaskOp = op('create_task', CreateTaskData, 'Create a task.');
export const CreateBlockOp = op('create_block', CreateBlockData, 'Create a planned time block.');
export const RecordCheckinOp = op(
  'record_checkin',
  RecordCheckinData,
  'Record what was done in a past period.',
);
export const LogGoalProgressOp = op('log_goal_progress', LogGoalProgressData, 'Log progress towards a goal.');
export const CaptureTextOp = op('capture_text', CaptureTextData, 'Capture text into the Inbox.');

export const OPERATION_NAMES = [
  'create_project',
  'create_goal',
  'create_task',
  'create_block',
  'record_checkin',
  'log_goal_progress',
  'capture_text',
] as const;
export type OpName = (typeof OPERATION_NAMES)[number];

export const Operation = z.discriminatedUnion('op', [
  CreateProjectOp,
  CreateGoalOp,
  CreateTaskOp,
  CreateBlockOp,
  RecordCheckinOp,
  LogGoalProgressOp,
  CaptureTextOp,
]);

export const Attachment = z.strictObject({
  ref: Ref,
  path: z
    .string()
    .min(1)
    .max(300)
    .describe(
      'Path inside the ZIP bundle (or relative to the .anios.json file), e.g. "attachments/dump.m4a".',
    ),
  sha256: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'Expected 64 hex characters')
    .describe('SHA-256 of the file bytes; verified on import.'),
  size: z.number().int().min(0).optional(),
  media_type: z.string().max(100).optional(),
});

export const AniosFile = z
  .strictObject({
    $schema: z.string().optional(),
    schema_version: z.literal(SCHEMA_VERSION),
    import_id: z
      .string()
      .regex(
        /^[A-Za-z0-9][A-Za-z0-9._:-]{5,127}$/,
        'import_id: 6–128 chars of letters, digits, ".", "_", ":" or "-" (a ULID is ideal)',
      )
      .describe('Unique id of this file. Importing the same import_id twice is a no-op.'),
    timezone: z
      .string()
      .refine(isValidTimeZone, 'Unknown IANA timezone (e.g. "Asia/Kolkata")')
      .describe('IANA timezone used for every date-time without an offset.'),
    source: z
      .strictObject({ kind: z.enum(SOURCE_KINDS), note: z.string().max(500).optional() })
      .default({ kind: 'manual' }),
    exported_at: z.string().optional(),
    operations: z.array(Operation).max(10000),
    attachments: z.array(Attachment).max(1000).optional(),
  })
  .describe('Founder OS export (.anios.json, Founder OS import/export format), schema_version 1.0.');

export type AniosFileInput = z.input<typeof AniosFile>;
export type AniosFileParsed = z.output<typeof AniosFile>;
export type OperationParsed = z.output<typeof Operation>;
export type AttachmentEntry = z.output<typeof Attachment>;
export type CreateProjectDataT = z.output<typeof CreateProjectData>;
export type CreateGoalDataT = z.output<typeof CreateGoalData>;
export type CreateTaskDataT = z.output<typeof CreateTaskData>;
export type CreateBlockDataT = z.output<typeof CreateBlockData>;
export type RecordCheckinDataT = z.output<typeof RecordCheckinData>;
export type LogGoalProgressDataT = z.output<typeof LogGoalProgressData>;
export type CaptureTextDataT = z.output<typeof CaptureTextData>;

/** Per-op data schemas, keyed by op/command name. */
export const OP_DATA_SCHEMAS = {
  create_project: CreateProjectData,
  create_goal: CreateGoalData,
  create_task: CreateTaskData,
  create_block: CreateBlockData,
  record_checkin: RecordCheckinData,
  log_goal_progress: LogGoalProgressData,
  capture_text: CaptureTextData,
} as const satisfies Record<OpName, z.ZodType>;

/** JSON Schema (draft 2020-12) for Settings → Import/Export → Copy schema. */
export function buildJsonSchema(): Record<string, unknown> {
  const schema = z.toJSONSchema(AniosFile, {
    target: 'draft-2020-12',
    io: 'input',
    unrepresentable: 'any',
  }) as Record<string, unknown>;
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: SCHEMA_ID,
    title: 'Founder OS export (.anios.json) v1.0',
    ...schema,
  };
}

/** Pretty JSON text of the schema (what "Copy schema" puts on the clipboard). */
export function jsonSchemaText(): string {
  return JSON.stringify(buildJsonSchema(), null, 2) + '\n';
}
