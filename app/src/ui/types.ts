/**
 * View-model types for the presentational kit. They mirror the SPEC §3 tables but only carry what the UI shows.
 * Times are ISO 8601 strings (UTC `...Z` from the DB, or local without offset); components never fetch or mutate.
 */

export type Area = 'career' | 'business';

export interface ProjectRef {
  id: string;
  name: string;
  area: Area;
  /** Key into the project palette: career | side | client | learning | personal | unknown */
  colorKey: string;
}

/* ------------------------------------------------------------------ Today */

export interface NowTaskVM {
  taskId: string;
  title: string;
  projectId: string;
  goalTitle?: string;
  doneWhen?: string;
  estimateMin?: number;
  /** Total elapsed seconds of the running/paused session (parent ticks it). */
  elapsedSec: number;
  state: 'running' | 'paused';
}

export interface NextItemVM {
  id: string;
  /** Display label for the start, e.g. "11:00" */
  startLabel: string;
  title: string;
  projectId: string;
  durationMin: number;
  kind?: PlanBlockKind;
  /** One-line reason from the next-action suggestion (AI-written, optional). */
  reason?: string;
}

export interface CheckInVM {
  id: string;
  /** e.g. "11:00" */
  dueLabel: string;
  periodStart: string;
  periodEnd: string;
  planned: { title: string; projectId: string } | null;
  recordedMin: number;
  untrackedMin: number;
  /** True when this is a catch-up after sleep (SPEC §5.3). */
  catchUp?: boolean;
}

export interface OutcomeVM {
  id: string;
  title: string;
  projectId?: string;
  done: boolean;
}

export interface DayStatsVM {
  /** 0..1, null when not computable yet */
  planMatch: number | null;
  coverage: number | null;
  careerShare: number | null;
  untrackedMin?: number;
}

/* ------------------------------------------------------------------ Tasks */

export interface TaskOption {
  id: string;
  title: string;
  projectId: string;
}

/* ------------------------------------------------------------------ Timeline */

export type PlanBlockKind = 'fixed' | 'flexible' | 'break' | 'meeting';
export type ActivitySource = 'timer' | 'confirmed' | 'suggested' | 'unknown';

export interface PlanBlockVM {
  id: string;
  title: string;
  projectId: string | null;
  start: string;
  end: string;
  kind: PlanBlockKind;
  protected?: boolean;
  calendarSource?: 'local' | 'google';
  taskId?: string;
}

export interface RecordedSegmentVM {
  id: string;
  label: string;
  projectId: string | null;
  start: string;
  end: string;
  source: ActivitySource;
  isWork?: boolean;
}

export interface GhostBlockVM extends Omit<PlanBlockVM, 'id'> {
  id: string;
  change: 'add' | 'move' | 'remove';
  /** For move/remove: the current block this ghost replaces (it is dimmed while previewing). */
  replacesId?: string;
}

export interface ScheduleProposalVM {
  id: string;
  summary: string;
  blocks: GhostBlockVM[];
}

export type TimelineView = 'day' | 'week' | 'month';

export type SegmentRef =
  | { lane: 'plan'; id: string }
  | { lane: 'recorded'; id: string }
  | { lane: 'superseded'; id: string }
  | { lane: 'ghost'; id: string };

export interface SyncStateVM {
  status: 'synced' | 'syncing' | 'offline' | 'error';
  label: string;
}

/* ------------------------------------------------------------------ Check-in correction */

export interface CorrectionInterval {
  /** Local key only (not a DB id). */
  key: string;
  start: string;
  end: string;
  projectId: string | null;
  taskId: string | null;
  label: string;
  isWork: boolean;
}

/* ------------------------------------------------------------------ Inbox */

export type InboxStatus = 'new' | 'processing' | 'ready' | 'failed' | 'needs_key' | 'done';
export type InboxKind = 'text' | 'audio' | 'image' | 'file';

export interface InboxItemVM {
  id: string;
  kind: InboxKind;
  /** First line of text / transcript / file name */
  preview: string;
  createdLabel: string;
  status: InboxStatus;
  error?: string;
  extractionCount?: number;
  durationSec?: number;
}

export type InboxOriginal =
  | { kind: 'text'; text: string }
  | { kind: 'audio'; url: string; durationSec?: number; peaks?: number[]; transcript?: string }
  | { kind: 'image'; url: string; alt: string; ocrText?: string }
  | { kind: 'file'; name: string; sizeLabel: string };

export type ExtractionType = 'task' | 'goal' | 'event' | 'update';

export interface ExtractionVM {
  id: string;
  type: ExtractionType;
  title: string;
  projectId?: string | null;
  /** Small labelled facts, e.g. [{label:'Estimate', value:'90m'}] */
  fields: { label: string; value: string }[];
  status: 'proposed' | 'accepted' | 'rejected';
  /** Present when status = accepted */
  createdEntityLabel?: string;
  duplicateOf?: string;
}

export interface ExtractionEdit {
  title: string;
  projectId: string | null;
  estimateMin: number | null;
}

/* ------------------------------------------------------------------ Goals */

export interface GoalIndicatorVM {
  id: string;
  name: string;
  thisWeek: number;
  weeklyTarget: number;
}

export interface GoalVM {
  id: string;
  title: string;
  projectId: string;
  kind: 'binary' | 'numeric';
  status: 'active' | 'done' | 'paused' | 'dropped';
  outcomeDefinition?: string;
  currentValue?: number;
  targetValue?: number;
  unit?: string;
  done?: boolean;
  deadlineLabel?: string;
  indicators: GoalIndicatorVM[];
  effortMin: number;
  weeklyCommitMin: number;
  openTasks: { id: string; title: string; estimateMin?: number }[];
}

export interface GoalProgressEntryVM {
  id: string;
  dateLabel: string;
  delta: number;
  note?: string;
  evidenceLabel?: string;
}

export interface GoalMilestoneVM {
  id: string;
  title: string;
  done: boolean;
  dueLabel?: string;
}

export interface WeeklyEffortVM {
  weekLabel: string;
  minutes: number;
}

export interface ActivityRowVM {
  id: string;
  whenLabel: string;
  label: string;
  minutes: number;
  source: ActivitySource;
  projectId: string | null;
}

/* ------------------------------------------------------------------ Palette & AI */

export interface PaletteItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  shortcut?: string[];
  icon?: 'task' | 'start' | 'plan' | 'inbox' | 'goal' | 'timeline' | 'settings' | 'undo' | 'ai';
  keywords?: string[];
}

export interface PalettePreview {
  /** e.g. "Create task" */
  action: string;
  /** e.g. ["Fix login", "90m", "Learning"] */
  parts: string[];
  projectId?: string;
}

export interface ToolResultVM {
  id: string;
  label: string;
  status: 'done' | 'undone' | 'failed';
  undoable: boolean;
}

export interface DiffChangeVM {
  id: string;
  op: 'add' | 'move' | 'remove' | 'update';
  title: string;
  projectId?: string | null;
  before?: string;
  after?: string;
  locked?: boolean;
}

export interface ProposalPreviewVM {
  id: string;
  title: string;
  changes: DiffChangeVM[];
  status: 'pending' | 'applied' | 'discarded';
}

export interface ChatMessageVM {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  toolResults?: ToolResultVM[];
  proposal?: ProposalPreviewVM;
  /** Links to records the answer is based on (evidence). */
  refs?: { id: string; label: string }[];
}
