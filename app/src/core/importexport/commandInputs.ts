/**
 * Inputs the importer passes to the injected `runCommand(name, input, ctx)`.
 *
 * These are the *command* shapes after the importer has resolved project names → `project_id`,
 * in-file refs → ids, and every date-time → canonical UTC ISO ("2026-12-15T08:30:00.000Z").
 * The app's command Zod schemas must accept (at least) these fields.
 */
import type {
  BLOCK_KINDS,
  CHECKIN_RESPONSE_KINDS,
  GOAL_KINDS,
  GOAL_STATUSES,
  OpName,
  PROJECT_AREAS,
  TASK_STATUSES,
} from './schema';

type Of<T extends readonly string[]> = T[number];

export interface CreateProjectInput {
  name: string;
  area: Of<typeof PROJECT_AREAS>;
  color?: string;
  archived?: boolean;
}

export interface CreateGoalInput {
  title: string;
  project_id?: string;
  outcome_definition?: string;
  kind: Of<typeof GOAL_KINDS>;
  target_value?: number;
  current_value?: number;
  unit?: string;
  /** YYYY-MM-DD */
  deadline?: string;
  weekly_commit_minutes?: number;
  status: Of<typeof GOAL_STATUSES>;
  indicators?: { name: string; weekly_target: number }[];
}

export interface CreateTaskInput {
  title: string;
  next_action?: string;
  done_when?: string;
  project_id?: string;
  goal_id?: string;
  estimate_min?: number;
  priority?: number;
  /** UTC ISO */
  due_at?: string;
  status: Of<typeof TASK_STATUSES>;
  /** UTC ISO */
  completed_at?: string;
  /** The file's import_id (tasks.source_import_id). */
  source_import_id: string;
}

export interface CreateBlockInput {
  /** Omitted only when linked to an existing task (task_id) — the command then uses the task title. */
  title?: string;
  task_id?: string;
  project_id?: string;
  start_at: string;
  end_at: string;
  kind: Of<typeof BLOCK_KINDS>;
  protected: boolean;
}

export interface RecordCheckinInput {
  period_start: string;
  period_end: string;
  label: string;
  project_id?: string;
  task_id?: string;
  response_kind: Of<typeof CHECKIN_RESPONSE_KINDS>;
  is_work: boolean;
  raw_text?: string;
  next_intent?: string;
}

export interface LogGoalProgressInput {
  goal_id: string;
  /** YYYY-MM-DD */
  date: string;
  value_delta: number;
  note?: string;
  /** task / inbox item / activity interval id */
  evidence_ref?: string;
}

export interface CaptureTextInput {
  text: string;
  /** UTC ISO; original capture time when known. */
  captured_at?: string;
  attachment?: StoredAttachment;
}

/** An attachment the importer has already verified and handed to `storeAttachment`. */
export interface StoredAttachment {
  /** Path returned by the injected `storeAttachment` (normally under attachments/YYYY/MM/). */
  path: string;
  sha256: string;
  size: number;
  /** File name inside the bundle, e.g. "dump.m4a". */
  original_name: string;
  media_type?: string;
  kind: 'audio' | 'image' | 'file';
}

export interface CommandInputs {
  create_project: CreateProjectInput;
  create_goal: CreateGoalInput;
  create_task: CreateTaskInput;
  create_block: CreateBlockInput;
  record_checkin: RecordCheckinInput;
  log_goal_progress: LogGoalProgressInput;
  capture_text: CaptureTextInput;
}

export type AnyCommandInput = CommandInputs[OpName];
