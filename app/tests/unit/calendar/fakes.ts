/** In-memory fakes: a small Google Calendar v3 simulator plus repositories and deps. */
import type { calendar_v3 } from '@googleapis/calendar';
import type { CalendarApi } from '@core/calendar/api.js';
import type {
  BlockRepository,
  CalendarLink,
  CalendarLinksRepository,
  Clock,
  ImportedBlock,
  Logger,
  PublishableBlock,
  SecretStore,
} from '@core/calendar/types.js';

export function httpError(status: number, data?: unknown): Error {
  return Object.assign(new Error(`HTTP ${status}`), { status, response: { status, data: data ?? {} } });
}

type Ev = calendar_v3.Schema$Event & { _seq: number };

interface FakeCal {
  id: string;
  summary: string;
  appCreated: boolean;
  events: Map<string, Ev>;
}

export class FakeGoogle implements CalendarApi {
  cals = new Map<string, FakeCal>();
  private seq = 0;
  private tokens = new Map<string, { calendarId: string; seq: number }>();
  expiredTokens = new Set<string>();
  /** Errors thrown by the next API calls, in order. */
  failQueue: Error[] = [];
  /** Throw on the N-th events.list call (1-based) from now. */
  failListOnCall: { n: number; error: Error } | null = null;
  calls: string[] = [];
  private nextCalId = 1;
  private listCount = 0;

  addCalendar(id: string, summary = id): void {
    this.cals.set(id, { id, summary, appCreated: false, events: new Map() });
  }

  /** Add or modify an event as if done in Google Calendar UI. */
  put(calendarId: string, ev: calendar_v3.Schema$Event): void {
    const cal = this.cal(calendarId);
    const prev = cal.events.get(ev.id!);
    cal.events.set(ev.id!, {
      ...prev,
      status: 'confirmed',
      ...ev,
      updated: new Date().toISOString(),
      _seq: ++this.seq,
    });
  }

  cancel(calendarId: string, id: string): void {
    const cal = this.cal(calendarId);
    const prev = cal.events.get(id);
    cal.events.set(id, {
      id,
      ...(prev?.recurringEventId ? { recurringEventId: prev.recurringEventId } : {}),
      status: 'cancelled',
      _seq: ++this.seq,
    });
  }

  liveEvents(calendarId: string): Ev[] {
    return [...this.cal(calendarId).events.values()].filter((e) => e.status !== 'cancelled');
  }

  private cal(id: string): FakeCal {
    const c = this.cals.get(id);
    if (!c)
      throw httpError(404, { error: { code: 404, message: 'Not Found', errors: [{ reason: 'notFound' }] } });
    return c;
  }

  private maybeFail(name: string): void {
    this.calls.push(name);
    const e = this.failQueue.shift();
    if (e) throw e;
  }

  private static clean(e: Ev): calendar_v3.Schema$Event {
    const { _seq, ...rest } = e;
    void _seq;
    return structuredClone(rest);
  }

  calendarList = {
    list: async (p: calendar_v3.Params$Resource$Calendarlist$List) => {
      this.maybeFail('calendarList.list');
      const all = [...this.cals.values()].map((c, i) => ({
        id: c.id,
        summary: c.summary,
        primary: i === 0,
        accessRole: 'owner',
      }));
      return this.page(all, p.maxResults ?? 100, p.pageToken ?? undefined, {});
    },
  };

  calendars = {
    get: async (p: calendar_v3.Params$Resource$Calendars$Get) => {
      this.maybeFail('calendars.get');
      const c = this.cal(p.calendarId!);
      return { data: { id: c.id, summary: c.summary } };
    },
    insert: async (p: calendar_v3.Params$Resource$Calendars$Insert) => {
      this.maybeFail('calendars.insert');
      const id = `app${this.nextCalId++}@group.calendar.google.com`;
      this.cals.set(id, { id, summary: p.requestBody?.summary ?? '', appCreated: true, events: new Map() });
      return { data: { id, summary: p.requestBody?.summary ?? null } };
    },
  };

  private page<T>(items: T[], size: number, pageToken: string | undefined, last: Record<string, unknown>) {
    const offset = pageToken ? Number(pageToken) : 0;
    const slice = items.slice(offset, offset + size);
    const more = offset + size < items.length;
    return { data: { items: slice, ...(more ? { nextPageToken: String(offset + size) } : last) } };
  }

  private newToken(calendarId: string): string {
    const t = `tok-${calendarId}-${this.seq}-${Math.random().toString(36).slice(2, 8)}`;
    this.tokens.set(t, { calendarId, seq: this.seq });
    return t;
  }

  events = {
    list: async (p: calendar_v3.Params$Resource$Events$List) => {
      this.maybeFail('events.list');
      this.listCount++;
      if (this.failListOnCall && this.listCount === this.failListOnCall.n) {
        const e = this.failListOnCall.error;
        this.failListOnCall = null;
        throw e;
      }
      const cal = this.cal(p.calendarId!);
      const size = p.maxResults ?? 250;
      let items: Ev[];
      if (p.syncToken) {
        if (p.timeMin || p.timeMax) throw httpError(400, { error: { message: 'syncToken with timeMin' } });
        const tok = this.tokens.get(p.syncToken);
        if (!tok || this.expiredTokens.has(p.syncToken)) {
          throw httpError(410, { error: { code: 410, errors: [{ reason: 'fullSyncRequired' }] } });
        }
        items = [...cal.events.values()].filter((e) => e._seq > tok.seq);
      } else {
        items = [...cal.events.values()].filter((e) => e.status !== 'cancelled' || p.showDeleted);
        if (p.timeMin || p.timeMax) {
          const min = p.timeMin ? Date.parse(p.timeMin) : -Infinity;
          const max = p.timeMax ? Date.parse(p.timeMax) : Infinity;
          items = items.filter((e) => {
            const s = Date.parse(e.start?.dateTime ?? `${e.start?.date}T00:00:00Z`);
            const en = Date.parse(e.end?.dateTime ?? `${e.end?.date}T00:00:00Z`);
            return s < max && en > min;
          });
        }
        for (const f of p.privateExtendedProperty ?? []) {
          const [k, v] = f.split('=');
          items = items.filter((e) => e.extendedProperties?.private?.[k!] === v);
        }
      }
      items.sort((a, b) => a._seq - b._seq);
      // Tokens are minted at the time of the final page (like Google).
      const offset = p.pageToken ? Number(p.pageToken) : 0;
      const more = offset + size < items.length;
      const res = this.page(items.map(FakeGoogle.clean), size, p.pageToken ?? undefined, {});
      if (!more) (res.data as Record<string, unknown>).nextSyncToken = this.newToken(cal.id);
      return res as { data: calendar_v3.Schema$Events };
    },
    insert: async (p: calendar_v3.Params$Resource$Events$Insert) => {
      this.maybeFail('events.insert');
      const cal = this.cal(p.calendarId!);
      if (!cal.appCreated)
        throw httpError(403, { error: { errors: [{ reason: 'insufficientPermissions' }] } });
      const body = p.requestBody!;
      if (body.id && cal.events.has(body.id)) {
        throw httpError(409, { error: { code: 409, errors: [{ reason: 'duplicate' }] } });
      }
      const id = body.id ?? `gen${++this.seq}`;
      cal.events.set(id, { ...structuredClone(body), id, status: 'confirmed', _seq: ++this.seq });
      return { data: { ...body, id } };
    },
    update: async (p: calendar_v3.Params$Resource$Events$Update) => {
      this.maybeFail('events.update');
      const cal = this.cal(p.calendarId!);
      if (!cal.events.has(p.eventId!)) throw httpError(404);
      const body = p.requestBody!;
      cal.events.set(p.eventId!, {
        ...structuredClone(body),
        id: p.eventId!,
        status: body.status ?? 'confirmed',
        _seq: ++this.seq,
      });
      return { data: { ...body, id: p.eventId! } };
    },
    delete: async (p: calendar_v3.Params$Resource$Events$Delete) => {
      this.maybeFail('events.delete');
      const cal = this.cal(p.calendarId!);
      const ev = cal.events.get(p.eventId!);
      if (!ev) throw httpError(404);
      if (ev.status === 'cancelled') throw httpError(410);
      this.cancel(cal.id, p.eventId!);
      return { data: '' };
    },
  };

  writes(): string[] {
    return this.calls.filter((c) => /insert|update|delete/.test(c));
  }
}

export class MemoryBlocks implements BlockRepository {
  google = new Map<string, ImportedBlock>(); // key calendarId|eventId
  local = new Map<string, PublishableBlock>();
  externalIds = new Map<string, string | null>();

  private k(c: string, e: string) {
    return `${c}|${e}`;
  }
  upsertGoogleBlock(b: ImportedBlock) {
    this.google.set(this.k(b.calendarId, b.eventId), { ...b });
  }
  deleteGoogleBlock(c: string, e: string) {
    this.google.delete(this.k(c, e));
  }
  listGoogleEventIds(c: string) {
    return [...this.google.values()].filter((b) => b.calendarId === c).map((b) => b.eventId);
  }
  listPublishableBlocks() {
    return [...this.local.values()].map((b) => ({
      ...b,
      externalEventId: this.externalIds.get(b.id) ?? null,
    }));
  }
  setExternalEventId(id: string, ev: string | null) {
    this.externalIds.set(id, ev);
  }
  blocksFor(c: string): ImportedBlock[] {
    return [...this.google.values()]
      .filter((b) => b.calendarId === c)
      .sort((a, b) => a.startAt.localeCompare(b.startAt));
  }
}

export class MemoryLinks implements CalendarLinksRepository {
  rows = new Map<string, CalendarLink>();
  list() {
    return [...this.rows.values()].map((r) => ({ ...r }));
  }
  get(id: string) {
    const r = this.rows.get(id);
    return r ? { ...r } : null;
  }
  upsert(l: CalendarLink) {
    this.rows.set(l.calendarId, { ...l });
  }
  remove(id: string) {
    this.rows.delete(id);
  }
}

export class MemorySecrets implements SecretStore {
  m = new Map<string, string>();
  get(k: string) {
    return this.m.get(k) ?? null;
  }
  set(k: string, v: string) {
    this.m.set(k, v);
  }
  delete(k: string) {
    this.m.delete(k);
  }
}

export class FakeClock implements Clock {
  constructor(public t: Date) {}
  now() {
    return new Date(this.t);
  }
  advance(ms: number) {
    this.t = new Date(this.t.getTime() + ms);
  }
}

export const silentLogger: Logger = { debug() {}, info() {}, warn() {}, error() {} };

export function readLink(calendarId: string): CalendarLink {
  return {
    provider: 'google',
    calendarId,
    role: 'read',
    summary: null,
    syncToken: null,
    lastSyncedAt: null,
    windowStart: null,
    windowEnd: null,
  };
}

export const timed = (
  id: string,
  start: string,
  end: string,
  extra: calendar_v3.Schema$Event = {},
): calendar_v3.Schema$Event => ({
  id,
  summary: `Event ${id}`,
  start: { dateTime: start },
  end: { dateTime: end },
  ...extra,
});
