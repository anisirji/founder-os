/**
 * Command result → Home chat cards (DECISIONS §24 "answers render live cards"). Pure: maps by command name
 * first, then by output shape, so a new list/create command whose rows look like tasks, goals, blocks, jobs,
 * leads or intervals gets cards without changes here. Read-only commands that the model uses only for context
 * (preferences, projects, today …) produce no card; unknown mutations get a "done" chip.
 */
import type { CardRow, ChatCard, PlanCardChange, ReportCardMetrics, RowEntity } from '@shared/chat';

export interface CardContext {
  /** IANA zone for display (work.timezone) */
  tz: string;
  /** project id → name, for subtitles */
  projectNames?: Record<string, string>;
  /** stable id generator for cards */
  newId?: () => string;
}

const MAX_ROWS = 6;

/** Read-only commands whose results are worth a card (the rest are context lookups). */
export const CARD_READS = new Set([
  'list_tasks',
  'list_goals',
  'get_goal',
  'get_day_plan',
  'list_job_applications',
  'list_leads',
  'list_inbox',
  'get_inbox_item',
  'get_time_report',
  'get_week_review',
  'get_goal_report',
  'search_history',
  'get_pending_checkin',
  'get_next_action',
  'propose_schedule',
  'list_activity',
  'navigate',
  // job search (DECISIONS §28)
  'get_job_briefing',
  'get_job_application',
  'list_job_opportunities',
  'get_job_opportunity',
  'list_job_needs_you',
]);

type O = Record<string, unknown>;
const isObj = (v: unknown): v is O => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

let seq = 0;
const defaultId = () => `c${Date.now().toString(36)}${(++seq).toString(36)}`;

export function hhmm(iso: string, tz: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz })
    .format(d)
    .replace(/^24:/, '00:');
}

export function dayLabel(iso: string, tz: string): string {
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: tz,
  }).format(d);
}

export function localDateIn(iso: string, tz: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: tz,
  }).format(d);
}

export function fmtMin(m: number): string {
  const r = Math.round(m);
  if (r < 60) return `${r}m`;
  const h = Math.floor(r / 60);
  return r % 60 ? `${h}h ${r % 60}m` : `${h}h`;
}

const join = (...p: Array<string | null | undefined | false>) => p.filter(Boolean).join(' · ') || null;

// ------------------------------------------------------------------ shape detection

export function entityOf(o: unknown): RowEntity | null {
  if (!isObj(o) || typeof o.id !== 'string') return null;
  if ('company' in o && 'role' in o)
    return 'locationEligibility' in o && !('stage' in o) ? 'job_opportunity' : 'job';
  if ('source' in o && 'action' in o && 'kind' in o && 'title' in o && 'resumePoint' in o)
    return 'job_needs_you';
  if ('workshopInterest' in o && 'name' in o) return 'lead';
  if ('startAt' in o && 'endAt' in o && 'source' in o && 'isWork' in o) return 'interval';
  if ('startAt' in o && 'endAt' in o && 'kind' in o && 'title' in o) return 'block';
  if ('title' in o && ('estimateMin' in o || 'nextAction' in o)) return 'task';
  if ('title' in o && ('targetValue' in o || 'outcomeDefinition' in o)) return 'goal';
  if ('rawText' in o && 'kind' in o && 'status' in o) return 'inbox_item';
  if ('area' in o && 'name' in o) return 'project';
  return null;
}

export function hrefFor(entity: RowEntity, o: O, tz: string): string | null {
  const id = str(o.id);
  switch (entity) {
    case 'task':
      if (o.status === 'parked') return '/goals?view=parked';
      return str(o.goalId) ? `/goals?goal=${o.goalId as string}` : '/goals';
    case 'goal':
      return id ? `/goals?goal=${id}` : '/goals';
    case 'block':
    case 'interval': {
      const s = str(o.startAt);
      return s ? `/timeline?view=day&date=${str(o.localDate) ?? localDateIn(s, tz)}` : '/timeline';
    }
    case 'job':
      return id ? `/jobs?app=${id}` : '/jobs?view=applications';
    case 'job_opportunity':
      return id ? `/jobs?opp=${id}` : '/jobs?view=applications';
    case 'job_needs_you':
      return str(o.applicationId) ? `/jobs?app=${o.applicationId as string}` : '/jobs';
    case 'lead':
      return '/goals?view=leads';
    case 'inbox_item':
      return id ? `/inbox?item=${id}` : '/inbox';
    case 'review':
      return '/timeline/review';
    default:
      return null;
  }
}

export function rowOf(entity: RowEntity, o: O, ctx: CardContext): CardRow {
  const tz = ctx.tz;
  const project = str(o.projectId);
  const pname = project ? (ctx.projectNames?.[project] ?? null) : (str(o.projectName) ?? null);
  let title = str(o.title) ?? str(o.name) ?? str(o.label) ?? String(o.id);
  let subtitle: string | null = null;
  let status: string | null = str(o.status);
  switch (entity) {
    case 'task': {
      const est = num(o.estimateMin);
      const due = str(o.dueAt);
      subtitle = join(pname, est ? fmtMin(est) : null, due ? `due ${dayLabel(due, tz)}` : null);
      break;
    }
    case 'goal': {
      const cur = num(o.currentValue);
      const target = num(o.targetValue);
      subtitle = join(
        pname,
        target != null ? `${cur ?? 0} / ${target}${str(o.unit) ? ` ${o.unit as string}` : ''}` : null,
        str(o.deadline) ? `by ${dayLabel(o.deadline as string, tz)}` : null,
      );
      break;
    }
    case 'block':
    case 'interval': {
      const s = str(o.startAt);
      const e = str(o.endAt);
      subtitle = join(s && e ? `${dayLabel(s, tz)} ${hhmm(s, tz)}–${hhmm(e, tz)}` : null, pname);
      if (entity === 'interval') {
        title =
          str(o.label) ?? str(o.checkinText) ?? (o.isWork === false ? 'Break' : (pname ?? 'Recorded time'));
        status = str(o.source);
      } else status = o.protected ? 'locked' : str(o.kind);
      break;
    }
    case 'job':
      title = `${str(o.company) ?? ''} — ${str(o.role) ?? ''}`;
      status = str(o.stage);
      subtitle = str(o.nextAction)
        ? join(
            `next: ${o.nextAction as string}`,
            str(o.nextActionDueAt) ? `due ${dayLabel(o.nextActionDueAt as string, tz)}` : null,
          )
        : join(
            str(o.appliedAt) ? `applied ${dayLabel(o.appliedAt as string, tz)}` : null,
            str(o.followUpAt) ? `follow up ${dayLabel(o.followUpAt as string, tz)}` : null,
          );
      break;
    case 'job_opportunity': {
      title = `${str(o.company) ?? ''} — ${str(o.role) ?? ''}`;
      const comp = isObj(o.compensation) ? o.compensation : null;
      const pay =
        comp && (num(comp.min) != null || num(comp.max) != null)
          ? `${[num(comp.min), num(comp.max)].filter((x) => x != null).join('–')} ${str(comp.currency) ?? ''}`.trim()
          : 'pay unknown';
      subtitle = join(
        str(o.location),
        str(o.remoteMode) && o.remoteMode !== 'unknown' ? (o.remoteMode as string) : null,
        o.locationEligibility === 'unknown' ? 'eligibility unknown' : str(o.locationEligibility),
        pay,
      );
      status = str(o.status);
      break;
    }
    case 'job_needs_you':
      title = str(o.title) ?? 'Needs you';
      subtitle = str(o.resumePoint) ? `resume at: ${o.resumePoint as string}` : str(o.detail);
      status = str(o.kind)?.replace(/_/g, ' ') ?? null;
      break;
    case 'lead':
      subtitle = join(
        str(o.kind),
        str(o.need),
        str(o.followUpAt) ? `follow up ${dayLabel(o.followUpAt as string, tz)}` : null,
      );
      break;
    case 'inbox_item':
      title = (str(o.rawText) ?? str(o.originalName) ?? `${str(o.kind) ?? 'item'} capture`)
        .split('\n')[0]!
        .slice(0, 90);
      subtitle = str(o.kind);
      break;
    case 'project':
      subtitle = str(o.area);
      break;
    default:
      break;
  }
  return { id: String(o.id), title, subtitle, projectId: project, status, href: hrefFor(entity, o, tz) };
}

const ENTITY_TITLE: Record<RowEntity, string> = {
  task: 'Tasks',
  goal: 'Goals',
  block: 'Plan blocks',
  job: 'Job applications',
  job_opportunity: 'Job opportunities',
  job_needs_you: 'Needs you',
  lead: 'Leads',
  inbox_item: 'Inbox',
  project: 'Projects',
  checkin: 'Check-ins',
  interval: 'Recorded time',
  review: 'Reviews',
  record: 'Records',
};

function rowsCard(entity: RowEntity, list: O[], ctx: CardContext, title?: string): ChatCard | null {
  if (!list.length) return null;
  return {
    kind: 'rows',
    id: (ctx.newId ?? defaultId)(),
    entity,
    title: title ?? ENTITY_TITLE[entity],
    rows: list.slice(0, MAX_ROWS).map((o) => rowOf(entity, o, ctx)),
    more: Math.max(0, list.length - MAX_ROWS),
  };
}

const VERB: Record<string, string> = {
  create: 'Added',
  update: 'Updated',
  complete: 'Completed',
  reopen: 'Reopened',
  park: 'Parked',
  drop: 'Dropped',
  delete: 'Deleted',
  move: 'Moved',
  reschedule: 'Rescheduled',
  snooze: 'Snoozed',
  log: 'Logged',
  set: 'Set',
};

/** "create_task" → "Added task" */
export function actionTitle(name: string): string {
  const [verb, ...rest] = name.split('_');
  const v = VERB[verb ?? ''] ?? (verb ? verb.charAt(0).toUpperCase() + verb.slice(1) : 'Done');
  return `${v} ${rest.join(' ')}`.trim();
}

// ------------------------------------------------------------------ plans

function localRange(o: O, tz: string): string | null {
  const s = str(o.startAt);
  const e = str(o.endAt);
  if (!s || !e) return null;
  return `${hhmm(s, tz)}–${hhmm(e, tz)}`;
}

/** propose_schedule output → plan card. `confirmationId` when the AI asked to apply it (gated). */
export function planCard(
  proposal: unknown,
  ctx: CardContext,
  opts: { confirmationId?: string | null; fallbackInput?: unknown; title?: string } = {},
): ChatCard | null {
  if (!isObj(proposal)) return null;
  const created = Array.isArray(proposal.created) ? (proposal.created as O[]) : [];
  const moved = Array.isArray(proposal.moved) ? (proposal.moved as O[]) : [];
  const deleted = Array.isArray(proposal.deleted) ? (proposal.deleted as O[]) : [];
  const changes: PlanCardChange[] = [
    ...created.map((c, i) => ({
      id: str(c.ref) ?? `new-${i}`,
      op: 'add' as const,
      title: str(c.title) ?? 'Block',
      projectId: str(c.projectId),
      before: null,
      after: localRange(c, ctx.tz),
      locked: !!c.protected || c.kind === 'fixed',
    })),
    ...moved.map((m) => {
      const after = (isObj(m.after) ? m.after : {}) as O;
      const before = (isObj(m.before) ? m.before : {}) as O;
      return {
        id: str(m.id) ?? str(before.id) ?? 'moved',
        op: 'move' as const,
        title: str(after.title) ?? str(before.title) ?? 'Block',
        projectId: str(after.projectId) ?? str(before.projectId),
        before: localRange(before, ctx.tz),
        after: localRange(after, ctx.tz),
        locked: !!before.protected || before.kind === 'fixed',
      };
    }),
    ...deleted.map((d) => ({
      id: str(d.id) ?? 'deleted',
      op: 'remove' as const,
      title: str(d.title) ?? 'Block',
      projectId: str(d.projectId),
      before: localRange(d, ctx.tz),
      after: null,
      locked: !!d.protected || d.kind === 'fixed',
    })),
  ];
  const first = created[0] ?? (isObj(moved[0]?.after) ? (moved[0]!.after as O) : undefined) ?? deleted[0];
  const errors = Array.isArray(proposal.errors) ? (proposal.errors as O[]) : [];
  const share = isObj(proposal.careerShare) ? proposal.careerShare : null;
  const warnings = [
    ...errors.map((e) => str(e.message)).filter((x): x is string => !!x),
    ...(share && str(share.warning) ? [share.warning as string] : []),
  ];
  return {
    kind: 'plan',
    id: (ctx.newId ?? defaultId)(),
    title: opts.title ?? 'Plan change',
    summary: str(proposal.summary) ?? `${changes.length} change${changes.length === 1 ? '' : 's'}`,
    date: first
      ? (str(first.localDate) ?? (str(first.startAt) ? localDateIn(first.startAt as string, ctx.tz) : null))
      : null,
    changes,
    apply: proposal.apply ?? opts.fallbackInput ?? null,
    confirmationId: opts.confirmationId ?? null,
    warnings,
    status: 'pending',
    undoToken: null,
  };
}

// ------------------------------------------------------------------ reports

export function reportCard(data: unknown, ctx: CardContext): ChatCard | null {
  if (!isObj(data) || !isObj(data.metrics)) return null;
  const m = data.metrics;
  const pct = (r: unknown) => (isObj(r) && typeof r.pct === 'number' ? Math.round(r.pct) : null);
  const metrics: ReportCardMetrics = {
    plannedMin: num(m.planned_work_min) ?? 0,
    workedInPlanMin: num(m.recorded_in_plan_min) ?? 0,
    breaksInPlanMin: num(m.breaks_in_plan_min) ?? 0,
    breakRanOverMin: num(m.break_ran_over_min),
    untrackedMin: num(m.untracked_min) ?? 0,
    unplannedMin: num(m.unplanned_work_min) ?? 0,
    recordedWorkMin: num(m.recorded_work_min) ?? 0,
    planMatchPct: pct(m.plan_match),
    coveragePct: pct(m.tracking_coverage),
    careerPct: pct(m.career_share),
    careerTargetPct: Math.round((num(m.career_target) ?? 0.6) * 100),
  };
  const planned = (isObj(data.planned_by_project) ? data.planned_by_project : {}) as Record<string, number>;
  const recorded = (isObj(data.recorded_by_project) ? data.recorded_by_project : {}) as Record<
    string,
    number
  >;
  const ids = [...new Set([...Object.keys(planned), ...Object.keys(recorded)])];
  const period = data.period === 'week' ? 'week' : 'day';
  const start = str(data.start) ?? str(data.date) ?? '';
  return {
    kind: 'report',
    id: (ctx.newId ?? defaultId)(),
    period,
    start,
    end: str(data.end) ?? start,
    metrics,
    projects: ids
      .map((projectId) => ({
        projectId,
        plannedMin: planned[projectId] ?? 0,
        recordedMin: recorded[projectId] ?? 0,
      }))
      .filter((p) => p.plannedMin > 0 || p.recordedMin > 0)
      .sort((a, b) => b.recordedMin + b.plannedMin - (a.recordedMin + a.plannedMin))
      .slice(0, 6),
    href: `/timeline/review?period=${period}&start=${start}`,
  };
}

// ------------------------------------------------------------------ job search

/** get_job_briefing output → summary card with the first things to look at. */
export function jobBriefingCard(data: unknown, ctx: CardContext): ChatCard | null {
  if (!isObj(data)) return null;
  const arr = (k: string) => (Array.isArray(data[k]) ? (data[k] as O[]) : []);
  const needsYou = arr('needsYou');
  const interrupted = arr('interrupted');
  const pending = arr('pendingWork');
  const pipeline = isObj(data.pipeline) ? data.pipeline : {};
  const byStage = (isObj(pipeline.byStage) ? pipeline.byStage : {}) as Record<string, number>;
  const policy = isObj(data.policy) ? data.policy : {};
  const rows: CardRow[] = [
    ...needsYou.slice(0, 3).map((n) => rowOf('job_needs_you', n, ctx)),
    ...interrupted.slice(0, 2).map((i) => ({
      id: String(i.id),
      title: str(i.title) ?? 'Interrupted',
      subtitle: str(i.resumePoint) ? `resume at: ${i.resumePoint as string}` : null,
      projectId: null,
      status: 'interrupted',
      href: str(i.applicationId) ? `/jobs?app=${i.applicationId as string}` : '/jobs',
    })),
    ...pending
      .slice(0, 3)
      .map((p) => rowOf('job', { ...p, id: p.applicationId, appliedAt: null, followUpAt: null }, ctx)),
  ].slice(0, MAX_ROWS);
  return {
    kind: 'job_briefing',
    id: (ctx.newId ?? defaultId)(),
    counts: {
      needsYou: needsYou.length,
      repliesDue: arr('repliesDue').length,
      followUpsDue: arr('followUpsDue').length,
      ready: byStage.ready ?? 0,
      interviews: byStage.interview ?? 0,
      interrupted: interrupted.length,
      activeClaims: arr('claims').length,
      open: pending.length,
    },
    rows,
    policyVersion: num(policy.version) ?? 0,
    href: '/jobs',
  };
}

// ------------------------------------------------------------------ main entry

const SEARCH_ENTITY: Record<string, RowEntity> = {
  task: 'task',
  goal: 'goal',
  inbox_item: 'inbox_item',
  transcript: 'inbox_item',
  checkin: 'checkin',
  review: 'review',
  ai_message: 'record',
};

/**
 * Cards for one successful command run. `input` is the validated input (used for labels and plan fallbacks).
 * Returns [] when the result needs no card (context lookups).
 */
export function cardsForResult(
  name: string,
  input: unknown,
  data: unknown,
  ctx: CardContext,
  opts: { mutates: boolean },
): ChatCard[] {
  const id = ctx.newId ?? defaultId;
  const d = isObj(data) ? data : null;
  const one = (c: ChatCard | null) => (c ? [c] : []);
  switch (name) {
    case 'propose_schedule':
      return one(planCard(data, ctx, { fallbackInput: input }));
    case 'get_time_report':
    case 'get_week_review':
      return one(reportCard(isObj(d?.report) ? d!.report : data, ctx));
    case 'get_pending_checkin':
    case 'record_checkin':
    case 'skip_checkin':
      if (name === 'get_pending_checkin')
        return [
          { kind: 'checkin', id: id(), checkinId: isObj(d?.checkin) ? str((d!.checkin as O).id) : null },
        ];
      return [
        {
          kind: 'done',
          id: id(),
          label: name === 'skip_checkin' ? 'Check-in skipped' : 'Check-in recorded',
          detail: null,
        },
      ];
    case 'get_job_briefing':
      return one(jobBriefingCard(data, ctx));
    case 'get_job_application':
      return one(rowsCard('job', isObj(d?.application) ? [d!.application as O] : [], ctx, 'Application'));
    case 'get_job_opportunity':
    case 'upsert_job_opportunity':
      return one(
        rowsCard(
          'job_opportunity',
          isObj(d?.opportunity) ? [d!.opportunity as O] : [],
          ctx,
          name === 'get_job_opportunity'
            ? 'Opportunity'
            : d?.deduped
              ? 'Already saved (same opening)'
              : 'Saved opportunity',
        ),
      );
    case 'navigate':
      return d && str(d.path)
        ? [{ kind: 'navigate', id: id(), path: d.path as string, label: str(d.label) ?? 'Open' }]
        : [];
    case 'capture_text':
    case 'process_inbox_item':
      return d && str(d.id)
        ? [
            {
              kind: 'inbox',
              id: id(),
              inboxItemId: d.id as string,
              name: isObj(input) ? (str(input.text) ?? 'Capture') : 'Capture',
            },
          ]
        : [];
    case 'get_inbox_item': {
      const item = isObj(d?.item) ? (d!.item as O) : d;
      return item && str(item.id)
        ? [{ kind: 'inbox', id: id(), inboxItemId: item.id as string, name: 'Inbox item' }]
        : [];
    }
    case 'get_next_action': {
      const s = isObj(d?.suggestion) ? (d!.suggestion as O) : null;
      if (!s) return [];
      const row = rowOf('task', { ...s, id: s.taskId, status: null }, ctx);
      return [
        {
          kind: 'rows',
          id: id(),
          entity: 'task',
          title: 'Do next',
          rows: [{ ...row, subtitle: str(d!.reason) ?? row.subtitle }],
          more: 0,
        },
      ];
    }
    case 'get_goal':
      return one(rowsCard('goal', isObj(d?.goal) ? [d!.goal as O] : [], ctx, 'Goal'));
    case 'get_day_plan':
      return one(rowsCard('block', Array.isArray(d?.blocks) ? (d!.blocks as O[]) : [], ctx, 'Plan'));
    case 'list_activity':
      return one(rowsCard('interval', Array.isArray(d?.intervals) ? (d!.intervals as O[]) : [], ctx));
    case 'get_goal_report': {
      const goals = Array.isArray(d?.goals) ? (d!.goals as O[]) : Array.isArray(data) ? (data as O[]) : [];
      return one(
        rowsCard(
          'goal',
          goals.map((g) => ({
            id: g.goal_id,
            title: g.title,
            projectId: g.project_id,
            targetValue: isObj(g.result) ? g.result.target : null,
            currentValue: isObj(g.result) ? g.result.current : null,
            unit: g.unit,
            status: g.status,
          })),
          ctx,
          'Goal effort vs result',
        ),
      );
    }
    case 'search_history': {
      const hits = Array.isArray(d?.hits) ? (d!.hits as O[]) : [];
      if (!hits.length) return [];
      return [
        {
          kind: 'rows',
          id: id(),
          entity: 'record',
          title: 'Found',
          rows: hits.slice(0, MAX_ROWS).map((h) => {
            const entity = SEARCH_ENTITY[str(h.ref_type) ?? ''] ?? 'record';
            const rid = String(h.ref_id);
            return {
              id: rid,
              title: str(h.title) ?? rid,
              subtitle:
                [str(h.at) ? dayLabel(h.at as string, ctx.tz) : null, str(h.snippet)]
                  .filter(Boolean)
                  .join(' · ') || null,
              projectId: null,
              status: str(h.ref_type),
              href:
                entity === 'record' || entity === 'checkin'
                  ? null
                  : hrefFor(entity, { id: rid, status: null, goalId: null }, ctx.tz),
            };
          }),
          more: Math.max(0, hits.length - MAX_ROWS),
        },
      ];
    }
    case 'start_session':
    case 'switch_task':
    case 'pause_session':
    case 'resume_session':
    case 'stop_session': {
      const s = isObj(d?.session) ? (d!.session as O) : null;
      const label =
        name === 'pause_session'
          ? 'Timer paused'
          : name === 'resume_session'
            ? 'Timer resumed'
            : name === 'stop_session'
              ? 'Timer stopped'
              : 'Timer started';
      return [{ kind: 'done', id: id(), label, detail: s ? str(s.label) : null }];
    }
    case 'apply_schedule':
    case 'fill_from_template': {
      const n = num(d?.changeCount) ?? 0;
      return [
        { kind: 'done', id: id(), label: `Plan updated (${n} change${n === 1 ? '' : 's'})`, detail: null },
      ];
    }
    case 'log_goal_progress':
      return [
        {
          kind: 'done',
          id: id(),
          label:
            `Logged ${num(d?.valueDelta) ?? (isObj(input) ? num(input.valueDelta) : null) ?? ''} ${str(d?.note) ?? ''}`
              .replace(/\s+/g, ' ')
              .trim(),
          detail: num(d?.goalCurrentValue) != null ? `Now ${d!.goalCurrentValue as number}` : null,
        },
      ];
    case 'record_activity':
      return [{ kind: 'done', id: id(), label: 'Time recorded', detail: null }];
    case 'start_voice_capture':
      return [
        {
          kind: 'done',
          id: id(),
          label: str(d?.action) === 'started' ? 'Recording… press the mic to stop' : 'Voice capture stopped',
          detail: str(d?.message),
        },
      ];
    case 'open_quick_checkin':
      return [{ kind: 'done', id: id(), label: 'Opened Quick Check-in', detail: null }];
    default:
      break;
  }

  // generic: arrays of entities, or one entity
  if (Array.isArray(data)) {
    if (!opts.mutates && !CARD_READS.has(name)) return [];
    const entity = entityOf(data[0]);
    return entity ? one(rowsCard(entity, data as O[], ctx)) : [];
  }
  if (!opts.mutates && !CARD_READS.has(name)) return [];
  const entity = entityOf(d);
  if (entity) return one(rowsCard(entity, [d!], ctx, actionTitle(name)));
  if (opts.mutates) return [{ kind: 'done', id: id(), label: actionTitle(name), detail: null }];
  return [];
}

/** A short assistant line for a locally executed command (no AI). */
export function localSummary(name: string, cards: ChatCard[]): string {
  const first = cards[0];
  if (first?.kind === 'rows' && first.rows[0]) {
    if (name === 'create_task') return `Added “${first.rows[0].title}”.`;
    return `${first.title}: ${first.rows[0].title}`;
  }
  if (first?.kind === 'done') return `${first.label}.`;
  if (first?.kind === 'plan')
    return first.changes.length
      ? 'Here is a plan from your day template. Apply it or discard it.'
      : 'Nothing to plan from the template for that day.';
  if (first?.kind === 'inbox') return 'Saved to the Inbox.';
  if (first?.kind === 'job_briefing') {
    const c = first.counts;
    const parts = [
      c.needsYou ? `${c.needsYou} need${c.needsYou === 1 ? 's' : ''} you` : null,
      c.repliesDue ? `${c.repliesDue} repl${c.repliesDue === 1 ? 'y' : 'ies'} due` : null,
      c.interrupted ? `${c.interrupted} interrupted` : null,
      c.ready ? `${c.ready} ready to submit` : null,
    ].filter(Boolean);
    return parts.length
      ? `Here is where your job search stands: ${parts.join(', ')}.`
      : 'Your job search is up to date: nothing needs you right now.';
  }
  return 'Done.';
}
