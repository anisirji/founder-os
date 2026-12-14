/**
 * Shared body of the capture_* commands.
 *
 * Auto-queueing (DECISIONS §11) has exactly ONE path: the capture command itself enqueues an
 * `inbox.process` job (`{ inboxItemId, auto: true }`) inside its own transaction when
 * `inbox.auto_process` is on and today's automatic AI requests are below `ai.daily_auto_cap`.
 * Every caller (renderer IPC, MCP `capture_text`, the importer, hotkeys through the capture module's
 * `CaptureService`) therefore gets the same behaviour. The capture module's own `CaptureService.canAuto`
 * is wired to `() => false` so it never enqueues a second job. The cap is checked again when the job runs
 * (the AI usage gate), so items captured in a burst past the cap stay `new` ("Paused …") and the user can
 * press Process.
 */
import type { Ctx } from '../bus/types';
import { CommandError } from '../bus/types';
import { inboxItems, type CAPTURE_SOURCES, type INBOX_KINDS } from '../db/schema';
import { upsertFtsDoc } from '../db/fts';
import { countAutoRequestsToday } from '../ai/appAdapter';
import { getPreference } from '../preferences/read';
import type { Db } from '../db/client';
import { JOB_TYPE_PROCESS_INBOX } from '../capture/types';

/** Capture sources the capture module and callers send (finer than the DB column). */
export const CAPTURE_INPUT_SOURCES = [
  'inbox',
  'quick_capture',
  'hotkey_voice',
  'hotkey_screenshot',
  'drop',
  'paste',
  'checkin',
  'mcp',
  'import',
  'ai',
  'ui',
  'hotkey',
] as const;
export type CaptureInputSource = (typeof CAPTURE_INPUT_SOURCES)[number];
type DbSource = (typeof CAPTURE_SOURCES)[number];

/** Map a fine-grained source (and the actor as a fallback) to the `inbox_items.source` column. */
export function dbSource(source: CaptureInputSource | undefined, actor: Ctx['actor']): DbSource {
  switch (source) {
    case 'quick_capture':
    case 'hotkey_voice':
    case 'hotkey_screenshot':
    case 'hotkey':
      return 'hotkey';
    case 'mcp':
    case 'import':
    case 'ai':
      return source;
    case undefined:
      return actor === 'mcp' || actor === 'import' || actor === 'ai' ? actor : 'ui';
    default:
      return 'ui';
  }
}

/** Auto-processing allowed right now (preference on and the daily auto cap not reached). */
export function canAutoProcess(db: Db, now: Date): boolean {
  if (!getPreference(db, 'inbox.auto_process')) return false;
  const cap = getPreference(db, 'ai.daily_auto_cap');
  if (cap <= 0) return false;
  return countAutoRequestsToday(db, now) < cap;
}

export interface NewInboxItem {
  kind: (typeof INBOX_KINDS)[number];
  rawText?: string | null;
  attachmentPath?: string | null;
  mime?: string | null;
  sha256?: string | null;
  sizeBytes?: number | null;
  originalName?: string | null;
  previewPath?: string | null;
  durationMs?: number | null;
  source: DbSource;
  capturedAt?: string | undefined;
}

export interface CaptureOutput {
  id: string;
  kind: NewInboxItem['kind'];
  status: 'new';
  autoQueued: boolean;
}

/** Insert the inbox row (status new), index its text, and auto-queue processing (see header). */
export function createInboxItem(ctx: Ctx, item: NewInboxItem): CaptureOutput {
  // `capturedAt` (importer) is accepted for compatibility; the row keeps the recorder's created_at.
  const { capturedAt: _capturedAt, ...values } = item;
  const row = ctx.insert(inboxItems, { ...values, status: 'new' });
  const text = [item.rawText, item.originalName].filter(Boolean).join('\n');
  if (text) upsertFtsDoc(ctx.db, 'inbox_item', row.id, text);
  let autoQueued = false;
  if (canAutoProcess(ctx.db, ctx.now)) {
    ctx.enqueueJob(JOB_TYPE_PROCESS_INBOX, { inboxItemId: row.id, auto: true });
    autoQueued = true;
  }
  return { id: row.id, kind: row.kind, status: 'new', autoQueued };
}

export function requireText(text: string | undefined, max = 100_000): string {
  const t = String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\0/g, '')
    .trim();
  if (!t) throw new CommandError('validation_error', 'Nothing to capture', 'text');
  if (t.length > max) throw new CommandError('validation_error', `Text is over ${max} characters`, 'text');
  return t;
}
