/**
 * Pure view-model helpers for the Jobs tab (unit-tested in tests/unit/ui/jobs-model.test.ts). No React, no IPC.
 */
import type {
  JobApplication,
  JobBriefing,
  JobConversationRow,
  JobDocument,
  JobSubmission,
} from '../../hooks/jobs';

export const STAGES = [
  'saved',
  'preparing',
  'ready',
  'applied',
  'screen',
  'interview',
  'offer',
  'rejected',
  'withdrawn',
] as const satisfies readonly JobApplication['stage'][];
export type Stage = (typeof STAGES)[number];
/** board columns (closed stages are folded into one column) */
export const BOARD_COLUMNS: { id: string; label: string; stages: Stage[] }[] = [
  { id: 'saved', label: 'Saved', stages: ['saved'] },
  { id: 'preparing', label: 'Preparing', stages: ['preparing'] },
  { id: 'ready', label: 'Ready', stages: ['ready'] },
  { id: 'applied', label: 'Applied', stages: ['applied'] },
  { id: 'screen', label: 'Screen', stages: ['screen'] },
  { id: 'interview', label: 'Interview', stages: ['interview'] },
  { id: 'offer', label: 'Offer', stages: ['offer'] },
  { id: 'closed', label: 'Closed', stages: ['rejected', 'withdrawn'] },
];
export const CLOSED: readonly string[] = ['rejected', 'withdrawn'];
export const stageLabel = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ');

export type StageFilter = 'open' | 'all' | Stage;

/** Latest message time per application, from its linked conversations. */
export function lastContactByApplication(convs: JobConversationRow[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of convs) {
    if (!c.applicationId || !c.lastMessageAt) continue;
    const cur = out.get(c.applicationId);
    if (!cur || c.lastMessageAt > cur) out.set(c.applicationId, c.lastMessageAt);
  }
  return out;
}

export function filterApplications(
  rows: JobApplication[],
  f: { search?: string; stage?: StageFilter },
): JobApplication[] {
  const q = f.search?.trim().toLowerCase() ?? '';
  const stage = f.stage ?? 'open';
  return rows.filter(
    (r) =>
      (stage === 'all' || (stage === 'open' ? !CLOSED.includes(r.stage) : r.stage === stage)) &&
      (!q || `${r.company} ${r.role} ${r.nextAction ?? ''} ${r.notes ?? ''}`.toLowerCase().includes(q)),
  );
}

export function groupByColumn(rows: JobApplication[]): Map<string, JobApplication[]> {
  const out = new Map(BOARD_COLUMNS.map((c) => [c.id, [] as JobApplication[]]));
  for (const r of rows) {
    const col = BOARD_COLUMNS.find((c) => (c.stages as string[]).includes(r.stage));
    out.get(col?.id ?? 'saved')!.push(r);
  }
  return out;
}

/** true when the next action is due (by end of today in `todayLocal`, YYYY-MM-DD) */
export function isDue(dueIso: string | null | undefined, nowIso: string): boolean {
  return !!dueIso && dueIso <= nowIso;
}

// ------------------------------------------------------------------ documents

export interface DocumentLineage {
  lineageId: string;
  kind: string;
  title: string;
  /** newest first */
  versions: JobDocument[];
}

export function documentLineages(docs: JobDocument[]): DocumentLineage[] {
  const by = new Map<string, JobDocument[]>();
  for (const d of docs) by.set(d.lineageId, [...(by.get(d.lineageId) ?? []), d]);
  return [...by.entries()]
    .map(([lineageId, versions]) => {
      const sorted = [...versions].sort((a, b) => b.version - a.version);
      return { lineageId, kind: sorted[0]!.kind, title: sorted[0]!.title, versions: sorted };
    })
    .sort((a, b) => (a.kind === b.kind ? a.title.localeCompare(b.title) : a.kind === 'resume' ? -1 : 1));
}

/**
 * A frozen document's badge: "sent on <date>" once the submission that locked it was attempted or confirmed,
 * otherwise "saved for submission" on the date it was frozen.
 */
export function frozenState(doc: JobDocument, subs: JobSubmission[]): { sent: boolean; at: string } | null {
  if (!doc.lockedAt) return null;
  const s = subs.find((x) => x.id === doc.lockedBySubmissionId);
  const sentAt = s && s.status !== 'failed' ? (s.completedAt ?? s.attemptedAt) : null;
  return sentAt ? { sent: true, at: sentAt } : { sent: false, at: doc.lockedAt };
}

// ------------------------------------------------------------------ versions diff (profile, policy)

export interface DiffLine {
  path: string;
  op: 'added' | 'removed' | 'changed';
  before: string | null;
  after: string | null;
}

const show = (v: unknown): string =>
  v === null || v === undefined ? '—' : typeof v === 'string' ? v : JSON.stringify(v);

function itemLabel(o: Record<string, unknown>): string {
  for (const k of ['employer', 'institution', 'name', 'label', 'text'])
    if (typeof o[k] === 'string') return o[k] as string;
  return String(o.id ?? '?');
}

/**
 * Field-level diff of two JSON documents. Arrays of objects with an `id` are matched by id (added / removed /
 * changed fields); other values compare as a whole.
 */
export function diffJson(before: unknown, after: unknown, path = ''): DiffLine[] {
  if (JSON.stringify(before) === JSON.stringify(after)) return [];
  const isObj = (v: unknown): v is Record<string, unknown> =>
    !!v && typeof v === 'object' && !Array.isArray(v);
  const byId = (v: unknown) =>
    Array.isArray(v) && v.every((x) => isObj(x) && typeof x.id === 'string')
      ? new Map((v as Record<string, unknown>[]).map((x) => [x.id as string, x]))
      : null;
  const a = byId(before);
  const b = byId(after);
  if (a && b) {
    const out: DiffLine[] = [];
    for (const [id, x] of a)
      if (!b.has(id))
        out.push({ path: `${path}[${itemLabel(x)}]`, op: 'removed', before: itemLabel(x), after: null });
    for (const [id, y] of b) {
      const x = a.get(id);
      if (!x) out.push({ path: `${path}[${itemLabel(y)}]`, op: 'added', before: null, after: itemLabel(y) });
      else out.push(...diffJson(x, y, `${path}[${itemLabel(y)}]`));
    }
    return out;
  }
  if (isObj(before) && isObj(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
    return keys.flatMap((k) => diffJson(before[k], after[k], path ? `${path}.${k}` : k));
  }
  return [
    {
      path,
      op:
        before === undefined || before === null
          ? 'added'
          : after === undefined || after === null
            ? 'removed'
            : 'changed',
      before: before === undefined ? null : show(before),
      after: after === undefined ? null : show(after),
    },
  ];
}

// ------------------------------------------------------------------ Jobs Today

export interface TodayModel {
  needsYou: JobBriefing['needsYou'];
  repliesDue: JobBriefing['repliesDue'];
  interviews: JobApplication[];
  ready: JobApplication[];
  followUps: { applicationId: string; company: string; role: string; dueAt: string; what: string }[];
  interrupted: JobBriefing['interrupted'];
  claims: JobBriefing['claims'];
}

/** Jobs Today sections from the briefing + the open applications. */
export function todayModel(b: JobBriefing, open: JobApplication[], nowIso: string): TodayModel {
  const horizon = new Date(Date.parse(nowIso) + 86_400_000).toISOString();
  const follow = new Map<string, TodayModel['followUps'][number]>();
  for (const f of b.followUpsDue)
    follow.set(f.applicationId, { ...f, dueAt: f.followUpAt, what: 'Follow up' });
  // next actions due within a day that are not the pre-submit work shown under "Ready"
  for (const a of open)
    if (
      a.nextActionDueAt &&
      a.nextActionDueAt <= horizon &&
      !follow.has(a.id) &&
      !['ready', 'interview'].includes(a.stage)
    )
      follow.set(a.id, {
        applicationId: a.id,
        company: a.company,
        role: a.role,
        dueAt: a.nextActionDueAt,
        what: a.nextAction ?? 'Next action',
      });
  return {
    needsYou: b.needsYou,
    repliesDue: b.repliesDue,
    interviews: open.filter((a) => a.stage === 'interview'),
    ready: open.filter((a) => a.stage === 'ready'),
    followUps: [...follow.values()].sort((x, y) => (x.dueAt < y.dueAt ? -1 : 1)),
    interrupted: b.interrupted,
    claims: b.claims,
  };
}

/** "Jobs: 2 need you · 1 reply due" (Home rail); null when there is nothing to say. */
export function railLine(b: Pick<JobBriefing, 'needsYou' | 'repliesDue'> | undefined): string | null {
  if (!b) return null;
  const n = b.needsYou.length;
  const m = b.repliesDue.length;
  return `Jobs: ${n} need${n === 1 ? 's' : ''} you · ${m} repl${m === 1 ? 'y' : 'ies'} due`;
}
