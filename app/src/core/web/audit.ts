import { desc } from 'drizzle-orm';
import type { Db } from '../db/client';
import { newId } from '../db/ids';
import { webAudit, type WebAuditRow } from '../db/tables/web';

export interface WebAuditEntry {
  event: string;
  ok: boolean;
  command?: string | null;
  detail?: string | null;
  batchId?: string | null;
  sessionId?: string | null;
  passkeyId?: string | null;
  ip?: string | null;
  email?: string | null;
}

/** Web audit log (sign-ins, pairing, denials, mutating commands). Infrastructure table, written directly. */
export class WebAuditLog {
  constructor(
    private readonly db: Db,
    private readonly now: () => Date = () => new Date(),
  ) {}

  write(e: WebAuditEntry): void {
    const iso = this.now().toISOString();
    try {
      this.db
        .insert(webAudit)
        .values({
          id: newId(),
          createdAt: iso,
          updatedAt: iso,
          deletedAt: null,
          at: iso,
          event: e.event,
          ok: e.ok,
          command: e.command ?? null,
          detail: e.detail?.slice(0, 500) ?? null,
          batchId: e.batchId ?? null,
          sessionId: e.sessionId ?? null,
          passkeyId: e.passkeyId ?? null,
          ip: e.ip ?? null,
          email: e.email ?? null,
        })
        .run();
    } catch (err) {
      console.error('[web] audit write failed', err);
    }
  }

  list(limit = 50): WebAuditRow[] {
    return this.db.select().from(webAudit).orderBy(desc(webAudit.at), desc(webAudit.id)).limit(limit).all();
  }
}
