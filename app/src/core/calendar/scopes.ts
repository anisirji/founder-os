/**
 * Minimal Calendar scopes (checked against https://developers.google.com/workspace/calendar/api/auth, Dec 2026):
 *
 * - calendar.calendarlist.readonly: list the calendars the owner is subscribed to (for the selection UI).
 * - calendar.events.readonly: read events of the selected calendars (incremental sync). Cannot write anything.
 * - calendar.app.created: create secondary calendars and fully manage events ONLY on calendars this app created.
 *   Used for the dedicated "Founder OS" publish calendar. It cannot touch the owner's other calendars.
 *
 * Together these replace the broad `calendar.readonly` + `calendar.events` pair (which would grant write access to
 * every calendar the owner can edit).
 */
export const GOOGLE_SCOPES = {
  calendarListRead: 'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  eventsRead: 'https://www.googleapis.com/auth/calendar.events.readonly',
  appCreated: 'https://www.googleapis.com/auth/calendar.app.created',
} as const;

export const REQUIRED_SCOPES: readonly string[] = [
  GOOGLE_SCOPES.calendarListRead,
  GOOGLE_SCOPES.eventsRead,
  GOOGLE_SCOPES.appCreated,
];
