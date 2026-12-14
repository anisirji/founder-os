import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { listMigrations, runMigrations } from '@core/db/migrate';
import { createTestEnv } from '../../helpers/db';
import { getPreference } from '@core/preferences/read';

const OLD_HOURS = {
  mon: { start: '09:00', end: '19:00' },
  tue: { start: '09:00', end: '19:00' },
  wed: { start: '09:00', end: '19:00' },
  thu: { start: '09:00', end: '19:00' },
  fri: { start: '09:00', end: '19:00' },
  sat: { start: '09:00', end: '19:00' },
  sun: null,
};
const OLD_MODELS = {
  anthropic: { main: 'claude-opus-5-5' },
  openai: { main: 'gpt-5', transcribe: 'gpt-4o-transcribe' },
};

function legacyDb(rows: Record<string, unknown>) {
  const sqlite = new Database(':memory:');
  const all = listMigrations();
  runMigrations(
    sqlite,
    all.filter((m) => m.name.endsWith('_core_init')),
  );
  const ins = sqlite.prepare(
    `INSERT INTO preferences (id, created_at, updated_at, key, value, source, accepted) VALUES (?, 'x', 'x', ?, ?, 'user', 1)`,
  );
  for (const [key, value] of Object.entries(rows)) ins.run(`id-${key}`, key, JSON.stringify(value));
  runMigrations(sqlite, all);
  const read = (key: string) =>
    JSON.parse(
      (sqlite.prepare('SELECT value FROM preferences WHERE key = ?').get(key) as { value: string }).value,
    );
  return { sqlite, read };
}

describe('preference defaults (DECISIONS §23)', () => {
  it('new databases get the new defaults', () => {
    const env = createTestEnv();
    expect(getPreference(env.db, 'work.hours').mon).toEqual({ start: '09:00', end: '20:00' });
    expect(getPreference(env.db, 'work.hours').sun).toBeNull();
    expect(getPreference(env.db, 'ai.models')).toEqual({
      anthropic: { main: 'claude-sonnet-5-5' },
      openai: { main: 'gpt-6.2-sol', transcribe: 'gpt-transcribe' },
    });
    expect(getPreference(env.db, 'allocation.career_target')).toBe(0.6);
    env.close();
  });

  it('migrates untouched old defaults in existing databases', () => {
    const { read, sqlite } = legacyDb({ 'work.hours': OLD_HOURS, 'ai.models': OLD_MODELS });
    expect(read('work.hours')).toEqual({
      ...OLD_HOURS,
      mon: { start: '09:00', end: '20:00' },
      tue: { start: '09:00', end: '20:00' },
      wed: { start: '09:00', end: '20:00' },
      thu: { start: '09:00', end: '20:00' },
      fri: { start: '09:00', end: '20:00' },
      sat: { start: '09:00', end: '20:00' },
    });
    expect(read('ai.models')).toEqual({
      anthropic: { main: 'claude-sonnet-5-5' },
      openai: { main: 'gpt-6.2-sol', transcribe: 'gpt-transcribe' },
    });
    sqlite.close();
  });

  it('leaves values the user changed alone', () => {
    const edited = { ...OLD_HOURS, sat: null };
    const models = {
      anthropic: { main: 'claude-opus-5-5' },
      openai: { main: 'gpt-6.3-astra', transcribe: 'gpt-4o-transcribe' },
    };
    const { read, sqlite } = legacyDb({ 'work.hours': edited, 'ai.models': models });
    expect(read('work.hours')).toEqual(edited);
    expect(read('ai.models')).toEqual(models);
    sqlite.close();
  });
});
