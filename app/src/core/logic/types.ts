/**
 * Minimal input types mirroring the SPEC §3 tables.
 *
 * Only the columns the pure logic needs are included. Every row type keeps an optional
 * `deleted_at`: soft-deleted rows are ignored by every function in this package.
 *
 * Conventions:
 * - `IsoUtc` timestamps are UTC ISO-8601 strings, e.g. "2026-12-14T09:00:00.000Z".
 * - `LocalDate` is a calendar date "yyyy-MM-dd" in the user's timezone.
 * - `TimeZone` is an IANA name such as "Asia/Kolkata" or "Europe/London".
 */

export type Id = string;
export type IsoUtc = string;
export type LocalDate = string;
export type TimeZone = string;

export interface SoftDeletable {
  deleted_at?: IsoUtc | null;
}

/** A half-open time range [start_at, end_at). */
export interface Range {
  start_at: IsoUtc;
  end_at: IsoUtc;
}

export type Area = 'career' | 'business';

export interface Project extends SoftDeletable {
  id: Id;
  name: string;
  area: Area;
  color?: string;
  archived?: boolean;
}

export type GoalKind = 'binary' | 'numeric';
export type GoalStatus = 'active' | 'done' | 'paused' | 'dropped';

export interface Goal extends SoftDeletable {
  id: Id;
  title: string;
  project_id: Id | null;
  kind: GoalKind;
  target_value: number | null;
  current_value: number | null;
  unit?: string | null;
  deadline?: LocalDate | null;
  weekly_commit_minutes: number | null;
  status: GoalStatus;
}

export interface GoalIndicator extends SoftDeletable {
  id: Id;
  goal_id: Id;
  name: string;
  weekly_target: number;
}

export interface GoalProgress extends SoftDeletable {
  id: Id;
  goal_id: Id;
  /** Local date the progress belongs to. */
  date: LocalDate;
  value_delta: number;
  note?: string | null;
  evidence_ref?: string | null;
  /**
   * NOT in SPEC §3. Optional link to a goal_indicator so leading indicators can be counted.
   * See README "Spec ambiguities".
   */
  indicator_id?: Id | null;
}

export type TaskStatus = 'inbox' | 'todo' | 'doing' | 'done' | 'dropped';

export interface Task extends SoftDeletable {
  id: Id;
  title: string;
  project_id: Id | null;
  goal_id?: Id | null;
  estimate_min?: number | null;
  /** 1 (highest) – 4 (lowest). */
  priority?: number | null;
  due_at?: IsoUtc | null;
  status: TaskStatus;
  created_at: IsoUtc;
  completed_at?: IsoUtc | null;
  /**
   * NOT in SPEC §3. The next-action score needs a "blocked" term; the caller derives it
   * (e.g. a "waiting on" flag). Missing = not blocked.
   */
  blocked?: boolean;
}

export type BlockKind = 'fixed' | 'flexible' | 'break' | 'meeting';

export interface PlanBlock extends SoftDeletable {
  id: Id;
  task_id?: Id | null;
  title: string;
  project_id: Id | null;
  start_at: IsoUtc;
  end_at: IsoUtc;
  kind: BlockKind;
  protected: boolean;
  calendar_source?: 'local' | 'google';
  external_event_id?: string | null;
  revision_id?: Id | null;
  /** Versioned rows: a superseded block is history, not the current plan. */
  superseded_by?: Id | null;
}

export type SessionState = 'running' | 'paused' | 'stopped';

export interface Session extends SoftDeletable {
  id: Id;
  task_id?: Id | null;
  project_id: Id | null;
  started_at: IsoUtc;
  ended_at?: IsoUtc | null;
  paused_ms: number;
  state: SessionState;
}

export type IntervalSource = 'timer' | 'confirmed' | 'suggested' | 'unknown';

export interface ActivityInterval extends SoftDeletable {
  id: Id;
  start_at: IsoUtc;
  end_at: IsoUtc;
  project_id: Id | null;
  task_id?: Id | null;
  label?: string | null;
  source: IntervalSource;
  is_work: boolean;
  checkin_id?: Id | null;
  session_id?: Id | null;
}

export type CheckinStatus = 'pending' | 'answered' | 'missed' | 'skipped';
export type CheckinResponseKind = 'confirm' | 'correct' | 'break' | 'voice';

export interface Checkin extends SoftDeletable {
  id: Id;
  due_at: IsoUtc;
  period_start: IsoUtc;
  period_end: IsoUtc;
  status: CheckinStatus;
  response_kind?: CheckinResponseKind | null;
  raw_text?: string | null;
  next_intent?: string | null;
  answered_at?: IsoUtc | null;
}

/** "HH:mm" 24h wall-clock time. "24:00" is allowed as an end time. */
export type WallTime = string;

export interface DayHours {
  start: WallTime;
  end: WallTime;
}

/** 0 = Sunday … 6 = Saturday (same as Date#getDay / date-fns). */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** preferences: working hours per weekday + timezone (DECISIONS #9). */
export interface WorkingHours {
  timezone: TimeZone;
  /** null / missing = not a working day. */
  days: Partial<Record<Weekday, DayHours | null>>;
}

export interface CheckinSettings {
  workingHours: WorkingHours;
  /** Minutes between check-ins, aligned to local midnight. 60 = on the hour. */
  cadenceMinutes: number;
}
