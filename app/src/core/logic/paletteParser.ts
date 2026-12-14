/**
 * ⌘K command palette — local parser (SPEC §12.1). Parses common phrasings into a command
 * name + input. Anything it is not sure about returns `{ fallback: 'ai' }` so the AI handles
 * it; it never guesses.
 *
 * Supported:
 *   add task <title> [duration] [p1–p4] [project] [date] [time]
 *     duration: 90m · 90 min · 1h · 1.5h · 1h30m · 2 hours
 *     date: today · tonight · tomorrow/tmr · mon…sun (next occurrence, never today; "next"/"this"/"on" optional)
 *           · 2026-12-20 · dec 20 · 20 dec
 *     time: 5pm · 5:30pm · 5 pm · 17:00 · noon   ("at"/"by"/"due" before date/time are dropped)
 *     project: any project name, case-insensitive, optionally prefixed by # (multi-word ok)
 *   start <task title | project name>       → start_session
 *   pause | stop  (optionally "timer"/"session")  → pause_session / stop_session
 *   plan today | plan tomorrow | plan my day | plan <weekday|date>  → propose_schedule
 *   log <n> [unit] [to|for|on <goal>]       → log_goal_progress
 *   capture <text>                          → capture_text
 */
import type { Goal, GoalIndicator, Id, IsoUtc, LocalDate, Project, Task, TimeZone, WallTime } from './types';
import { normalizeTitle } from './fingerprint';
import {
  addLocalDays,
  isActive,
  localDateOf,
  parseWallTime,
  toMs,
  weekdayOfLocalDate,
  zonedToUtc,
} from './time';

export interface PaletteContext {
  now: IsoUtc;
  timezone: TimeZone;
  projects: readonly Project[];
  tasks?: readonly Task[];
  goals?: readonly Goal[];
  indicators?: readonly GoalIndicator[];
  /** Due time used when only a date is given. Default "23:59". */
  defaultDueTime?: WallTime;
  /** Time used for "tonight" without a time. Default "21:00". */
  tonightTime?: WallTime;
}

export interface CreateTaskInput {
  title: string;
  project_id?: Id;
  estimate_min?: number;
  priority?: 1 | 2 | 3 | 4;
  due_at?: IsoUtc;
}

export type PaletteCommand =
  | { command: 'create_task'; input: CreateTaskInput }
  | { command: 'start_session'; input: { task_id: Id | null; project_id: Id | null } }
  | { command: 'pause_session'; input: Record<string, never> }
  | { command: 'stop_session'; input: Record<string, never> }
  | { command: 'propose_schedule'; input: { date: LocalDate } }
  | {
      command: 'log_goal_progress';
      input: { goal_id: Id; value_delta: number; note: string | null; indicator_id: Id | null };
    }
  | { command: 'capture_text'; input: { text: string } };

export type FallbackReason =
  'empty' | 'unrecognized' | 'ambiguous' | 'no_match' | 'unsupported_date' | 'incomplete';

export interface PaletteFallback {
  fallback: 'ai';
  reason: FallbackReason;
  text: string;
  /** For ambiguous matches: the candidate ids (tasks, projects or goals). */
  candidates?: Id[];
}

export type PaletteResult = PaletteCommand | PaletteFallback;

export function isFallback(r: PaletteResult): r is PaletteFallback {
  return 'fallback' in r;
}

const fb = (text: string, reason: FallbackReason, candidates?: Id[]): PaletteFallback =>
  candidates ? { fallback: 'ai', reason, text, candidates } : { fallback: 'ai', reason, text };

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const WEEKDAYS: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  weds: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};
const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};
/** Date phrases we recognise but do not resolve locally → AI. */
const UNSUPPORTED_DATE =
  /\b(midnight|next week|this week|next month|this weekend|weekend|end of (the )?(day|week|month)|eod|eow|eom|in \d+ (minutes?|hours?|days?|weeks?|months?)|day after tomorrow|someday|later today|tomorrow (morning|afternoon|evening|night)|(this|tomorrow) (morning|afternoon|evening))\b/i;

const DUR_UNIT = /^(m|min|mins|minute|minutes|h|hr|hrs|hour|hours)$/i;

function unitToMinutes(n: number, unit: string): number {
  return /^h/i.test(unit) ? n * 60 : n;
}

/** Parse a single duration token ("90m", "1.5h", "1h30m", "1h30"). */
function parseDurationToken(tok: string): number | null {
  let m = /^(\d+(?:\.\d+)?)(m|min|mins|minutes?|h|hr|hrs|hours?)$/i.exec(tok);
  if (m) return Math.round(unitToMinutes(Number(m[1]), m[2]!));
  m = /^(\d+)h(\d{1,2})(m|min)?$/i.exec(tok);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  return null;
}

/** Parse a time token, possibly consuming the next token ("5" "pm"). Returns minutes + tokens used. */
function parseTime(tok: string, next: string | undefined): { minutes: number; used: number } | null {
  const t = tok.toLowerCase();
  if (t === 'noon') return { minutes: 720, used: 1 };
  let m = /^(\d{1,2})(?::([0-5]\d))?(am|pm)$/.exec(t);
  let used = 1;
  if (!m && next && /^(am|pm)$/i.test(next) && /^\d{1,2}(:[0-5]\d)?$/.test(t)) {
    m = /^(\d{1,2})(?::([0-5]\d))?(am|pm)$/.exec(t + next.toLowerCase());
    used = 2;
  }
  if (m) {
    let h = Number(m[1]);
    const min = Number(m[2] ?? 0);
    if (h < 1 || h > 12) return null;
    if (m[3] === 'am' && h === 12) h = 0;
    if (m[3] === 'pm' && h !== 12) h += 12;
    return { minutes: h * 60 + min, used };
  }
  m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(t);
  if (m) return { minutes: Number(m[1]) * 60 + Number(m[2]), used: 1 };
  return null;
}

interface DateParse {
  date: LocalDate;
  used: number;
  tonight?: boolean;
  /** Looked like a date but is not a real one ("feb 30") → caller falls back to AI. */
  invalid?: boolean;
}

const FULL_WEEKDAYS = new Set(['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']);
const DATE_LEADS = new Set(['on', 'by', 'due', 'next', 'this', 'before', 'until']);

/**
 * Parse a date at tokens[i]. Abbreviated weekdays ("sat", "wed") only count when `allowShort`
 * (i.e. after on/by/due/next/this) so titles like "SAT exam prep" stay intact.
 */
function parseDate(tokens: string[], i: number, today: LocalDate, allowShort = false): DateParse | null {
  const t = tokens[i]!.toLowerCase();
  const n1 = tokens[i + 1]?.toLowerCase();
  if (t === 'today') return { date: today, used: 1 };
  if (t === 'tonight') return { date: today, used: 1, tonight: true };
  if (t === 'tomorrow' || t === 'tmr' || t === 'tmrw' || t === 'tomorow')
    return { date: addLocalDays(today, 1), used: 1 };
  if ((t === 'next' || t === 'this') && n1 && n1 in WEEKDAYS) {
    const d = parseDate(tokens, i + 1, today, true);
    return d ? { ...d, used: d.used + 1 } : null;
  }
  if (t in WEEKDAYS && (allowShort || FULL_WEEKDAYS.has(t))) {
    const target = WEEKDAYS[t]!;
    const wd = weekdayOfLocalDate(today);
    const delta = (target - wd + 7) % 7 || 7;
    return { date: addLocalDays(today, delta), used: 1 };
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(t))
    return validDate(t) ? { date: t, used: 1 } : { date: t, used: 1, invalid: true };
  // "dec 20" / "20 dec"
  const year = Number(today.slice(0, 4));
  const mk = (mo: number, d: number): LocalDate | null => {
    for (const y of [year, year + 1]) {
      const s = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      if (!validDate(s)) return null;
      if (s >= today) return s;
    }
    return null;
  };
  if (t in MONTHS && n1 && /^\d{1,2}(st|nd|rd|th)?$/.test(n1)) {
    const d = mk(MONTHS[t]!, parseInt(n1, 10));
    return d ? { date: d, used: 2 } : { date: today, used: 2, invalid: true };
  }
  if (/^\d{1,2}(st|nd|rd|th)?$/.test(t) && n1 && n1 in MONTHS) {
    const d = mk(MONTHS[n1]!, parseInt(t, 10));
    return d ? { date: d, used: 2 } : { date: today, used: 2, invalid: true };
  }
  return null;
}

function validDate(s: string): boolean {
  const [y, m, d] = s.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

interface ProjectHit {
  project: Project;
  index: number;
  length: number;
}

/** Find project-name mentions (whole words, case-insensitive, optional leading #). */
function findProjects(text: string, projects: readonly Project[]): ProjectHit[] {
  const hits: ProjectHit[] = [];
  const sorted = projects
    .filter((p) => isActive(p) && !p.archived)
    .slice()
    .sort((a, b) => b.name.length - a.name.length);
  for (const p of sorted) {
    const pattern = p.name.trim().split(/\s+/).map(escapeRe).join('\\s+');
    const re = new RegExp(`(^|\\s)(#?${pattern})(?=\\s|$|[.,;!?])`, 'gi');
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const index = m.index + m[1]!.length;
      const length = m[2]!.length;
      // Skip if inside a longer project's hit already recorded.
      if (hits.some((h) => index < h.index + h.length && h.index < index + length)) continue;
      hits.push({ project: p, index, length });
    }
  }
  return hits.sort((a, b) => a.index - b.index);
}

const CONNECTORS = new Set(['at', 'by', 'due', 'on', 'for', 'in', 'before', 'until', 'next', 'this']);

function parseAddTask(rest: string, ctx: PaletteContext, original: string): PaletteResult {
  if (!rest.trim()) return fb(original, 'incomplete');
  if (UNSUPPORTED_DATE.test(rest)) return fb(original, 'unsupported_date');

  let text = rest;
  let project_id: Id | undefined;
  const hits = findProjects(text, ctx.projects);
  const distinct = [...new Set(hits.map((h) => h.project.id))];
  if (distinct.length > 1) return fb(original, 'ambiguous', distinct);
  if (hits.length > 0) {
    const h = hits[hits.length - 1]!;
    project_id = h.project.id;
    text = `${text.slice(0, h.index)} ${text.slice(h.index + h.length)}`;
  }

  const tokens = text.split(/\s+/).filter(Boolean);
  const keep: string[] = [];
  let estimate: number | undefined;
  let priority: 1 | 2 | 3 | 4 | undefined;
  let date: DateParse | undefined;
  let time: number | undefined;
  const today = localDateOf(ctx.now, ctx.timezone);

  for (let i = 0; i < tokens.length;) {
    const tok = tokens[i]!;
    const next = tokens[i + 1];

    const d1 = parseDurationToken(tok);
    if (d1 != null) {
      if (estimate != null) return fb(original, 'ambiguous');
      estimate = d1;
      i += 1;
      continue;
    }
    if (/^\d+(\.\d+)?$/.test(tok) && next && DUR_UNIT.test(next)) {
      if (estimate != null) return fb(original, 'ambiguous');
      estimate = Math.round(unitToMinutes(Number(tok), next));
      i += 2;
      continue;
    }
    const pm = /^p([1-4])$/i.exec(tok);
    if (pm) {
      if (priority != null) return fb(original, 'ambiguous');
      priority = Number(pm[1]) as 1 | 2 | 3 | 4;
      i += 1;
      continue;
    }
    const prev = keep[keep.length - 1]?.toLowerCase();
    const dp = parseDate(tokens, i, today, prev !== undefined && DATE_LEADS.has(prev));
    if (dp) {
      if (dp.invalid) return fb(original, 'unsupported_date');
      if (date) return fb(original, 'ambiguous');
      date = dp;
      if (prev && CONNECTORS.has(prev)) keep.pop();
      i += dp.used;
      continue;
    }
    const tp = parseTime(tok, next);
    if (tp) {
      if (time != null) return fb(original, 'ambiguous');
      time = tp.minutes;
      const p2 = keep[keep.length - 1]?.toLowerCase();
      if (p2 && CONNECTORS.has(p2)) keep.pop();
      i += tp.used;
      continue;
    }
    keep.push(tok);
    i += 1;
  }

  // Drop connectors that only introduced a parsed date/time ("at 5pm", "by tomorrow") or the
  // project ("for Learning"): trailing connectors after removal.
  while (keep.length && CONNECTORS.has(keep[keep.length - 1]!.toLowerCase())) keep.pop();
  const title = keep
    .join(' ')
    .replace(/\s+([,.;!?])/g, '$1')
    .replace(/[\s,;:-]+$/, '')
    .trim();
  if (!title) return fb(original, 'incomplete');

  const input: CreateTaskInput = { title };
  if (project_id) input.project_id = project_id;
  if (estimate != null) {
    if (estimate <= 0) return fb(original, 'unrecognized');
    input.estimate_min = estimate;
  }
  if (priority != null) input.priority = priority;
  if (date || time != null) {
    let day = date?.date ?? today;
    let mins: number;
    if (time != null) mins = time;
    else if (date?.tonight) mins = parseWallTime(ctx.tonightTime ?? '21:00');
    else mins = parseWallTime(ctx.defaultDueTime ?? '23:59');
    let iso = zonedToUtc(day, mins, ctx.timezone, true)!;
    if (!date && toMs(iso) <= toMs(ctx.now)) {
      day = addLocalDays(day, 1);
      iso = zonedToUtc(day, mins, ctx.timezone, true)!;
    }
    input.due_at = iso;
  }
  return { command: 'create_task', input };
}

function matchByTitle<T extends { id: Id }>(
  query: string,
  items: readonly T[],
  titleOf: (t: T) => string,
): T[] {
  const q = normalizeTitle(query);
  if (!q) return [];
  const norm = items.map((it) => ({ it, t: normalizeTitle(titleOf(it)) }));
  const exact = norm.filter((x) => x.t === q);
  if (exact.length) return exact.map((x) => x.it);
  const contains = norm.filter((x) => x.t.startsWith(q) || x.t.includes(q));
  if (contains.length) return contains.map((x) => x.it);
  const qt = q.split(' ');
  const prefix = norm.filter((x) => {
    const tt = x.t.split(' ');
    return qt.every((w) => tt.some((tw) => tw.startsWith(w)));
  });
  return prefix.map((x) => x.it);
}

function parseStart(rest: string, ctx: PaletteContext, original: string): PaletteResult {
  const q = rest.replace(/^(working\s+on|work\s+on|timer\s+(for|on)|on|the)\s+/i, '').trim();
  if (!q) return fb(original, 'incomplete');
  const open = (ctx.tasks ?? []).filter((t) => isActive(t) && t.status !== 'done' && t.status !== 'dropped');
  const tasks = matchByTitle(q, open, (t) => t.title);
  if (tasks.length === 1)
    return { command: 'start_session', input: { task_id: tasks[0]!.id, project_id: tasks[0]!.project_id } };
  if (tasks.length > 1)
    return fb(
      original,
      'ambiguous',
      tasks.map((t) => t.id),
    );
  const projects = ctx.projects.filter(
    (p) => isActive(p) && !p.archived && normalizeTitle(p.name) === normalizeTitle(q),
  );
  if (projects.length === 1)
    return { command: 'start_session', input: { task_id: null, project_id: projects[0]!.id } };
  return fb(original, 'no_match');
}

function parsePlan(rest: string, ctx: PaletteContext, original: string): PaletteResult {
  const r = rest
    .trim()
    .toLowerCase()
    .replace(/[.!]+$/, '');
  const today = localDateOf(ctx.now, ctx.timezone);
  if (r === '' || r === 'my day' || r === 'today' || r === 'my day today' || r === 'the day') {
    return { command: 'propose_schedule', input: { date: today } };
  }
  const tokens = r.replace(/^(for|on)\s+/, '').split(/\s+/);
  const d = parseDate(tokens, 0, today, true);
  if (d && d.used === tokens.length && !d.tonight && !d.invalid)
    return { command: 'propose_schedule', input: { date: d.date } };
  return fb(original, UNSUPPORTED_DATE.test(r) ? 'unsupported_date' : 'unrecognized');
}

const singular = (s: string) =>
  s
    .toLowerCase()
    .replace(/(ies)$/, 'y')
    .replace(/s$/, '');

function parseLog(rest: string, ctx: PaletteContext, original: string): PaletteResult {
  const m = /^(\d+(?:\.\d+)?)\s*(.*)$/.exec(rest.trim());
  if (!m) return fb(original, 'unrecognized');
  const value = Number(m[1]);
  const tail = m[2]!.trim();
  // A duration ("log 2h on X", "log 90 min") is time tracking, not goal progress → AI.
  if (/^(m|min|mins|minutes?|h|hr|hrs|hours?)\b/i.test(tail)) return fb(original, 'unrecognized');
  if (value <= 0) return fb(original, 'unrecognized');

  let unit = tail;
  let goalQuery: string | null = null;
  const split = /^(.*?)(?:^|\s)(?:to|for|on|towards?)\s+(.+)$/i.exec(tail);
  if (split) {
    unit = split[1]!.trim();
    goalQuery = split[2]!.trim();
  }
  unit = unit.trim();

  const goals = (ctx.goals ?? []).filter((g) => isActive(g) && g.status === 'active');
  const indicators = (ctx.indicators ?? []).filter(isActive);
  let goal: Goal | undefined;
  if (goalQuery) {
    const hits = matchByTitle(goalQuery, goals, (g) => g.title);
    if (hits.length > 1)
      return fb(
        original,
        'ambiguous',
        hits.map((g) => g.id),
      );
    goal = hits[0];
    if (!goal) {
      // Allow the goal's project name ("to Side project") when that project has exactly one active goal.
      const proj = ctx.projects.find(
        (p) => isActive(p) && normalizeTitle(p.name) === normalizeTitle(goalQuery!),
      );
      const pg = proj ? goals.filter((g) => g.project_id === proj.id) : [];
      if (pg.length === 1) goal = pg[0];
      else if (pg.length > 1)
        return fb(
          original,
          'ambiguous',
          pg.map((g) => g.id),
        );
    }
    if (!goal) return fb(original, 'no_match');
  }

  let indicator: GoalIndicator | undefined;
  if (unit) {
    const pool = indicators.filter((x) =>
      goal ? x.goal_id === goal.id : goals.some((g) => g.id === x.goal_id),
    );
    const byName = pool.filter((x) => singular(x.name) === singular(unit));
    if (byName.length > 1 && !goal)
      return fb(
        original,
        'ambiguous',
        byName.map((x) => x.goal_id),
      );
    indicator = byName[0];
    if (!goal && indicator) goal = goals.find((g) => g.id === indicator!.goal_id);
  }
  if (!goal) return fb(original, unit ? 'no_match' : 'incomplete');

  return {
    command: 'log_goal_progress',
    input: { goal_id: goal.id, value_delta: value, note: unit || null, indicator_id: indicator?.id ?? null },
  };
}

/** Parse palette text. Pure; `ctx.now` and `ctx.timezone` resolve relative dates. */
export function parsePalette(raw: string, ctx: PaletteContext): PaletteResult {
  const original = raw;
  const text = raw.trim().replace(/\s+/g, ' ');
  if (!text) return fb(original, 'empty');
  const lower = text.toLowerCase();

  let m = /^(?:(?:add|new|create)\s+(?:a\s+)?task|task:|todo:)\s*:?\s*(.*)$/i.exec(text);
  if (m) return parseAddTask(m[1]!, ctx, original);

  if (/^(pause|pause (the )?(timer|session))[.!]?$/.test(lower))
    return { command: 'pause_session', input: {} };
  if (/^(stop|stop (the )?(timer|session))[.!]?$/.test(lower)) return { command: 'stop_session', input: {} };

  m = /^start\s+(.+)$/i.exec(text);
  if (m) return parseStart(m[1]!, ctx, original);
  if (lower === 'start') return fb(original, 'incomplete');

  m = /^plan(?:\s+(.*))?$/i.exec(text);
  if (m) return parsePlan(m[1] ?? '', ctx, original);

  m = /^log\s+(.+)$/i.exec(text);
  if (m) return parseLog(m[1]!, ctx, original);

  m = /^capture\s*:?\s+([\s\S]+)$/i.exec(raw.trim());
  if (m) {
    const body = m[1]!.trim();
    return body ? { command: 'capture_text', input: { text: body } } : fb(original, 'incomplete');
  }
  if (lower === 'capture') return fb(original, 'incomplete');

  return fb(original, 'unrecognized');
}
