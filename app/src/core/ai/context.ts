/**
 * Compact context for AI requests (SPEC §6.3). Only current state: preferences, active goals,
 * today's plan, the running session. History is retrieved by tools (search_history,
 * get_time_report), never dumped here.
 */

export interface CtxProject {
  id: string;
  name: string;
  area: 'career' | 'business';
}

export interface CtxPreference {
  key: string;
  value: unknown;
}

export interface CtxGoal {
  id: string;
  title: string;
  project?: string | null;
  kind: 'binary' | 'numeric';
  target_value?: number | null;
  current_value?: number | null;
  unit?: string | null;
  deadline?: string | null;
  weekly_commit_minutes?: number | null;
  /** Recorded minutes this week (computed by code). */
  effort_this_week_min?: number | null;
}

export interface CtxBlock {
  id: string;
  title: string;
  project?: string | null;
  task_id?: string | null;
  start_at: string;
  end_at: string;
  kind: 'fixed' | 'flexible' | 'break' | 'meeting';
  protected?: boolean;
}

export interface CtxSession {
  id: string;
  task_id?: string | null;
  task_title?: string | null;
  project?: string | null;
  started_at: string;
  state: 'running' | 'paused';
  elapsed_min: number;
}

export interface ContextFetchers {
  now: () => Date;
  /** IANA timezone, e.g. 'Asia/Kolkata'. */
  timezone: () => string | Promise<string>;
  getProjects: () => CtxProject[] | Promise<CtxProject[]>;
  /** Accepted preferences only. */
  getPreferences: () => CtxPreference[] | Promise<CtxPreference[]>;
  getActiveGoals: () => CtxGoal[] | Promise<CtxGoal[]>;
  getTodayPlan: () => CtxBlock[] | Promise<CtxBlock[]>;
  getCurrentSession: () => CtxSession | null | Promise<CtxSession | null>;
  /** Optional: working hours summary string, e.g. "Mon-Sat 09:00-19:00". */
  getWorkingHours?: () => string | Promise<string>;
  /** Optional: what the user wants to be called (`profile.name`); empty = not set. */
  getUserName?: () => string | Promise<string>;
}

export interface ContextLimits {
  goals?: number;
  blocks?: number;
  preferences?: number;
  /** Max chars for any single string value. */
  textChars?: number;
}

export type ContextSection = 'projects' | 'preferences' | 'goals' | 'plan' | 'session';

export interface BuiltContext {
  text: string;
  /** For tests / debugging. */
  sections: ContextSection[];
  projectNames: string[];
  timezone: string;
  nowIso: string;
}

function clip(s: string | null | undefined, n: number): string {
  if (!s) return '';
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

/** Local wall-clock with offset, e.g. "2026-12-14T10:05:00+05:30 (Mon)". */
export function formatLocal(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
    timeZoneName: 'longOffset',
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const off = get('timeZoneName').replace('GMT', '') || '+00:00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}${off} (${get('weekday')})`;
}

function hhmm(iso: string, timeZone: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(d);
}

export type ContextBuilder = (opts?: { sections?: ContextSection[] }) => Promise<BuiltContext>;

export function createContextBuilder(f: ContextFetchers, limits: ContextLimits = {}): ContextBuilder {
  const L = {
    goals: limits.goals ?? 10,
    blocks: limits.blocks ?? 30,
    preferences: limits.preferences ?? 20,
    text: limits.textChars ?? 160,
  };

  return async function build(opts = {}) {
    const want = new Set<ContextSection>(
      opts.sections ?? ['projects', 'preferences', 'goals', 'plan', 'session'],
    );
    const now = f.now();
    const [tz, projects, prefs, goals, plan, session, hours] = await Promise.all([
      f.timezone(),
      want.has('projects') ? f.getProjects() : Promise.resolve([] as CtxProject[]),
      want.has('preferences') ? f.getPreferences() : Promise.resolve([] as CtxPreference[]),
      want.has('goals') ? f.getActiveGoals() : Promise.resolve([] as CtxGoal[]),
      want.has('plan') ? f.getTodayPlan() : Promise.resolve([] as CtxBlock[]),
      want.has('session') ? f.getCurrentSession() : Promise.resolve(null),
      f.getWorkingHours ? f.getWorkingHours() : Promise.resolve(''),
    ]);
    const userName = f.getUserName ? (await f.getUserName()).trim() : '';

    const lines: string[] = ['<context>', `now: ${formatLocal(now, tz)}`, `timezone: ${tz}`];
    if (userName) lines.push(`user_name: ${clip(userName, 60)}`);
    if (hours) lines.push(`working_hours: ${clip(hours, L.text)}`);
    const sections: ContextSection[] = [];

    if (want.has('projects')) {
      sections.push('projects');
      lines.push(`projects: ${projects.map((p) => `${p.name} [${p.area}]`).join('; ') || '(none)'}`);
    }
    if (want.has('preferences')) {
      sections.push('preferences');
      const ps = prefs.slice(0, L.preferences);
      lines.push('preferences:');
      if (ps.length === 0) lines.push('  (none)');
      for (const p of ps) lines.push(`  - ${p.key}: ${clip(JSON.stringify(p.value), L.text)}`);
    }
    if (want.has('goals')) {
      sections.push('goals');
      const gs = goals.slice(0, L.goals);
      lines.push(
        `active_goals${goals.length > gs.length ? ` (showing ${gs.length} of ${goals.length})` : ''}:`,
      );
      if (gs.length === 0) lines.push('  (none)');
      for (const g of gs) {
        const bits = [`id=${g.id}`, `"${clip(g.title, L.text)}"`];
        if (g.project) bits.push(`project=${g.project}`);
        if (g.kind === 'numeric')
          bits.push(`progress=${g.current_value ?? 0}/${g.target_value ?? '?'}${g.unit ? ` ${g.unit}` : ''}`);
        else bits.push('kind=binary');
        if (g.deadline) bits.push(`deadline=${g.deadline}`);
        if (g.weekly_commit_minutes != null) {
          bits.push(
            `weekly_commit=${g.weekly_commit_minutes}m${g.effort_this_week_min != null ? ` (done ${g.effort_this_week_min}m)` : ''}`,
          );
        }
        lines.push(`  - ${bits.join(' ')}`);
      }
    }
    if (want.has('plan')) {
      sections.push('plan');
      const sorted = [...plan].sort((a, b) => a.start_at.localeCompare(b.start_at));
      const bs = sorted.slice(0, L.blocks);
      lines.push(
        `today_plan${sorted.length > bs.length ? ` (showing ${bs.length} of ${sorted.length})` : ''}:`,
      );
      if (bs.length === 0) lines.push('  (empty)');
      for (const b of bs) {
        const lock = b.kind === 'fixed' || b.kind === 'meeting' || b.protected ? ' locked' : '';
        lines.push(
          `  - ${hhmm(b.start_at, tz)}-${hhmm(b.end_at, tz)} id=${b.id} [${b.kind}${lock}] "${clip(b.title, L.text)}"${b.project ? ` project=${b.project}` : ''}${b.task_id ? ` task=${b.task_id}` : ''}`,
        );
      }
    }
    if (want.has('session')) {
      sections.push('session');
      if (!session) lines.push('current_session: none');
      else
        lines.push(
          `current_session: ${session.state} ${session.elapsed_min}m on "${clip(session.task_title ?? '(no task)', L.text)}"${session.project ? ` project=${session.project}` : ''}${session.task_id ? ` task=${session.task_id}` : ''} since ${hhmm(session.started_at, tz)}`,
        );
    }
    lines.push('</context>');
    return {
      text: lines.join('\n'),
      sections,
      projectNames: projects.map((p) => p.name),
      timezone: tz,
      nowIso: now.toISOString(),
    };
  };
}
