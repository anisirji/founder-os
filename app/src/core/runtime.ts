import { lt } from 'drizzle-orm';
import { createBus, type CommandBus } from './bus/bus';
import { openDatabase, type Db, type SqliteHandle } from './db/client';
import { changeLog } from './db/schema';
import { seedDefaults } from './db/seed';
import { createEventHub, type EventHub } from './events';
import { createJobRunner, type JobRunner } from './jobs/runner';

export interface Runtime {
  db: Db;
  sqlite: SqliteHandle;
  bus: CommandBus;
  events: EventHub;
  jobs: JobRunner;
  close(): Promise<void>;
}

const CHANGE_LOG_RETENTION_DAYS = 30;

/** Opens the DB, migrates, seeds, and wires bus + events + job runner. Used by main, smoke test and tests. */
export function createRuntime(opts: {
  dbPath: string;
  clock?: () => Date;
  /** `<userData>/seed/`: an owner seed folder whose projects replace the generic starters on an empty DB */
  seedDir?: string | null;
  /** start a brand-new database in the system time zone (the app; off in tests for determinism) */
  detectTimezone?: boolean;
}): Runtime {
  const { db, sqlite } = openDatabase(opts.dbPath);
  seedDefaults(db, new Date(), { seedDir: opts.seedDir ?? null, detectTimezone: opts.detectTimezone });
  pruneChangeLog(db);
  const events = createEventHub();
  const bus = createBus({ db, events, clock: opts.clock });
  const jobs = createJobRunner({ db, bus, events, clock: opts.clock });
  return {
    db,
    sqlite,
    bus,
    events,
    jobs,
    async close() {
      await jobs.stop();
      sqlite.close();
    },
  };
}

/** Undo history is kept for 30 days (SPEC §2.2). */
export function pruneChangeLog(db: Db, now: Date = new Date()): void {
  const cutoff = new Date(now.getTime() - CHANGE_LOG_RETENTION_DAYS * 86_400_000).toISOString();
  db.delete(changeLog).where(lt(changeLog.at, cutoff)).run();
}
