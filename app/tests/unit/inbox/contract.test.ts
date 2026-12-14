import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { captureEnqueueJob, captureRunCommandViaBus } from '@core/capture/appAdapter';
import { AttachmentStore } from '@core/capture/attachments/store';
import { CaptureService } from '@core/capture/capture/service';
import { appContextBuilder } from '@core/ai/appContext';
import { activityIntervals, goals, inboxItems, jobs, planBlocks, tasks } from '@core/db/schema';
import { newId } from '@core/db/ids';
import { M4A, PNG } from '../capture/fixtures';
import { inboxEnv, type InboxEnv } from './helpers';

let env: InboxEnv;
beforeEach(() => {
  env = inboxEnv();
});
afterEach(() => env.cleanup());

describe('capture module → app commands contract (hotkey path)', () => {
  it("CaptureService's camelized inputs create items; the command (not the service) queues processing once", async () => {
    const capture = new CaptureService({
      store: new AttachmentStore({ paths: { userData: env.platform.paths.userData } }),
      runCommand: captureRunCommandViaBus(env.bus),
      enqueueJob: captureEnqueueJob(env.db),
      canAuto: () => false,
    });
    const voice = await capture.captureAudio({ data: M4A, source: 'hotkey_voice', durationMs: 3000 });
    const shot = await capture.captureImage({
      data: PNG,
      source: 'hotkey_screenshot',
      originalName: 'Shot.png',
    });
    const text = await capture.captureText({ text: 'quick thought', source: 'quick_capture' });
    const rows = env.db.select().from(inboxItems).all();
    expect(rows.map((r) => [r.kind, r.source])).toEqual([
      ['audio', 'hotkey'],
      ['image', 'hotkey'],
      ['text', 'hotkey'],
    ]);
    expect(rows.find((r) => r.id === voice.itemId)).toMatchObject({ durationMs: 3000, mime: 'audio/mp4' });
    expect(rows.find((r) => r.id === shot.itemId)!.originalName).toBe('Shot.png');
    expect(text.autoQueued).toBe(false); // the service does not queue…
    expect(env.db.select().from(jobs).all()).toHaveLength(3); // …the commands did, once each
  });
});

describe('context builder (SPEC §6.3)', () => {
  it('sends current state only: goals with this week effort, today plan, no history dump', async () => {
    const ts = env.clock.now.toISOString();
    const g = newId();
    env.db
      .insert(goals)
      .values({ id: g, createdAt: ts, updatedAt: ts, title: 'Get a job', weeklyCommitMinutes: 600 })
      .run();
    const t = newId();
    env.db
      .insert(tasks)
      .values({ id: t, createdAt: ts, updatedAt: ts, title: 'Mock interview', goalId: g })
      .run();
    env.db
      .insert(activityIntervals)
      .values({
        id: newId(),
        createdAt: ts,
        updatedAt: ts,
        startAt: '2026-12-14T04:00:00.000Z',
        endAt: '2026-12-14T05:30:00.000Z',
        taskId: t,
        source: 'timer',
      })
      .run();
    env.db
      .insert(planBlocks)
      .values({
        id: newId(),
        createdAt: ts,
        updatedAt: ts,
        title: 'Interview prep',
        startAt: '2026-12-14T05:30:00.000Z',
        endAt: '2026-12-14T06:30:00.000Z',
        kind: 'fixed',
      })
      .run();
    // 10k history rows must not change the request size
    const before = (await appContextBuilder(env.db, () => env.clock.now)()).text.length;
    env.db.run(sql`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 10000)
      INSERT INTO activity_intervals (id, created_at, updated_at, start_at, end_at, label, source, is_work)
      SELECT printf('H%025d', i), ${ts}, ${ts}, '2026-11-01T04:00:00.000Z', '2026-11-01T05:00:00.000Z', 'old ' || i, 'confirmed', 1 FROM n`);
    const ctx = await appContextBuilder(env.db, () => env.clock.now)();
    expect(ctx.text.length).toBe(before);
    expect(ctx.text).toContain('"Get a job"');
    expect(ctx.text).toContain('weekly_commit=600m (done 90m)');
    expect(ctx.text).toMatch(/11:00-12:00 id=\S+ \[fixed locked\] "Interview prep"/);
    expect(ctx.text).not.toContain('old 1');
    expect(ctx.projectNames).toContain('Client work');
    expect(
      env.db.select().from(activityIntervals).where(eq(activityIntervals.label, 'old 1')).all(),
    ).toHaveLength(1);
  });
});
