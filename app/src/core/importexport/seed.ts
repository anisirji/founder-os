/**
 * The first-run seed (DECISIONS §21): a plan file (`*.anios.json`: projects, goals, tasks, blocks), `templates.json`
 * (weekday templates + weekly project map, DECISIONS §19) and `parked.md` (the "Not now" list and suggested project
 * statuses, DECISIONS §16).
 *
 * Two sources, first match wins:
 * 1. **Your own seed** in `<userData>/seed/` (e.g. `~/Library/Application Support/FounderOS/seed/`). It counts when the
 *    folder holds a plan file: `plan.anios.json`, `owner-plan.anios.json`, or else the first `*.anios.json`.
 *    `templates.json`, `parked.md` and `profile.json` (`{ "name": "…" }`) next to it are optional; a missing
 *    file means "nothing of that kind" (the bundled example is never mixed in). Used verbatim.
 * 2. **The bundled example** in ./seed/ (a fictional person, "Alex"). Its dates are moved by whole weeks to the
 *    current week and its timezone is replaced by the app's `work.timezone`, so the example week is always "now".
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { formatInTimeZone } from 'date-fns-tz';
import examplePlan from './seed/example-plan.anios.json';
import templatesFile from './seed/templates.json';
import parkedMd from './seed/parked.md?raw';

export const WEEKDAYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const;

export interface SeedTemplateBlock {
  start: string;
  end: string;
  title: string;
  project: string | null;
  kind: 'fixed' | 'flexible' | 'break' | 'meeting';
  focus_project_slot: boolean;
}

export interface SeedTemplates {
  career_share: { mon_sat_work_minutes: number; career_minutes: number; share: number };
  day_templates: Array<{ weekday: (typeof WEEKDAYS)[number]; name: string; blocks: SeedTemplateBlock[] }>;
  project_map: Array<{ weekday: (typeof WEEKDAYS)[number]; project: string | null; label?: string }>;
}

export interface ParkedItem {
  title: string;
  /** project name, or null ("none …") */
  project: string | null;
  group: 'queued' | 'frozen';
  note: string | null;
}

export interface SeedProjectStatus {
  project: string;
  status: 'active' | 'queued' | 'frozen';
}

export interface SeedProject {
  name: string;
  area: 'career' | 'business';
  color: string;
}

export interface SeedBundle {
  source: 'owner' | 'example';
  /** the owner seed folder, null for the bundled example */
  dir: string | null;
  /** plan file text, handed to preview_import / apply_import as-is */
  planText: string;
  planFileName: string;
  templates: SeedTemplates;
  parked: { items: ParkedItem[]; statuses: SeedProjectStatus[] };
  /** `profile.json` name (owner seed only), else null */
  profileName: string | null;
}

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());

/** Parse the markdown tables of parked.md (sections "Queued", "Frozen", "Suggested project statuses"). */
export function parseParked(md: string): { items: ParkedItem[]; statuses: SeedProjectStatus[] } {
  const items: ParkedItem[] = [];
  const statuses: SeedProjectStatus[] = [];
  let section = '';
  for (const line of md.split('\n')) {
    const h = /^##\s+(.*)$/.exec(line);
    if (h) {
      section = h[1]!.toLowerCase();
      continue;
    }
    if (!line.trim().startsWith('|') || /^\|\s*-/.test(line.trim())) continue;
    const c = cells(line);
    if (c[0] === 'Item' || c[0] === 'Project') continue;
    if (section.startsWith('queued') || section.startsWith('frozen')) {
      const project = c[1] && !/^none\b/i.test(c[1]) ? c[1] : null;
      items.push({
        title: c[0]!.replace(/^"|"$/g, ''),
        project,
        group: section.startsWith('queued') ? 'queued' : 'frozen',
        note: c[2] || null,
      });
    } else if (section.startsWith('suggested project statuses')) {
      const status = /^(active|queued|frozen)/.exec(c[1] ?? '')?.[1] as
        SeedProjectStatus['status'] | undefined;
      if (c[0] && status) statuses.push({ project: c[0], status });
    }
  }
  return { items, statuses };
}

/** The bundled example (unshifted), for tests and docs. */
export const EXAMPLE_PLAN: unknown = examplePlan;
export const EXAMPLE_PLAN_IMPORT_ID = (examplePlan as { import_id: string }).import_id;
export const EXAMPLE_TEMPLATES = templatesFile as unknown as SeedTemplates;
export const EXAMPLE_PARKED = parseParked(parkedMd);
/** Monday of the example week; the example's dates are written relative to it. */
export const EXAMPLE_ANCHOR_MONDAY = '2026-12-14';

const EMPTY_TEMPLATES: SeedTemplates = {
  career_share: { mon_sat_work_minutes: 0, career_minutes: 0, share: 0 },
  day_templates: [],
  project_map: [],
};

const DATE_FIELDS = new Set([
  'due_at',
  'start_at',
  'end_at',
  'deadline',
  'completed_at',
  'period_start',
  'period_end',
  'at',
]);

const addDays = (ymd: string, days: number) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** Monday (YYYY-MM-DD) of the week containing `now` in `timeZone`. */
export function mondayOf(now: Date, timeZone: string): string {
  const ymd = formatInTimeZone(now, timeZone, 'yyyy-MM-dd');
  const isoDow = Number(formatInTimeZone(now, timeZone, 'i')); // 1 = Monday … 7 = Sunday
  return addDays(ymd, 1 - isoDow);
}

/**
 * Move every date in a plan by whole weeks so `anchorMonday` lands on the Monday of `now`'s week, and set the file
 * timezone. Weekdays and local times are kept.
 */
export function shiftPlan(plan: unknown, o: { anchorMonday: string; now: Date; timeZone: string }): unknown {
  const target = mondayOf(o.now, o.timeZone);
  const days = Math.round(
    (Date.parse(`${target}T00:00:00Z`) - Date.parse(`${o.anchorMonday}T00:00:00Z`)) / 86_400_000,
  );
  const walk = (v: unknown, key?: string): unknown => {
    if (typeof v === 'string' && key && DATE_FIELDS.has(key) && /^\d{4}-\d{2}-\d{2}/.test(v))
      return addDays(v.slice(0, 10), days) + v.slice(10);
    if (Array.isArray(v)) return v.map((x) => walk(x));
    if (v && typeof v === 'object')
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    return v;
  };
  const out = walk(plan) as Record<string, unknown>;
  return { ...out, timezone: o.timeZone };
}

const PLAN_NAMES = ['plan.anios.json', 'owner-plan.anios.json'];

/** `<userData>/seed`, or null without a userData folder. */
export function ownerSeedDir(userData: string | null | undefined): string | null {
  return userData ? join(userData, 'seed') : null;
}

/** The owner seed in `dir`, or null when there is no plan file there. Never throws on a missing folder. */
export function readOwnerSeed(dir: string | null | undefined): SeedBundle | null {
  if (!dir || !existsSync(dir)) return null;
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return null;
  }
  const planFileName =
    PLAN_NAMES.find((n) => names.includes(n)) ?? names.filter((n) => n.endsWith('.anios.json')).sort()[0];
  if (!planFileName) return null;
  const read = (n: string) => (names.includes(n) ? readFileSync(join(dir, n), 'utf8') : null);
  const templatesText = read('templates.json');
  const parkedText = read('parked.md');
  const profileText = read('profile.json');
  let templates = EMPTY_TEMPLATES;
  if (templatesText) {
    try {
      templates = { ...EMPTY_TEMPLATES, ...(JSON.parse(templatesText) as Partial<SeedTemplates>) };
    } catch {
      templates = EMPTY_TEMPLATES;
    }
  }
  let profileName: string | null = null;
  if (profileText) {
    try {
      const n = (JSON.parse(profileText) as { name?: unknown }).name;
      profileName = typeof n === 'string' && n.trim() ? n.trim().slice(0, 60) : null;
    } catch {
      profileName = null;
    }
  }
  return {
    source: 'owner',
    dir,
    planText: read(planFileName)!,
    planFileName,
    templates,
    parked: parkedText ? parseParked(parkedText) : { items: [], statuses: [] },
    profileName,
  };
}

/** The seed to offer: the owner seed in `<userData>/seed/` when present, else the bundled example for `now`. */
export function loadSeed(o: { userData?: string | null; now: Date; timeZone: string }): SeedBundle {
  const owner = readOwnerSeed(ownerSeedDir(o.userData));
  if (owner) return owner;
  return {
    source: 'example',
    dir: null,
    planText: JSON.stringify(
      shiftPlan(EXAMPLE_PLAN, { anchorMonday: EXAMPLE_ANCHOR_MONDAY, now: o.now, timeZone: o.timeZone }),
    ),
    planFileName: 'example-plan.anios.json',
    templates: EXAMPLE_TEMPLATES,
    parked: EXAMPLE_PARKED,
    profileName: null,
  };
}

/** `create_project` operations of a plan file (name, area, colour), in file order; [] when unreadable. */
export function planProjects(planText: string): SeedProject[] {
  try {
    const ops = (JSON.parse(planText) as { operations?: unknown[] }).operations ?? [];
    return ops.flatMap((op) => {
      const o = op as { op?: string; data?: { name?: unknown; area?: unknown; color?: unknown } };
      if (o.op !== 'create_project' || typeof o.data?.name !== 'string') return [];
      const p: SeedProject = {
        name: o.data.name,
        area: o.data.area === 'career' ? 'career' : 'business',
        color: typeof o.data.color === 'string' ? o.data.color : '#8A8A8A',
      };
      return [p];
    });
  } catch {
    return [];
  }
}
