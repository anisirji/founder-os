/**
 * Exporter: injected data readers → `.anios.json` (or a ZIP bundle with attachments) that
 * round-trips through the importer. Exported files never contain database ids — only refs and
 * project names — so they import cleanly into any Founder OS database.
 */
import { ulid } from 'ulid';
import { sha256Hex, writeBundle } from './bundle';
import type { AniosFileInput } from './schema';
import { SCHEMA_ID, SCHEMA_VERSION } from './schema';
import { toUtcIso } from './time';
import { validateAniosFile } from './validate';

type Maybe<T> = T | null | undefined;

export interface ExportProject {
  id: string;
  name: string;
  area: 'career' | 'business';
  color?: Maybe<string>;
  archived?: Maybe<boolean>;
}
export interface ExportGoal {
  id: string;
  title: string;
  project_id?: Maybe<string>;
  outcome_definition?: Maybe<string>;
  kind: 'binary' | 'numeric';
  target_value?: Maybe<number>;
  current_value?: Maybe<number>;
  unit?: Maybe<string>;
  deadline?: Maybe<string>;
  weekly_commit_minutes?: Maybe<number>;
  status: 'active' | 'done' | 'paused' | 'dropped';
  indicators?: Maybe<{ name: string; weekly_target: number }[]>;
}
export interface ExportTask {
  id: string;
  title: string;
  next_action?: Maybe<string>;
  done_when?: Maybe<string>;
  project_id?: Maybe<string>;
  goal_id?: Maybe<string>;
  estimate_min?: Maybe<number>;
  priority?: Maybe<number>;
  due_at?: Maybe<string>;
  status: 'inbox' | 'todo' | 'doing' | 'done' | 'dropped';
  completed_at?: Maybe<string>;
}
export interface ExportBlock {
  id: string;
  title: string;
  task_id?: Maybe<string>;
  project_id?: Maybe<string>;
  start_at: string;
  end_at: string;
  kind: 'fixed' | 'flexible' | 'break' | 'meeting';
  protected: boolean;
}
export interface ExportCheckin {
  id: string;
  period_start: string;
  period_end: string;
  /** Label of the recorded activity (activity_intervals.label). */
  label: string;
  project_id?: Maybe<string>;
  task_id?: Maybe<string>;
  response_kind: 'confirm' | 'correct' | 'break' | 'voice';
  is_work: boolean;
  raw_text?: Maybe<string>;
  next_intent?: Maybe<string>;
}
export interface ExportGoalProgress {
  id: string;
  goal_id: string;
  date: string;
  value_delta: number;
  note?: Maybe<string>;
  evidence_ref?: Maybe<string>;
}
export interface ExportInboxItem {
  id: string;
  raw_text?: Maybe<string>;
  transcript?: Maybe<string>;
  attachment_path?: Maybe<string>;
  media_type?: Maybe<string>;
  created_at: string;
}

export interface ExportQuery {
  /** Undefined = full export. `start`/`end` are UTC ISO ([start, end)); `from`/`to` the inclusive local dates. */
  range?: { start: string; end: string; from: string; to: string };
}

/**
 * Data readers injected by the app. All exclude soft-deleted rows. For a range export the reader
 * decides what "in range" means; recommended: goals created in range or with progress in range,
 * tasks created/due/completed in range, blocks by start_at, check-ins (answered) by period_start,
 * goal progress by date, inbox items by created_at. Referenced tasks/goals outside the range are
 * fetched with getTasksByIds/getGoalsByIds so refs never dangle.
 */
export interface ExportReaders {
  listProjects(): ExportProject[];
  listGoals(q: ExportQuery): ExportGoal[];
  listTasks(q: ExportQuery): ExportTask[];
  listBlocks(q: ExportQuery): ExportBlock[];
  listCheckins(q: ExportQuery): ExportCheckin[];
  listGoalProgress(q: ExportQuery): ExportGoalProgress[];
  listInboxItems(q: ExportQuery): ExportInboxItem[];
  getTasksByIds(ids: string[]): ExportTask[];
  getGoalsByIds(ids: string[]): ExportGoal[];
  /** Bytes of a stored attachment (ZIP export only). */
  readAttachment?(path: string): Uint8Array | undefined;
}

export interface ExportOptions {
  timezone: string;
  /** Inclusive local dates in `timezone`. Omit for a full export. */
  range?: { from: string; to: string };
  note?: string;
  /**
   * The app's log_goal_progress adds value_delta to goals.current_value (default true). The exporter
   * then writes current_value minus the exported deltas, so replaying the file lands on the same value.
   */
  progressUpdatesCurrentValue?: boolean;
  now?: Date;
  newId?: () => string;
}

export interface ExportResult {
  file: AniosFileInput;
  /** Bundle path → bytes (empty unless includeAttachments). */
  attachments: Map<string, Uint8Array>;
  warnings: string[];
}

const opt = <T>(v: Maybe<T>): T | undefined => (v === null || v === undefined ? undefined : v);
function clean<T extends Record<string, unknown>>(o: T): T {
  for (const k of Object.keys(o)) if (o[k] === undefined || o[k] === null) delete o[k];
  return o;
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function buildExport(
  readers: ExportReaders,
  opts: ExportOptions & { includeAttachments?: boolean },
): ExportResult {
  const warnings: string[] = [];
  const tz = opts.timezone;
  const query: ExportQuery = opts.range
    ? {
        range: {
          from: opts.range.from,
          to: opts.range.to,
          start: toUtcIso(`${opts.range.from}T00:00`, tz),
          end: toUtcIso(`${addDays(opts.range.to, 1)}T00:00`, tz),
        },
      }
    : {};
  if (query.range && query.range.end <= query.range.start)
    throw new RangeError('Export range "to" is before "from"');

  const projects = new Map(readers.listProjects().map((p) => [p.id, p]));
  const goals = new Map(readers.listGoals(query).map((g) => [g.id, g]));
  const tasks = new Map(readers.listTasks(query).map((t) => [t.id, t]));
  const blocks = readers.listBlocks(query);
  const checkins = readers.listCheckins(query);
  const progress = readers.listGoalProgress(query);
  const inbox = readers.listInboxItems(query);

  // Pull in referenced tasks and goals that fell outside the range.
  const missingTasks = new Set<string>();
  for (const x of [...blocks, ...checkins])
    if (x.task_id && !tasks.has(x.task_id)) missingTasks.add(x.task_id);
  if (missingTasks.size) for (const t of readers.getTasksByIds([...missingTasks])) tasks.set(t.id, t);
  const missingGoals = new Set<string>();
  for (const t of tasks.values()) if (t.goal_id && !goals.has(t.goal_id)) missingGoals.add(t.goal_id);
  for (const p of progress) if (!goals.has(p.goal_id)) missingGoals.add(p.goal_id);
  if (missingGoals.size) for (const g of readers.getGoalsByIds([...missingGoals])) goals.set(g.id, g);

  const usedProjects = new Set<string>();
  const projectName = (id: Maybe<string>, what: string): string | undefined => {
    if (!id) return undefined;
    const p = projects.get(id);
    if (!p) {
      warnings.push(`${what}: project ${id} not found; exported without a project`);
      return undefined;
    }
    usedProjects.add(id);
    return p.name;
  };

  const operations: AniosFileInput['operations'] = [];
  const baseline = (g: ExportGoal): number | undefined => {
    const cur = opt(g.current_value);
    const delta = replayed.get(g.id) ?? 0;
    if (cur === undefined) return undefined;
    const base = Math.round((cur - delta) * 1e9) / 1e9;
    if (base < 0) {
      warnings.push(`Goal "${g.title}": current_value ${cur} is below its logged progress; exported as 0`);
      return 0;
    }
    return base;
  };
  const goalRef = new Map<string, string>();
  const taskRef = new Map<string, string>();

  const replayed = new Map<string, number>();
  if (opts.progressUpdatesCurrentValue !== false) {
    for (const p of progress)
      if (goals.has(p.goal_id)) replayed.set(p.goal_id, (replayed.get(p.goal_id) ?? 0) + p.value_delta);
  }

  const goalOps: AniosFileInput['operations'] = [];
  let n = 0;
  for (const g of goals.values()) {
    const ref = `g${++n}`;
    goalRef.set(g.id, ref);
    goalOps.push({
      op: 'create_goal',
      ref,
      data: clean({
        title: g.title,
        project: projectName(g.project_id, `Goal "${g.title}"`),
        outcome_definition: opt(g.outcome_definition),
        kind: g.kind,
        target_value: opt(g.target_value),
        current_value: baseline(g),
        unit: opt(g.unit),
        deadline: opt(g.deadline),
        weekly_commit_minutes: opt(g.weekly_commit_minutes),
        status: g.status,
        indicators: g.indicators && g.indicators.length ? g.indicators : undefined,
      }),
    });
  }
  const taskOps: AniosFileInput['operations'] = [];
  n = 0;
  for (const t of tasks.values()) {
    const ref = `t${++n}`;
    taskRef.set(t.id, ref);
    taskOps.push({
      op: 'create_task',
      ref,
      data: clean({
        title: t.title,
        next_action: opt(t.next_action),
        done_when: opt(t.done_when),
        project: projectName(t.project_id, `Task "${t.title}"`),
        goal_ref: t.goal_id ? goalRef.get(t.goal_id) : undefined,
        estimate_min: opt(t.estimate_min),
        priority: opt(t.priority),
        due_at: opt(t.due_at),
        status: t.status,
        completed_at: opt(t.completed_at),
      }),
    });
    if (t.goal_id && !goalRef.has(t.goal_id))
      warnings.push(`Task "${t.title}": goal ${t.goal_id} not found; link dropped`);
  }
  const blockOps: AniosFileInput['operations'] = blocks.map((b) => ({
    op: 'create_block' as const,
    data: clean({
      title: b.title,
      task_ref: b.task_id ? taskRef.get(b.task_id) : undefined,
      project: projectName(b.project_id, `Block "${b.title}"`),
      start_at: b.start_at,
      end_at: b.end_at,
      kind: b.kind,
      protected: b.protected,
    }),
  }));
  const checkinOps: AniosFileInput['operations'] = checkins.map((c) => ({
    op: 'record_checkin' as const,
    data: clean({
      period_start: c.period_start,
      period_end: c.period_end,
      label: c.label,
      project: projectName(c.project_id, `Check-in "${c.label}"`),
      task_ref: c.task_id ? taskRef.get(c.task_id) : undefined,
      response_kind: c.response_kind,
      is_work: c.is_work,
      raw_text: opt(c.raw_text),
      next_intent: opt(c.next_intent),
    }),
  }));
  const progressOps: AniosFileInput['operations'] = [];
  for (const p of progress) {
    const ref = goalRef.get(p.goal_id);
    if (!ref) {
      warnings.push(`Goal progress ${p.id}: goal ${p.goal_id} not found; skipped`);
      continue;
    }
    const evidence = p.evidence_ref ? taskRef.get(p.evidence_ref) : undefined;
    if (p.evidence_ref && !evidence)
      warnings.push(`Goal progress ${p.id}: evidence ${p.evidence_ref} is not an exported task; dropped`);
    progressOps.push({
      op: 'log_goal_progress',
      data: clean({
        goal_ref: ref,
        date: p.date,
        value_delta: p.value_delta,
        note: opt(p.note),
        evidence_task_ref: evidence,
      }),
    });
  }

  const attachmentsList: NonNullable<AniosFileInput['attachments']> = [];
  const attachmentBytes = new Map<string, Uint8Array>();
  const captureOps: AniosFileInput['operations'] = [];
  let a = 0;
  for (const item of inbox) {
    const fileName = item.attachment_path ? item.attachment_path.split(/[\\/]/).pop()! : undefined;
    let attachment_ref: string | undefined;
    if (item.attachment_path) {
      const bytes = opts.includeAttachments ? readers.readAttachment?.(item.attachment_path) : undefined;
      if (bytes) {
        attachment_ref = `a${++a}`;
        const path = `attachments/${attachment_ref}-${fileName}`;
        attachmentBytes.set(path, bytes);
        attachmentsList.push(
          clean({
            ref: attachment_ref,
            path,
            sha256: sha256Hex(bytes),
            size: bytes.length,
            media_type: opt(item.media_type),
          }),
        );
      } else {
        warnings.push(
          opts.includeAttachments
            ? `Inbox item ${item.id}: attachment ${item.attachment_path} could not be read; exported as text only`
            : `Inbox item ${item.id}: attachment not included (use a ZIP export to include attachments)`,
        );
      }
    }
    const text = opt(item.raw_text)?.trim() || opt(item.transcript)?.trim() || fileName || '(empty)';
    captureOps.push({
      op: 'capture_text',
      data: clean({ text, attachment_ref, captured_at: item.created_at }),
    });
  }

  const projectOps: AniosFileInput['operations'] = [...projects.values()]
    .filter((p) => !opts.range || usedProjects.has(p.id))
    .map((p) => ({
      op: 'create_project' as const,
      data: clean({
        name: p.name,
        area: p.area,
        color: opt(p.color),
        archived: p.archived ? true : undefined,
      }),
    }));

  operations.push(
    ...projectOps,
    ...goalOps,
    ...taskOps,
    ...blockOps,
    ...checkinOps,
    ...progressOps,
    ...captureOps,
  );

  const now = opts.now ?? new Date();
  const file: AniosFileInput = {
    $schema: SCHEMA_ID,
    schema_version: SCHEMA_VERSION,
    import_id: (opts.newId ?? ulid)(),
    timezone: tz,
    source: {
      kind: 'export',
      note:
        opts.note ??
        (opts.range
          ? `Founder OS export ${opts.range.from} to ${opts.range.to}`
          : `Founder OS full export ${now.toISOString().slice(0, 10)}`),
    },
    exported_at: now.toISOString(),
    operations,
    ...(attachmentsList.length ? { attachments: attachmentsList } : {}),
  };

  const check = validateAniosFile(file);
  if (!check.ok) {
    throw new Error(
      `Exporter produced an invalid file: ${check.errors.map((e) => `${e.path}: ${e.message}`).join('; ')}`,
    );
  }
  return { file, attachments: attachmentBytes, warnings };
}

/** Plain `.anios.json` text (attachments are not included). */
export function exportAniosJson(
  readers: ExportReaders,
  opts: ExportOptions,
): { text: string; warnings: string[] } {
  const r = buildExport(readers, { ...opts, includeAttachments: false });
  return { text: JSON.stringify(r.file, null, 2) + '\n', warnings: r.warnings };
}

/** ZIP bundle: manifest.anios.json + attachments/. */
export function exportAniosZip(
  readers: ExportReaders,
  opts: ExportOptions,
): { bytes: Uint8Array; warnings: string[] } {
  const r = buildExport(readers, { ...opts, includeAttachments: true });
  return { bytes: writeBundle(r.file, r.attachments), warnings: r.warnings };
}
