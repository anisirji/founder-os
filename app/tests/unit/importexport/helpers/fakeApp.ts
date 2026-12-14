/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * A tiny stand-in for the Founder OS main process: a real better-sqlite3 database with the SPEC §3 columns
 * the importer/exporter need, simple commands, and the injected deps/readers wired to it.
 */
import Database from 'better-sqlite3';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { monotonicFactory } from 'ulid';

const ulid = monotonicFactory();
import type { CommandResultLike, ExportReaders, ImporterDeps, OpName } from '@core/importexport';

export const SCHEMA_SQL = `
CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, area TEXT NOT NULL, color TEXT, archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE goals (id TEXT PRIMARY KEY, title TEXT NOT NULL, project_id TEXT, outcome_definition TEXT, kind TEXT NOT NULL,
  target_value REAL, current_value REAL, unit TEXT, deadline TEXT, weekly_commit_minutes INTEGER, status TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE goal_indicators (id TEXT PRIMARY KEY, goal_id TEXT NOT NULL, name TEXT NOT NULL, weekly_target REAL NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE goal_progress (id TEXT PRIMARY KEY, goal_id TEXT NOT NULL, date TEXT NOT NULL, value_delta REAL NOT NULL, note TEXT,
  evidence_ref TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL, next_action TEXT, done_when TEXT, project_id TEXT, goal_id TEXT,
  estimate_min INTEGER, priority INTEGER, due_at TEXT, status TEXT NOT NULL, source_inbox_id TEXT, source_import_id TEXT,
  completed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE plan_blocks (id TEXT PRIMARY KEY, task_id TEXT, title TEXT NOT NULL, project_id TEXT, start_at TEXT NOT NULL,
  end_at TEXT NOT NULL, kind TEXT NOT NULL, protected INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE checkins (id TEXT PRIMARY KEY, due_at TEXT NOT NULL, period_start TEXT NOT NULL, period_end TEXT NOT NULL,
  status TEXT NOT NULL, response_kind TEXT, raw_text TEXT, next_intent TEXT, answered_at TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE activity_intervals (id TEXT PRIMARY KEY, start_at TEXT NOT NULL, end_at TEXT NOT NULL, project_id TEXT, task_id TEXT,
  label TEXT NOT NULL, source TEXT NOT NULL, is_work INTEGER NOT NULL, checkin_id TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE inbox_items (id TEXT PRIMARY KEY, kind TEXT NOT NULL, raw_text TEXT, attachment_path TEXT, transcript TEXT,
  status TEXT NOT NULL, error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE imports (id TEXT PRIMARY KEY, import_id TEXT NOT NULL UNIQUE, file_name TEXT, applied_at TEXT NOT NULL, summary TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE change_log (id TEXT PRIMARY KEY, batch_id TEXT, actor TEXT, command TEXT, entity_id TEXT, at TEXT);
`;

export const DEFAULT_PROJECTS: [string, 'career' | 'business', string][] = [
  ['Career', 'career', '#E07A3F'],
  ['Side project', 'business', '#C9A227'],
  ['Client work', 'business', '#B5543C'],
  ['Learning', 'business', '#8C6A4F'],
  ['Personal', 'business', '#D9925B'],
];

export interface FakeAppOptions {
  file?: string;
  seedProjects?: boolean;
  attachmentsDir?: string;
  /** Make a command fail (returns ok:false) when this returns a message. */
  failOn?: (name: OpName, input: Record<string, unknown>) => string | undefined;
}

export function createFakeApp(opts: FakeAppOptions = {}) {
  const db = new Database(opts.file ?? ':memory:');
  db.pragma('journal_mode = WAL');
  db.exec(SCHEMA_SQL);
  const now = () => '2026-12-14T10:00:00.000Z';
  const calls: { name: OpName; input: Record<string, unknown>; actor: string; batchId: string }[] = [];
  const storedFiles: string[] = [];
  const attachmentsDir = opts.attachmentsDir;

  const insert = (table: string, row: Record<string, unknown>) => {
    const full = { id: ulid(), created_at: now(), updated_at: now(), ...row };
    const cols = Object.keys(full);
    db.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map((c) => '@' + c).join(',')})`).run(
      full,
    );
    return full.id as string;
  };

  if (opts.seedProjects)
    for (const [name, area, color] of DEFAULT_PROJECTS) insert('projects', { name, area, color });

  const commands: Record<OpName, (i: any) => { id: string }> = {
    create_project: (i) => ({
      id: insert('projects', {
        name: i.name,
        area: i.area,
        color: i.color ?? null,
        archived: i.archived ? 1 : 0,
      }),
    }),
    create_goal: (i) => {
      const id = insert('goals', {
        title: i.title,
        project_id: i.project_id ?? null,
        outcome_definition: i.outcome_definition ?? null,
        kind: i.kind,
        target_value: i.target_value ?? null,
        current_value: i.current_value ?? null,
        unit: i.unit ?? null,
        deadline: i.deadline ?? null,
        weekly_commit_minutes: i.weekly_commit_minutes ?? null,
        status: i.status,
      });
      for (const ind of i.indicators ?? [])
        insert('goal_indicators', { goal_id: id, name: ind.name, weekly_target: ind.weekly_target });
      return { id };
    },
    create_task: (i) => ({
      id: insert('tasks', {
        title: i.title,
        next_action: i.next_action ?? null,
        done_when: i.done_when ?? null,
        project_id: i.project_id ?? null,
        goal_id: i.goal_id ?? null,
        estimate_min: i.estimate_min ?? null,
        priority: i.priority ?? null,
        due_at: i.due_at ?? null,
        status: i.status,
        source_import_id: i.source_import_id ?? null,
        completed_at: i.completed_at ?? null,
      }),
    }),
    create_block: (i) => {
      let title = i.title;
      if (!title && i.task_id)
        title = (db.prepare('SELECT title FROM tasks WHERE id = ?').get(i.task_id) as { title: string })
          .title;
      return {
        id: insert('plan_blocks', {
          task_id: i.task_id ?? null,
          title,
          project_id: i.project_id ?? null,
          start_at: i.start_at,
          end_at: i.end_at,
          kind: i.kind,
          protected: i.protected ? 1 : 0,
        }),
      };
    },
    record_checkin: (i) => {
      const id = insert('checkins', {
        due_at: i.period_end,
        period_start: i.period_start,
        period_end: i.period_end,
        status: 'answered',
        response_kind: i.response_kind,
        raw_text: i.raw_text ?? null,
        next_intent: i.next_intent ?? null,
        answered_at: i.period_end,
      });
      insert('activity_intervals', {
        start_at: i.period_start,
        end_at: i.period_end,
        project_id: i.project_id ?? null,
        task_id: i.task_id ?? null,
        label: i.label,
        source: 'confirmed',
        is_work: i.is_work ? 1 : 0,
        checkin_id: id,
      });
      return { id };
    },
    log_goal_progress: (i) => {
      const id = insert('goal_progress', {
        goal_id: i.goal_id,
        date: i.date,
        value_delta: i.value_delta,
        note: i.note ?? null,
        evidence_ref: i.evidence_ref ?? null,
      });
      db.prepare('UPDATE goals SET current_value = COALESCE(current_value, 0) + ? WHERE id = ?').run(
        i.value_delta,
        i.goal_id,
      );
      return { id };
    },
    capture_text: (i) => ({
      id: insert('inbox_items', {
        kind: i.attachment?.kind ?? 'text',
        raw_text: i.text,
        attachment_path: i.attachment?.path ?? null,
        status: 'new',
        created_at: i.captured_at ?? now(),
      }),
    }),
  };

  const deps: ImporterDeps = {
    runCommand(name, input, ctx): CommandResultLike {
      const inp = input as unknown as Record<string, unknown>;
      calls.push({ name, input: inp, actor: ctx.actor, batchId: ctx.batchId });
      const fail = opts.failOn?.(name, inp);
      if (fail) return { ok: false, error: { code: 'rule_violation', message: fail } };
      return db.transaction(() => {
        const data = commands[name](inp);
        db.prepare(
          'INSERT INTO change_log (id,batch_id,actor,command,entity_id,at) VALUES (?,?,?,?,?,?)',
        ).run(ulid(), ctx.batchId, ctx.actor, name, data.id, now());
        return { ok: true as const, data, changes: [] };
      })();
    },
    transaction: (fn) => db.transaction(fn)(),
    hasImport: (id) => Boolean(db.prepare('SELECT 1 FROM imports WHERE import_id = ?').get(id)),
    recordImport: (r) => {
      insert('imports', {
        import_id: r.import_id,
        file_name: r.file_name,
        applied_at: r.applied_at,
        summary: JSON.stringify(r.summary),
      });
    },
    findProjectByName: (name) =>
      db
        .prepare('SELECT id, name FROM projects WHERE lower(name) = lower(?) AND deleted_at IS NULL')
        .get(name) as { id: string; name: string } | undefined,
    findGoalByTitle: (title) =>
      db
        .prepare('SELECT id, title FROM goals WHERE lower(title) = lower(?) AND deleted_at IS NULL')
        .get(title) as { id: string; title: string } | undefined,
    entityExists: (kind, id) => {
      const table = kind === 'task' ? 'tasks' : kind === 'goal' ? 'goals' : null;
      if (!table) return true;
      return Boolean(db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id));
    },
    storeAttachment: attachmentsDir
      ? (f) => {
          const rel = `2026/12/${ulid()}${path.extname(f.original_name)}`;
          const abs = path.join(attachmentsDir, rel);
          mkdirSync(path.dirname(abs), { recursive: true });
          writeFileSync(abs, f.bytes);
          storedFiles.push(abs);
          return abs;
        }
      : undefined,
    removeStoredAttachment: (p) => rmSync(p, { force: true }),
    now: () => new Date('2026-12-14T10:00:00.000Z'),
  };

  const q = <T>(sql: string, ...params: unknown[]) => db.prepare(sql).all(...params) as T[];
  const nullable = <T extends Record<string, unknown>>(r: T) => r;

  const readers: ExportReaders = {
    listProjects: () =>
      q<any>('SELECT * FROM projects WHERE deleted_at IS NULL ORDER BY created_at, id').map((p) => ({
        ...p,
        archived: !!p.archived,
      })),
    listGoals: (qq) => {
      const rows = qq.range
        ? q<any>(
            'SELECT * FROM goals WHERE deleted_at IS NULL AND created_at >= ? AND created_at < ? ORDER BY id',
            qq.range.start,
            qq.range.end,
          )
        : q<any>('SELECT * FROM goals WHERE deleted_at IS NULL ORDER BY id');
      return rows.map((g) => ({
        ...g,
        indicators: q<any>(
          'SELECT name, weekly_target FROM goal_indicators WHERE goal_id = ? ORDER BY id',
          g.id,
        ),
      }));
    },
    listTasks: (qq) =>
      qq.range
        ? q<any>(
            'SELECT * FROM tasks WHERE deleted_at IS NULL AND ((due_at >= ? AND due_at < ?)) ORDER BY id',
            qq.range.start,
            qq.range.end,
          )
        : q<any>('SELECT * FROM tasks WHERE deleted_at IS NULL ORDER BY id'),
    listBlocks: (qq) =>
      (qq.range
        ? q<any>(
            'SELECT * FROM plan_blocks WHERE deleted_at IS NULL AND start_at >= ? AND start_at < ? ORDER BY start_at, id',
            qq.range.start,
            qq.range.end,
          )
        : q<any>('SELECT * FROM plan_blocks WHERE deleted_at IS NULL ORDER BY start_at, id')
      ).map((b) => ({ ...b, protected: !!b.protected })),
    listCheckins: (qq) => {
      const where = qq.range ? 'AND c.period_start >= ? AND c.period_start < ?' : '';
      const params = qq.range ? [qq.range.start, qq.range.end] : [];
      return q<any>(
        `SELECT c.id, c.period_start, c.period_end, c.response_kind, c.raw_text, c.next_intent, a.label, a.project_id, a.task_id, a.is_work
         FROM checkins c JOIN activity_intervals a ON a.checkin_id = c.id
         WHERE c.deleted_at IS NULL AND c.status = 'answered' ${where} ORDER BY c.period_start, c.id`,
        ...params,
      ).map((c) => nullable({ ...c, is_work: !!c.is_work }));
    },
    listGoalProgress: (qq) =>
      qq.range
        ? q<any>(
            'SELECT * FROM goal_progress WHERE deleted_at IS NULL AND date >= ? AND date <= ? ORDER BY date, id',
            qq.range.from,
            qq.range.to,
          )
        : q<any>('SELECT * FROM goal_progress WHERE deleted_at IS NULL ORDER BY date, id'),
    listInboxItems: (qq) => {
      const rows = qq.range
        ? q<any>(
            'SELECT * FROM inbox_items WHERE deleted_at IS NULL AND created_at >= ? AND created_at < ? ORDER BY created_at, id',
            qq.range.start,
            qq.range.end,
          )
        : q<any>('SELECT * FROM inbox_items WHERE deleted_at IS NULL ORDER BY created_at, id');
      return rows;
    },
    getTasksByIds: (ids) =>
      ids.map((id) => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as any).filter(Boolean),
    getGoalsByIds: (ids) =>
      ids
        .map((id) => db.prepare('SELECT * FROM goals WHERE id = ?').get(id) as any)
        .filter(Boolean)
        .map((g) => ({
          ...g,
          indicators: q<any>('SELECT name, weekly_target FROM goal_indicators WHERE goal_id = ?', g.id),
        })),
    readAttachment: (p) => {
      try {
        return new Uint8Array(readFileSync(p));
      } catch {
        return undefined;
      }
    },
  };

  const counts = () => {
    const out: Record<string, number> = {};
    for (const t of [
      'projects',
      'goals',
      'goal_indicators',
      'goal_progress',
      'tasks',
      'plan_blocks',
      'checkins',
      'activity_intervals',
      'inbox_items',
      'imports',
    ]) {
      out[t] = (db.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as { n: number }).n;
    }
    return out;
  };

  return { db, deps, readers, calls, counts, storedFiles, insert };
}

export type FakeApp = ReturnType<typeof createFakeApp>;
