/**
 * Fictional demo data for "Alex", built relative to the visitor's clock (and time zone) every time a fresh demo
 * starts. Everything goes through the real commands (mostly one `.anios.json` import, the app's own interchange
 * format) as actor `system`, so ⌘Z never undoes the demo itself, only what the visitor does.
 *
 * No real people, companies, emails or hosts: projects Career / Side project / Client work / Learning / Personal,
 * companies Northwind, Globex, Initech, Vandelay, Acme Cloud, Hooli.
 */
import { formatInTimeZone } from 'date-fns-tz';
import type { CommandBus } from '@core/bus/bus';
import type { Db } from '@core/db/client';
import { newId } from '@core/db/ids';
import { preferences, projects } from '@core/db/schema';
import { preferenceRegistry } from '@core/preferences/registry';
import { seedDefaults } from '@core/db/seed';
import { createJobRunner } from '@core/jobs/runner';

export const DEMO_USER = 'Alex';

export const DEMO_PROJECTS = [
  { name: 'Career', area: 'career', color: '#E0A84F' },
  { name: 'Side project', area: 'business', color: '#E58A3C' },
  { name: 'Client work', area: 'business', color: '#C8705A' },
  { name: 'Learning', area: 'career', color: '#B8A04A' },
  { name: 'Personal', area: 'business', color: '#9C8B7A' },
] as const;

const DAY = 86_400_000;

interface SeedArgs {
  db: Db;
  bus: CommandBus;
  now: Date;
  timeZone: string;
}

/** Local wall-clock helpers in the visitor's zone. */
function clockIn(tz: string, now: Date) {
  const date = (offsetDays = 0) =>
    formatInTimeZone(new Date(now.getTime() + offsetDays * DAY), tz, 'yyyy-MM-dd');
  /** `YYYY-MM-DDTHH:mm` local (the .anios file carries the zone). */
  const at = (offsetDays: number, hhmm: string) => `${date(offsetDays)}T${hhmm}`;
  const weekday = (offsetDays = 0) =>
    Number(formatInTimeZone(new Date(now.getTime() + offsetDays * DAY), tz, 'i')) % 7; // 0 = Sunday
  const minuteOfDay = () => {
    const [h, m] = formatInTimeZone(now, tz, 'HH:mm').split(':').map(Number);
    return h! * 60 + m!;
  };
  return { date, at, weekday, minuteOfDay };
}

const pad = (n: number) => String(n).padStart(2, '0');
const hhmm = (min: number) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;

/** Alex's weekday template (≈ 61 % career, matching the 60/40 target). */
const WORKDAY = [
  { start: '09:00', end: '11:00', title: 'Job search', project: 'Career', kind: 'flexible' },
  { start: '11:00', end: '12:00', title: 'Interview prep', project: 'Career', kind: 'flexible' },
  { start: '12:00', end: '13:00', title: 'Lunch', project: null, kind: 'break' },
  { start: '13:00', end: '15:00', title: 'Client work', project: 'Client work', kind: 'flexible' },
  { start: '15:00', end: '16:30', title: 'Side project', project: 'Side project', kind: 'flexible' },
  { start: '16:30', end: '17:30', title: 'Learning', project: 'Learning', kind: 'flexible' },
  { start: '17:30', end: '18:00', title: 'Follow-ups & admin', project: 'Career', kind: 'flexible' },
] as const;

/** What Alex actually did in each template slot on past days (some drift, so the reports have a story). */
const HISTORY: Array<{ label: string; project: string | null; kind?: 'break' | 'correct'; raw?: string }[]> =
  [
    [
      { label: 'Applied to Globex and Initech', project: 'Career' },
      { label: 'System design mock', project: 'Career' },
      { label: 'Lunch', project: null, kind: 'break' },
      { label: 'Northwind dashboard filters', project: 'Client work' },
      { label: 'Beta sign-up form', project: 'Side project' },
      { label: 'Distributed systems, chapter 5', project: 'Learning' },
      { label: 'Recruiter follow-ups', project: 'Career' },
    ],
    [
      {
        label: 'Northwind export bug',
        project: 'Client work',
        kind: 'correct',
        raw: 'Northwind found a bug in the export, fixed it first thing',
      },
      { label: 'Behavioural stories', project: 'Career' },
      { label: 'Lunch', project: null, kind: 'break' },
      { label: 'Northwind dashboard filters', project: 'Client work' },
      {
        label: 'Northwind export bug (continued)',
        project: 'Client work',
        kind: 'correct',
        raw: 'Still on the Northwind export bug instead of the side project',
      },
      { label: 'Pricing page copy', project: 'Side project' },
      { label: 'Inbox zero', project: 'Career' },
    ],
    [
      { label: 'Applied to Acme Cloud', project: 'Career' },
      { label: 'Coding interview practice', project: 'Career' },
      { label: 'Lunch', project: null, kind: 'break' },
      { label: 'Globex intro call notes', project: 'Client work' },
      { label: 'Waitlist email', project: 'Side project' },
      { label: 'Distributed systems, chapter 6', project: 'Learning' },
      { label: 'LinkedIn messages', project: 'Career' },
    ],
  ];

type Op = { op: string; ref?: string; data: Record<string, unknown> };

function buildPlan(tz: string, now: Date): { ops: Op[]; todayMeeting: { start: string; end: string } } {
  const c = clockIn(tz, now);
  const ops: Op[] = [];

  // Goals
  ops.push(
    {
      op: 'create_goal',
      ref: 'g_offer',
      data: {
        title: 'Land a senior product engineer role',
        project: 'Career',
        outcome_definition: 'A signed offer from a product company',
        kind: 'binary',
        deadline: c.date(75),
        weekly_commit_minutes: 900,
        indicators: [
          { name: 'Applications', weekly_target: 8 },
          { name: 'Mock interviews', weekly_target: 2 },
        ],
      },
    },
    {
      op: 'create_goal',
      ref: 'g_beta',
      data: {
        title: 'Reach 200 beta sign-ups',
        project: 'Side project',
        kind: 'numeric',
        target_value: 200,
        current_value: 84,
        unit: 'sign-ups',
        deadline: c.date(45),
        weekly_commit_minutes: 450,
      },
    },
    {
      op: 'create_goal',
      ref: 'g_northwind',
      data: {
        title: 'Ship the Northwind dashboard v2',
        project: 'Client work',
        outcome_definition: 'v2 live for all Northwind regions',
        kind: 'binary',
        deadline: c.date(20),
        weekly_commit_minutes: 600,
      },
    },
    {
      op: 'create_goal',
      ref: 'g_course',
      data: {
        title: 'Finish the distributed systems course',
        project: 'Learning',
        kind: 'numeric',
        target_value: 12,
        current_value: 6,
        unit: 'chapters',
        deadline: c.date(30),
        weekly_commit_minutes: 300,
      },
    },
  );

  // Tasks
  const tasks: Array<[string, Record<string, unknown>]> = [
    [
      't_globex',
      {
        title: 'Prepare for the Globex onsite',
        project: 'Career',
        goal_ref: 'g_offer',
        next_action: 'List 3 stories about leading a migration',
        done_when: 'Stories rehearsed out loud',
        estimate_min: 90,
        priority: 1,
        due_at: c.at(2, '17:00'),
      },
    ],
    [
      't_apply',
      {
        title: 'Send 3 job applications',
        project: 'Career',
        goal_ref: 'g_offer',
        done_when: '3 applications submitted and logged',
        estimate_min: 90,
        priority: 1,
        due_at: c.date(1),
      },
    ],
    [
      't_mock',
      {
        title: 'System design mock: rate limiter',
        project: 'Career',
        goal_ref: 'g_offer',
        estimate_min: 60,
        priority: 2,
      },
    ],
    [
      't_followup',
      {
        title: 'Follow up with the Initech recruiter',
        project: 'Career',
        goal_ref: 'g_offer',
        estimate_min: 15,
        priority: 2,
        due_at: c.date(0),
      },
    ],
    [
      't_filters',
      {
        title: 'Northwind: finish dashboard filters',
        project: 'Client work',
        goal_ref: 'g_northwind',
        next_action: 'Wire the region filter to the API',
        done_when: 'Filters work on staging',
        estimate_min: 120,
        priority: 1,
        due_at: c.at(1, '18:00'),
      },
    ],
    [
      't_invoice',
      {
        title: 'Send the November invoice to Northwind',
        project: 'Client work',
        estimate_min: 20,
        priority: 2,
        due_at: c.date(3),
      },
    ],
    [
      't_landing',
      {
        title: 'Side project: rewrite the landing page hero',
        project: 'Side project',
        goal_ref: 'g_beta',
        estimate_min: 90,
        priority: 2,
      },
    ],
    [
      't_launch',
      {
        title: 'Side project: post the beta on a community forum',
        project: 'Side project',
        goal_ref: 'g_beta',
        estimate_min: 45,
        priority: 3,
        due_at: c.date(5),
      },
    ],
    [
      't_chapter',
      {
        title: 'Read chapter 7: consensus',
        project: 'Learning',
        goal_ref: 'g_course',
        estimate_min: 60,
        priority: 3,
      },
    ],
    [
      't_dentist',
      { title: 'Book a dentist appointment', project: 'Personal', estimate_min: 10, priority: 3 },
    ],
    [
      't_portfolio',
      {
        title: 'Update portfolio case study',
        project: 'Career',
        goal_ref: 'g_offer',
        estimate_min: 60,
        priority: 3,
        status: 'done',
        completed_at: c.at(-1, '17:45'),
      },
    ],
  ];
  for (const [ref, data] of tasks) ops.push({ op: 'create_task', ref, data });

  // Past workdays (Mon–Sat): planned blocks + what was recorded
  // (8 days back, so "last Wednesday at 3pm" always has an answer)
  let histIndex = 0;
  for (let back = 1; back <= 8; back++) {
    const wd = c.weekday(-back);
    if (wd === 0) continue; // Sunday off
    const hist = HISTORY[histIndex++ % HISTORY.length]!;
    WORKDAY.forEach((b, i) => {
      ops.push({
        op: 'create_block',
        data: {
          title: b.title,
          ...(b.project ? { project: b.project } : {}),
          start_at: c.at(-back, b.start),
          end_at: c.at(-back, b.end),
          kind: b.kind,
        },
      });
      const h = hist[i]!;
      ops.push({
        op: 'record_checkin',
        data: {
          period_start: c.at(-back, b.start),
          period_end: c.at(-back, b.end),
          label: h.label,
          ...(h.project ? { project: h.project } : {}),
          ...(h.kind ? { response_kind: h.kind } : {}),
          ...(h.raw ? { raw_text: h.raw } : {}),
        },
      });
    });
  }

  // Today: one fixed meeting (the planner works around it); the rest is planned with "Plan my day".
  const todayMeeting = { start: '11:30', end: '12:00' };
  ops.push({
    op: 'create_block',
    data: {
      title: 'Northwind weekly sync',
      project: 'Client work',
      start_at: c.at(0, todayMeeting.start),
      end_at: c.at(0, todayMeeting.end),
      kind: 'meeting',
    },
  });

  // Today so far: the morning job-search block, recorded up to "now" (only once the visitor's day has begun)
  const nowMin = c.minuteOfDay();
  if (c.weekday(0) !== 0 && nowMin > 9 * 60 + 30) {
    const end = Math.min(nowMin - 5, 11 * 60);
    ops.push({
      op: 'create_block',
      data: { title: 'Job search', project: 'Career', start_at: c.at(0, '09:00'), end_at: c.at(0, '11:00') },
    });
    ops.push({
      op: 'record_checkin',
      data: {
        period_start: c.at(0, '09:00'),
        period_end: c.at(0, hhmm(end)),
        label: 'Job search: shortlisted 4 roles',
        project: 'Career',
      },
    });
  }

  // Goal progress this week
  ops.push(
    {
      op: 'log_goal_progress',
      data: { goal_ref: 'g_beta', date: c.date(-2), value_delta: 9, note: 'Newsletter mention' },
    },
    {
      op: 'log_goal_progress',
      data: { goal_ref: 'g_course', date: c.date(-1), value_delta: 1, note: 'Chapter 6 done' },
    },
  );
  return { ops, todayMeeting };
}

/** Inserts the demo projects (bookkeeping, like seedDefaults), then fills everything else through commands. */
export async function seedDemo({ db, bus, now, timeZone }: SeedArgs): Promise<void> {
  const ts = now.toISOString();
  for (const p of DEMO_PROJECTS)
    db.insert(projects)
      .values({ id: newId(), createdAt: ts, updatedAt: ts, name: p.name, area: p.area, color: p.color })
      .run();
  // No real hostnames in the demo database: the remote-access default points at the owner's tunnel.
  const remote = preferenceRegistry().get('mcp.remote')?.default as Record<string, unknown> | undefined;
  if (remote)
    db.insert(preferences)
      .values({
        id: newId(),
        createdAt: ts,
        updatedAt: ts,
        key: 'mcp.remote',
        value: { ...remote, hostname: null },
        source: 'user',
        accepted: true,
      })
      .run();
  seedDefaults(db, now);

  const sys = { actor: 'system' as const, now };
  const must = async (name: string, input: unknown) => {
    const res = await bus.runRaw(name, input, sys);
    if (!res.ok) throw new Error(`demo seed: ${name} failed: ${res.error.code} ${res.error.message}`);
    return res.data as Record<string, unknown>;
  };

  for (const [key, value] of Object.entries({
    'firstrun.completed': true,
    'work.timezone': timeZone,
    'inbox.auto_process': true,
    'work.hours': {
      mon: { start: '09:00', end: '18:30' },
      tue: { start: '09:00', end: '18:30' },
      wed: { start: '09:00', end: '18:30' },
      thu: { start: '09:00', end: '18:30' },
      fri: { start: '09:00', end: '18:30' },
      sat: { start: '10:00', end: '16:00' },
      sun: null,
    },
  }))
    await must('set_preference', { key, value });

  await must('import_day_templates', {
    dayTemplates: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map((weekday) => ({
      weekday,
      name: 'Workday',
      blocks: WORKDAY.map((b) => ({ ...b })),
    })),
  });

  const { ops } = buildPlan(timeZone, now);
  await must('apply_import', {
    fileName: 'demo.anios.json',
    text: JSON.stringify({
      schema_version: '1.0',
      import_id: `demo-${now.getTime()}`,
      timezone: timeZone,
      source: { kind: 'script', note: 'Founder OS live demo' },
      operations: ops,
    }),
  });

  await seedJobs(bus, timeZone, now, must);
  await seedInbox(db, bus, now, must);
}

async function seedJobs(
  _bus: CommandBus,
  tz: string,
  now: Date,
  must: (name: string, input: unknown) => Promise<Record<string, unknown>>,
) {
  const c = clockIn(tz, now);
  const apps: Array<Record<string, unknown>> = [
    {
      company: 'Globex',
      role: 'Senior Product Engineer',
      stage: 'interview',
      appliedAt: c.date(-12),
      board: 'Company site',
      nextAction: 'Onsite: system design + team chat',
      notes: 'Panel of 4. Focus on data pipelines.',
    },
    {
      company: 'Initech',
      role: 'Staff Frontend Engineer',
      stage: 'screen',
      appliedAt: c.date(-6),
      board: 'Referral',
      followUpAt: c.date(0),
      notes: 'Recruiter screen went well; waiting on the hiring manager.',
    },
    {
      company: 'Vandelay Industries',
      role: 'Full-stack Engineer',
      stage: 'applied',
      appliedAt: c.date(-3),
      board: 'Job board',
    },
    {
      company: 'Acme Cloud',
      role: 'Product Engineer, Platform',
      stage: 'applied',
      appliedAt: c.date(-2),
      board: 'Company site',
    },
    {
      company: 'Hooli',
      role: 'Senior Software Engineer',
      stage: 'rejected',
      appliedAt: c.date(-20),
      board: 'Job board',
      notes: 'Role filled internally.',
    },
  ];
  let globexId: string | null = null;
  for (const a of apps) {
    const row = await must('create_job_application', a);
    if (a.company === 'Globex') globexId = String(row.id);
  }
  await must('upsert_job_opportunity', {
    company: 'Northwind',
    role: 'Engineering Lead, Analytics',
    board: 'Referral',
    remoteMode: 'hybrid',
    locationEligibility: 'eligible',
    status: 'shortlisted',
    fitNotes: 'Knows the product from the client work. Strong fit for the analytics team.',
  });
  await must('upsert_job_opportunity', {
    company: 'Soylent Labs',
    role: 'Senior Product Engineer',
    board: 'Job board',
    remoteMode: 'remote',
    locationEligibility: 'unknown',
    status: 'new',
  });
  if (globexId)
    await must('add_job_needs_you', {
      kind: 'missing_info',
      title: 'Pick an onsite date for Globex',
      detail: 'The recruiter offered two slots next week.',
      applicationId: globexId,
    });
}

async function seedInbox(
  db: Db,
  bus: CommandBus,
  now: Date,
  must: (name: string, input: unknown) => Promise<Record<string, unknown>>,
) {
  await must('capture_text', {
    text: 'Ask Globex about the team size before the onsite. Draft the beta announcement email 45m',
  });
  // Extract it now (the scripted provider), so the Inbox opens with proposals to accept.
  const runner = createJobRunner({ db, bus, clock: () => now, log: () => {} });
  await runner.tick();
}
