/**
 * Loads the QA golden-week fixture (tests/fixtures/golden-week.json, copied from worktree/qa) into a test DB by
 * direct inserts, bypassing commands. Test-only (same as the proposed `__aniTest.db.loadFixture` hook).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SqliteHandle } from '@core/db/client';

export const FIXTURES = join(__dirname, '..', '..', 'fixtures');
export const GOLDEN = JSON.parse(readFileSync(join(FIXTURES, 'golden-week.json'), 'utf8')) as Record<
  string,
  Record<string, unknown>[]
> & { _meta: Record<string, unknown> };
export const EXPECTED = JSON.parse(readFileSync(join(FIXTURES, 'golden-week.expected.json'), 'utf8'));

const ORDER = [
  'projects',
  'goals',
  'goal_indicators',
  'goal_progress',
  'tasks',
  'plan_revisions',
  'plan_blocks',
  'sessions',
  'checkins',
  'activity_intervals',
  'imports',
];

const RENAME: Record<string, string> = { x_indicator_id: 'indicator_id' };

export function loadGoldenWeek(sqlite: SqliteHandle): void {
  sqlite.pragma('foreign_keys = OFF');
  const tx = sqlite.transaction(() => {
    for (const table of ORDER) {
      const rows = (GOLDEN as unknown as Record<string, Record<string, unknown>[]>)[table] ?? [];
      const cols = new Set(
        (sqlite.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name),
      );
      for (const raw of rows) {
        const row: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(raw)) {
          const col = RENAME[k] ?? k;
          if (!cols.has(col)) continue;
          row[col] =
            typeof v === 'boolean'
              ? v
                ? 1
                : 0
              : v !== null && typeof v === 'object'
                ? JSON.stringify(v)
                : v;
        }
        const keys = Object.keys(row);
        sqlite
          .prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`)
          .run(...keys.map((k) => row[k]));
      }
    }
  });
  tx();
  sqlite.pragma('foreign_keys = ON');
}
