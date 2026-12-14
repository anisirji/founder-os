/**
 * Injected, app-specific interfaces. Nothing in this package imports the app,
 * the DB or Electron directly (Electron adapters live in /electron and are the
 * only files that import 'electron').
 */

export interface Clock {
  now(): Date;
}

export interface Logger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

export const systemClock: Clock = { now: () => new Date() };

export const silentLogger: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

/** Mirrors SPEC §2.2 CommandResult. */
export type CommandResult<O> =
  | { ok: true; data: O; changes?: unknown[]; undoToken?: string }
  | { ok: false; error: { code: string; message: string; field?: string } };

export type Actor = 'user' | 'ai' | 'mcp' | 'import' | 'system';

/** The app's command bus entry point (same path as IPC / AI / MCP). */
export type RunCommand = <O = unknown>(
  name: string,
  input: unknown,
  opts?: { actor?: Actor },
) => Promise<CommandResult<O>>;

export interface JobRequest {
  type: string;
  payload: Record<string, unknown>;
  /** Earliest run time; omit for "as soon as possible". */
  runAfter?: Date;
}

/** Persists a job in the app's `jobs` table. Returns the job id. */
export type EnqueueJob = (job: JobRequest) => Promise<string | void>;

export interface AppPaths {
  /** Electron app.getPath('userData'), e.g. ~/Library/Application Support/AniOS */
  userData: string;
}

/** Inbox item kinds and statuses (SPEC §3 + DECISIONS #3 adds `needs_key`). */
export type InboxKind = 'text' | 'audio' | 'image' | 'file';
export type InboxStatus = 'new' | 'processing' | 'ready' | 'failed' | 'done' | 'needs_key';

export const JOB_TYPE_PROCESS_INBOX = 'inbox.process' as const;

export interface ProcessInboxJobPayload {
  inboxItemId: string;
  /** true when queued automatically on capture (counts against the daily cap). */
  auto: boolean;
}
