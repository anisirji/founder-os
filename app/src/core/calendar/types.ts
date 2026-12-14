/**
 * Injected interfaces. Everything app-specific (storage, Electron, DB, clock, logging) comes in through these, so the
 * module can be unit-tested and moved into app/src/core/calendar/ without changes.
 *
 * Methods return `MaybePromise` so a synchronous better-sqlite3 implementation and an async one both fit.
 */
export type MaybePromise<T> = T | Promise<T>;

/** Encrypted key/value store (Electron safeStorage in the app). */
export interface SecretStore {
  get(key: string): MaybePromise<string | null>;
  set(key: string, value: string): MaybePromise<void>;
  delete(key: string): MaybePromise<void>;
}

export interface Clock {
  now(): Date;
}

export interface Logger {
  debug(msg: string, meta?: Record<string, unknown>): void;
  info(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
}

/** OAuth Desktop client credentials. Client ID lives in settings, the secret in safeStorage (DECISIONS #7). */
export interface OAuthClientCredentials {
  clientId: string;
  clientSecret: string;
}

/** A Google event mapped to a plan block (`kind=meeting`, `protected=true`, `calendar_source=google`). */
export interface ImportedBlock {
  /** Google calendar the event came from. Event IDs are only unique per calendar. */
  calendarId: string;
  /** Google event ID (for expanded recurring events, the instance ID). Stored as `external_event_id`. */
  eventId: string;
  title: string;
  /** UTC ISO, e.g. 2026-12-14T09:30:00.000Z */
  startAt: string;
  /** UTC ISO, exclusive end */
  endAt: string;
  allDay: boolean;
  kind: 'meeting';
  protected: true;
  calendarSource: 'google';
  /** Google's own last-modified timestamp (UTC ISO), useful for change_log noise reduction. */
  remoteUpdatedAt: string | null;
  htmlLink: string | null;
}

/** A local block the user chose to publish to the "Founder OS" Google calendar. */
export interface PublishableBlock {
  id: string;
  title: string;
  startAt: string;
  endAt: string;
  /** Optional free text put in the event description (e.g. project name). */
  description?: string | null;
  /** Current `external_event_id` on the row, if any. */
  externalEventId?: string | null;
}

/**
 * Plan block persistence. In the app, implement this on top of the command layer (actor `system`) so writes are
 * validated and land in `change_log` (SPEC §0 rule 1).
 */
export interface BlockRepository {
  /** Insert or update the google block identified by (calendarId, eventId). Must be idempotent. */
  upsertGoogleBlock(block: ImportedBlock): MaybePromise<void>;
  /** Delete (soft) the google block identified by (calendarId, eventId). No-op if it does not exist. */
  deleteGoogleBlock(calendarId: string, eventId: string): MaybePromise<void>;
  /** External event IDs of all live google blocks imported from `calendarId`. */
  listGoogleEventIds(calendarId: string): MaybePromise<string[]>;
  /** Local (calendar_source=local) blocks currently selected for publishing. Only live rows. */
  listPublishableBlocks(): MaybePromise<PublishableBlock[]>;
  /** Store or clear `external_event_id` on a local block. No-op if the block no longer exists. */
  setExternalEventId(blockId: string, eventId: string | null): MaybePromise<void>;
}

/**
 * One row per Google calendar Founder OS knows about (SPEC §3 calendar_links, plus a few columns this module needs:
 * role, summary, window_start, window_end).
 */
export interface CalendarLink {
  provider: 'google';
  calendarId: string;
  /** `read` = selected for import; `publish` = the dedicated "Founder OS" calendar. */
  role: 'read' | 'publish';
  summary: string | null;
  syncToken: string | null;
  /** UTC ISO of the last successful sync of this calendar. */
  lastSyncedAt: string | null;
  /** The time window the current sync token was created for (UTC ISO). */
  windowStart: string | null;
  windowEnd: string | null;
}

export interface CalendarLinksRepository {
  list(): MaybePromise<CalendarLink[]>;
  get(calendarId: string): MaybePromise<CalendarLink | null>;
  upsert(link: CalendarLink): MaybePromise<void>;
  remove(calendarId: string): MaybePromise<void>;
}

export interface GoogleCalendarDeps {
  secrets: SecretStore;
  /** Reads the OAuth Desktop client from settings + safeStorage. Return null when not configured. */
  getClientCredentials(): MaybePromise<OAuthClientCredentials | null>;
  /** Opens a URL in the system browser (Electron `shell.openExternal`). */
  openExternal(url: string): MaybePromise<void>;
  clock: Clock;
  blocks: BlockRepository;
  links: CalendarLinksRepository;
  logger: Logger;
  /** IANA zone of the owner (settings, default Asia/Kolkata). Used for all-day events and the app calendar. */
  getTimeZone(): MaybePromise<string>;
}

export interface GoogleCalendarOptions {
  /** Days before "now" to import. Default 7. */
  windowPastDays?: number;
  /** Days after "now" to import. Default 60. */
  windowFutureDays?: number;
  /**
   * All-day events: `skip` (default) does not create blocks for them; `block` creates a protected block from local
   * midnight to midnight in the owner's time zone. See README "All-day events".
   */
  allDay?: 'skip' | 'block';
  /** Ignore events the owner declined. Default true. */
  skipDeclined?: boolean;
  /** How often the import window rolls forward (forces a full resync). Default 24 h. */
  windowRollMs?: number;
  /** Name of the dedicated publish calendar. Default "Founder OS". */
  appCalendarName?: string;
  /** Secret store keys. */
  secretKeys?: { refreshToken?: string };
}
