/**
 * The narrow slice of Calendar v3 this module uses. The real implementation is `@googleapis/calendar`
 * (the Calendar-only build of `googleapis`); tests pass an in-memory fake.
 */
import { calendar, type calendar_v3 } from '@googleapis/calendar';
import type { OAuth2Client } from 'google-auth-library';

export type { calendar_v3 };

type Res<T> = Promise<{ data: T }>;

export interface CalendarApi {
  calendarList: {
    list(params: calendar_v3.Params$Resource$Calendarlist$List): Res<calendar_v3.Schema$CalendarList>;
  };
  calendars: {
    get(params: calendar_v3.Params$Resource$Calendars$Get): Res<calendar_v3.Schema$Calendar>;
    insert(params: calendar_v3.Params$Resource$Calendars$Insert): Res<calendar_v3.Schema$Calendar>;
  };
  events: {
    list(params: calendar_v3.Params$Resource$Events$List): Res<calendar_v3.Schema$Events>;
    insert(params: calendar_v3.Params$Resource$Events$Insert): Res<calendar_v3.Schema$Event>;
    update(params: calendar_v3.Params$Resource$Events$Update): Res<calendar_v3.Schema$Event>;
    delete(params: calendar_v3.Params$Resource$Events$Delete): Res<unknown>;
  };
}

export type CalendarApiFactory = (auth: OAuth2Client) => CalendarApi;

export interface CalendarApiFactoryOptions {
  /** Override https://www.googleapis.com/ (tests / proxies). */
  rootUrl?: string;
  /** gaxios retries for 5xx/429/network on idempotent methods. Default true. */
  retry?: boolean;
  timeoutMs?: number;
}

export function createCalendarApiFactory(o: CalendarApiFactoryOptions = {}): CalendarApiFactory {
  return (auth) => {
    const c = calendar({
      version: 'v3',
      auth,
      timeout: o.timeoutMs ?? 30_000,
      retry: o.retry ?? true,
      ...(o.rootUrl ? { rootUrl: o.rootUrl } : {}),
    });
    // Bind explicitly: googleapis methods are overloaded (callback / promise); we only use the promise form.
    return {
      calendarList: { list: (p) => c.calendarList.list(p) },
      calendars: { get: (p) => c.calendars.get(p), insert: (p) => c.calendars.insert(p) },
      events: {
        list: (p) => c.events.list(p),
        insert: (p) => c.events.insert(p),
        update: (p) => c.events.update(p),
        delete: (p) => c.events.delete(p),
      },
    };
  };
}

export const defaultCalendarApiFactory: CalendarApiFactory = createCalendarApiFactory();
