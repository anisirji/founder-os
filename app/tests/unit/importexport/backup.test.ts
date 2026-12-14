import Database from 'better-sqlite3';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
  existsSync,
  readFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBackupService, RestoreError, shouldRunDailyBackup, type SqliteLike } from '@core/importexport';
import { SCHEMA_SQL } from './helpers/fakeApp';

const openDb = (file: string, o: { readonly: boolean }): SqliteLike =>
  new Database(file, { readonly: o.readonly, fileMustExist: true });

let root: string;
let dbPath: string;
let db: Database.Database;
let clock: Date;

const addTask = (title: string) =>
  db
    .prepare("INSERT INTO tasks (id, title, status, created_at, updated_at) VALUES (?, ?, 'todo', 'x', 'x')")
    .run(title + Math.random(), title);
const taskCount = (d: Database.Database = db) =>
  (d.prepare('SELECT COUNT(*) n FROM tasks').get() as { n: number }).n;

const service = (extra: Partial<Parameters<typeof createBackupService>[0]> = {}) =>
  createBackupService({
    backupsDir: path.join(root, 'backups'),
    attachmentsDir: path.join(root, 'attachments'),
    getDb: () => db,
    openDb,
    requiredTables: ['tasks', 'projects', 'imports'],
    timeZone: 'Asia/Kolkata',
    now: () => clock,
    ...extra,
  });

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'anios-backup-'));
  dbPath = path.join(root, 'ani.sqlite');
  db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.exec(SCHEMA_SQL);
  mkdirSync(path.join(root, 'attachments/2026/12'), { recursive: true });
  writeFileSync(path.join(root, 'attachments/2026/12/a.m4a'), 'audio');
  clock = new Date('2026-12-01T03:00:00Z');
});
afterEach(() => {
  try {
    db.close();
  } catch {
    /* already closed */
  }
  rmSync(root, { recursive: true, force: true });
});

describe('shouldRunDailyBackup', () => {
  it('runs once per local day', () => {
    const tz = 'Asia/Kolkata';
    expect(shouldRunDailyBackup(new Date('2026-12-14T10:00:00Z'), null, tz)).toBe(true);
    expect(shouldRunDailyBackup(new Date('2026-12-14T10:00:00Z'), '2026-12-14T01:00:00Z', tz)).toBe(false);
    // 2026-12-13T19:00Z is 00:30 on the 14th in Kolkata → same local day as 10:00Z
    expect(shouldRunDailyBackup(new Date('2026-12-14T10:00:00Z'), '2026-12-13T19:00:00Z', tz)).toBe(false);
    expect(shouldRunDailyBackup(new Date('2026-12-14T10:00:00Z'), '2026-12-13T18:00:00Z', tz)).toBe(true);
    expect(shouldRunDailyBackup(new Date('2026-12-14T10:00:00Z'), new Date('2026-12-20T10:00:00Z'), tz)).toBe(
      true,
    );
    expect(shouldRunDailyBackup(new Date('2026-12-14T10:00:00Z'), 'garbage', tz)).toBe(true);
  });
});

describe('backup service', () => {
  it('writes a VACUUM INTO copy, manifest and metadata', async () => {
    addTask('one');
    addTask('two');
    const b = await service().backupNow();
    expect(b.kind).toBe('manual');
    expect(b.counts.tasks).toBe(2);
    expect(b.attachments).toEqual({ count: 1, total_bytes: 5 });
    const copy = new Database(b.dbPath, { readonly: true });
    expect(taskCount(copy)).toBe(2);
    copy.close();
    const manifest = JSON.parse(readFileSync(path.join(b.dir, 'attachments-manifest.json'), 'utf8'));
    expect(manifest.files[0]).toMatchObject({ path: '2026/12/a.m4a', size: 5 });
    expect(manifest.files[0].sha256).toHaveLength(64);
  });

  it('daily backups run once per day and keep the newest 14', async () => {
    const s = service();
    for (let day = 1; day <= 20; day++) {
      clock = new Date(Date.UTC(2026, 11, day, 3, 0, 0));
      addTask(`day ${day}`);
      expect(await s.runDailyBackupIfDue()).not.toBeNull();
      clock = new Date(Date.UTC(2026, 11, day, 9, 0, 0));
      expect(await s.runDailyBackupIfDue()).toBeNull(); // same local day
    }
    const list = await s.listBackups();
    expect(list).toHaveLength(14);
    expect(list[0]!.created_at).toBe('2026-12-20T03:00:00.000Z');
    expect(list[13]!.created_at).toBe('2026-12-07T03:00:00.000Z');
    expect(list.every((b) => b.kind === 'daily')).toBe(true);
    expect(readdirSync(path.join(root, 'backups')).filter((n) => !n.startsWith('.'))).toHaveLength(14);
  });

  it('restores a backup with identical counts, keeping a pre-restore safety copy', async () => {
    const s = service();
    addTask('a');
    addTask('b');
    db.prepare(
      "INSERT INTO projects (id, name, area, created_at, updated_at) VALUES ('p1','Career','career','x','x')",
    ).run();
    const backup = await s.backupNow({ kind: 'daily' });
    clock = new Date('2026-12-02T03:00:00Z');
    addTask('c');
    db.exec('DELETE FROM projects');
    expect(taskCount()).toBe(3);

    const plan = await s.prepareRestore(backup.id, dbPath);
    expect(plan.counts).toMatchObject({ tasks: 2, projects: 1 });
    expect(plan.missing_attachments).toEqual([]);
    expect(taskCount()).toBe(3); // live DB untouched by prepare

    const events: string[] = [];
    const result = await s.commitRestore(plan, {
      closeDb: () => {
        events.push('close');
        db.close();
      },
      reopenDb: () => {
        events.push('reopen');
        db = new Database(dbPath);
      },
    });
    expect(events).toEqual(['close', 'reopen']);
    expect(taskCount()).toBe(2);
    expect((db.prepare('SELECT COUNT(*) n FROM projects').get() as { n: number }).n).toBe(1);
    expect(result.safety_backup.kind).toBe('pre-restore');
    expect(result.safety_backup.counts.tasks).toBe(3);
    expect(existsSync(`${dbPath}.restore-staging`)).toBe(false);
    expect(existsSync(`${dbPath}.before-restore`)).toBe(false);
    // the safety copy can itself be restored (undo the restore)
    await s.restore(result.safety_backup.id, dbPath, {
      closeDb: () => void db.close(),
      reopenDb: () => void (db = new Database(dbPath)),
    });
    expect(taskCount()).toBe(3);
  });

  it('rejects an invalid file without touching the live DB', async () => {
    const s = service();
    addTask('keep');
    const bogus = path.join(root, 'bogus.sqlite');
    writeFileSync(bogus, 'this is not sqlite');
    await expect(s.prepareRestore(bogus, dbPath)).rejects.toBeInstanceOf(RestoreError);

    const other = path.join(root, 'other.sqlite');
    const o = new Database(other);
    o.exec('CREATE TABLE tasks (id TEXT)');
    o.close();
    await expect(s.prepareRestore(other, dbPath)).rejects.toThrow(/Missing table "projects"/);
    expect(taskCount()).toBe(1);
  });

  it('detects a tampered backup via its checksum', async () => {
    const s = service();
    const b = await s.backupNow();
    const t = new Database(b.dbPath);
    t.prepare(
      "INSERT INTO tasks (id, title, status, created_at, updated_at) VALUES ('x','x','todo','x','x')",
    ).run();
    t.close();
    await expect(s.prepareRestore(b.id, dbPath)).rejects.toThrow(/checksum/);
  });

  it('puts the original back when the restored DB fails to reopen', async () => {
    const s = service({ checkSchema: () => undefined });
    addTask('original');
    const b = await s.backupNow();
    addTask('newer');
    let reopenCalls = 0;
    await expect(
      s.restore(b.id, dbPath, {
        closeDb: () => void db.close(),
        reopenDb: () => {
          reopenCalls++;
          if (reopenCalls === 1) throw new Error('migration failed');
          db = new Database(dbPath);
        },
      }),
    ).rejects.toMatchObject({ code: 'reopen_failed' });
    expect(reopenCalls).toBe(2);
    expect(taskCount()).toBe(2); // original data, including "newer"
  });

  it('reports attachments missing since the backup', async () => {
    const s = service();
    const b = await s.backupNow();
    rmSync(path.join(root, 'attachments/2026/12/a.m4a'));
    const plan = await s.prepareRestore(b.id, dbPath);
    expect(plan.missing_attachments).toEqual(['2026/12/a.m4a']);
    await s.abortRestore(plan);
    expect(existsSync(plan.stagingPath)).toBe(false);
  });
});
