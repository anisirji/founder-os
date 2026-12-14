import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { count, isNull } from 'drizzle-orm';
import { projects, tasks } from '@core/db/schema';
import { expectOk, type TestEnv } from '../../helpers/db';
import { connectEnv } from './stubs';

let env: TestEnv;
let dir: string;
afterEach(() => {
  env?.close();
  rmSync(dir, { recursive: true, force: true });
});

function setup() {
  env = connectEnv();
  dir = mkdtempSync(join(tmpdir(), 'anios-backup-'));
  env.platform.paths.backups = join(dir, 'backups');
  env.platform.paths.attachments = join(dir, 'attachments');
}

const taskCount = () => env.db.select({ n: count() }).from(tasks).where(isNull(tasks.deletedAt)).get()!.n;

describe('backups', () => {
  it('backs up, restores to identical counts, and keeps a safety backup', async () => {
    setup();
    expectOk(await env.bus.runRaw('create_task', { title: 'Before backup' }));
    const b = expectOk(await env.bus.run('backup_now', {}));
    expect(b.kind).toBe('manual');
    expect(b.counts.tasks).toBe(1);
    expect(env.emitted.some((e) => e.event === 'backups:changed')).toBe(true);

    expectOk(await env.bus.runRaw('create_task', { title: 'After backup' }));
    expectOk(await env.bus.run('create_project', { name: 'Later', area: 'business' }));
    expect(taskCount()).toBe(2);

    const preview = expectOk(await env.bus.run('restore_backup', { id: b.id }));
    expect(preview.restored).toBe(false);
    expect(taskCount()).toBe(2);

    const res = expectOk(await env.bus.run('restore_backup', { id: b.id, confirm: true }));
    expect(res.restored).toBe(true);
    expect(res.safety_backup_id).toBeTruthy();
    expect(taskCount()).toBe(1);
    expect(env.db.select({ n: count() }).from(projects).get()!.n).toBe(b.counts.projects);
    const changed = env.emitted.filter((e) => e.event === 'db:changed').at(-1)!.payload as {
      entities: string[];
    };
    expect(changed.entities).toContain('tasks');

    // search index is rebuilt from restored rows
    const hits = expectOk(await env.bus.run('search_history', { query: 'backup' }));
    expect(hits.hits.map((h) => h.title)).toEqual(['Before backup']);

    const list = expectOk(await env.bus.run('list_backups', {}));
    expect(list.backups.map((x) => x.kind).sort()).toEqual(['manual', 'pre-restore']);
    expect(list.last_backup_at).toBe(b.created_at);
  });

  it('rejects unknown ids and keeps at most 14 backups', async () => {
    setup();
    expect((await env.bus.run('restore_backup', { id: 'nope' })).ok).toBe(false);
    for (let i = 0; i < 16; i++) {
      env.clock.now = new Date(Date.UTC(2026, 11, 1 + i, 3));
      expectOk(await env.bus.run('backup_now', {}));
    }
    expect(expectOk(await env.bus.run('list_backups', {})).backups).toHaveLength(14);
  });
});
