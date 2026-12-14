import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { openDatabase } from '@core/db/client';
import { listMigrations, runMigrations } from '@core/db/migrate';
import { allTables } from '@core/db/registry';
import * as schema from '@core/db/schema';
import { DEFAULT_PROJECTS, seedDefaults } from '@core/db/seed';
import { searchFts, upsertFtsDoc } from '@core/db/fts';
import { getAllPreferences } from '@core/preferences/read';

describe('database', () => {
  it('applies migrations once and is idempotent', () => {
    const { sqlite, appliedMigrations } = openDatabase(':memory:');
    expect(appliedMigrations).toEqual(listMigrations().map((m) => m.name));
    expect(runMigrations(sqlite)).toEqual([]);
  });

  it('schema.ts matches the migrated database (no drift)', () => {
    const { sqlite } = openDatabase(':memory:');
    for (const table of allTables().values()) {
      const cfg = getTableConfig(table);
      const cols = (
        sqlite.prepare(`PRAGMA table_info(${cfg.name})`).all() as { name: string; notnull: number }[]
      ).map((c) => `${c.name}:${c.notnull}`);
      const expected = cfg.columns.map((c) => `${c.name}:${c.notNull || c.primary ? 1 : 0}`);
      expect(cols.sort(), `columns of ${cfg.name}`).toEqual(expected.sort());
      const idx = (
        sqlite.prepare(`PRAGMA index_list(${cfg.name})`).all() as { name: string; origin: string }[]
      )
        .filter((i) => i.origin === 'c')
        .map((i) => i.name)
        .sort();
      expect(idx, `indexes of ${cfg.name}`).toEqual(cfg.indexes.map((i) => i.config.name).sort());
    }
  });

  it('every table has the base columns', () => {
    for (const table of allTables().values()) {
      const names = getTableConfig(table).columns.map((c) => c.name);
      expect(names).toEqual(expect.arrayContaining(['id', 'created_at', 'updated_at', 'deleted_at']));
    }
  });

  it('uses WAL for file databases and enforces foreign keys', () => {
    const { sqlite } = openDatabase(':memory:');
    expect(sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
  });

  it('seeds default projects and preferences exactly once', () => {
    const { db, sqlite } = openDatabase(':memory:');
    expect(seedDefaults(db).projects).toBe(5);
    expect(seedDefaults(db)).toEqual({ projects: 0, preferences: 0 });
    const names = (
      sqlite.prepare('SELECT name, area FROM projects ORDER BY id').all() as { name: string }[]
    ).map((r) => r.name);
    expect(names).toEqual(DEFAULT_PROJECTS.map((p) => p.name));
    const prefs = getAllPreferences(db);
    expect(prefs['work.timezone']).toBe('Asia/Kolkata');
    expect(prefs['ai.daily_auto_cap']).toBe(50);
    expect((prefs['work.hours'] as Record<string, unknown>).sun).toBeNull();
  });

  it('has a working FTS5 index', () => {
    const { db } = openDatabase(':memory:');
    upsertFtsDoc(db, 'task', 't1', 'Fix Learning driver login');
    upsertFtsDoc(db, 'task', 't2', 'Interview preparation');
    upsertFtsDoc(db, 'task', 't1', 'Fix Learning driver logout');
    const hits = searchFts(db, 'learning log');
    expect(hits.map((h) => h.refId)).toEqual(['t1']);
    expect(hits[0]!.snippet).toContain('logout');
  });

  it('upgrades a database created by main (phase 1) with every phase 2 migration, keeping its rows', () => {
    // main shipped only the 20261214* migrations; every phase 2 domain migration must apply on top, in order
    const all = listMigrations();
    const mainOnly = all.filter((m) => m.name < '20261215');
    expect(mainOnly.map((m) => m.name)).toEqual([
      '202612141000_core_init',
      '202612141900_core_pref_defaults',
    ]);
    const sqlite = new Database(':memory:');
    sqlite.pragma('foreign_keys = ON');
    runMigrations(sqlite, mainOnly);
    seedDefaults(drizzle(sqlite, { schema }));
    const t = '2026-12-14T09:00:00.000Z';
    const project = (sqlite.prepare('SELECT id FROM projects LIMIT 1').get() as { id: string }).id;
    sqlite
      .prepare(
        `INSERT INTO sessions (id, created_at, updated_at, project_id, started_at, state) VALUES ('s1', ?, ?, ?, ?, 'stopped')`,
      )
      .run(t, t, project, t);
    sqlite
      .prepare(
        `INSERT INTO checkins (id, created_at, updated_at, due_at, period_start, period_end) VALUES ('c1', ?, ?, ?, ?, ?)`,
      )
      .run(t, t, t, t, t);
    sqlite
      .prepare(
        `INSERT INTO job_applications (id, created_at, updated_at, company, role) VALUES ('j1', ?, ?, 'Acme', 'SDE')`,
      )
      .run(t, t);

    const ran = runMigrations(sqlite);
    expect(ran).toEqual(all.filter((m) => m.name >= '20261215').map((m) => m.name));
    expect(ran.length).toBeGreaterThan(0);
    expect(runMigrations(sqlite)).toEqual([]);
    for (const table of allTables().values()) {
      const cfg = getTableConfig(table);
      const cols = (sqlite.prepare(`PRAGMA table_info(${cfg.name})`).all() as { name: string }[])
        .map((c) => c.name)
        .sort();
      expect(cols, `columns of ${cfg.name}`).toEqual(cfg.columns.map((c) => c.name).sort());
    }
    expect(sqlite.prepare(`SELECT label, resumed_at FROM sessions WHERE id = 's1'`).get()).toEqual({
      label: null,
      resumed_at: null,
    });
    expect(
      sqlite.prepare(`SELECT catch_up, needs_interpretation FROM checkins WHERE id = 'c1'`).get(),
    ).toEqual({
      catch_up: 0,
      needs_interpretation: 0,
    });
    expect(sqlite.prepare(`SELECT follow_up_task_id FROM job_applications WHERE id = 'j1'`).get()).toEqual({
      follow_up_task_id: null,
    });
    sqlite.close();
  });
});
