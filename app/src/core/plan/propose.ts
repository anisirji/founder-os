/**
 * Read-only schedule proposal (SPEC §4 propose_schedule): validates changes for the calling actor and
 * returns a diff for preview plus the ready-to-run apply_schedule input. Nothing is written.
 */
import type { Actor } from '@shared/result';
import { newId } from '../db/ids';
import type { Db } from '../db/client';
import { localDateOf, localDayRange, localTimeOf } from '../logic';
import { blockOut, projectInfo, timezoneOf } from './blocks';
import { validateForActor, type BlockChangeInput, type PlanError } from './schedule';
import { weekCareerShare, type CareerShare } from './share';
import { buildTemplateFill, fillDates, type FillDay, type FillSkip } from './templates';

export interface DraftBlock {
  title: string;
  projectId: string | null;
  projectName: string | null;
  taskId: string | null;
  startAt: string;
  endAt: string;
  kind: 'fixed' | 'flexible' | 'break' | 'meeting';
  protected: boolean;
  localDate: string;
  localStart: string;
  localEnd: string;
}

export interface Proposal {
  proposalId: string;
  source: 'given' | 'template';
  ok: boolean;
  errors: PlanError[];
  changeCount: number;
  needsPreview: boolean;
  created: (DraftBlock & { ref: string; templateId: string | null })[];
  moved: { id: string; before: ReturnType<typeof blockOut>; after: DraftBlock; timeChanged: boolean }[];
  deleted: ReturnType<typeof blockOut>[];
  unchanged: string[];
  apply: { upserts: BlockChangeInput[]; deletes: string[]; reason?: string };
  careerShare: CareerShare;
  template: { days: FillDay[]; skipped: FillSkip[] } | null;
  summary: string;
}

export interface ProposeArgs {
  date?: string;
  scope?: 'day' | 'week';
  upserts?: BlockChangeInput[];
  deletes?: string[];
  reason?: string;
  confirmLocked?: boolean;
}

export function propose(db: Db, args: ProposeArgs, actor: Actor, now: Date): Proposal {
  const tz = timezoneOf(db);
  const names = projectInfo(db);
  const given = (args.upserts?.length ?? 0) + (args.deletes?.length ?? 0) > 0;
  const date = args.date ?? localDateOf(now.toISOString(), tz);
  let template: Proposal['template'] = null;
  let upserts = args.upserts ?? [];
  const deletes = args.deletes ?? [];
  let reason = args.reason;
  if (!given) {
    const fill = buildTemplateFill(db, fillDates(date, args.scope ?? 'day', tz), now);
    template = { days: fill.days, skipped: fill.skipped };
    upserts = fill.upserts;
    reason ??= args.scope === 'week' ? `Fill week of ${date} from template` : `Fill ${date} from template`;
  }

  const v = validateForActor(db, { upserts, deletes }, actor, args.confirmLocked);
  const draft = (b: {
    title: string;
    project_id?: string | null;
    task_id?: string | null;
    start_at: string;
    end_at: string;
    kind: DraftBlock['kind'];
    protected: boolean;
  }): DraftBlock => ({
    title: b.title,
    projectId: b.project_id ?? null,
    projectName: b.project_id ? (names.get(b.project_id)?.name ?? null) : null,
    taskId: b.task_id ?? null,
    startAt: b.start_at,
    endAt: b.end_at,
    kind: b.kind,
    protected: b.protected,
    localDate: localDateOf(b.start_at, tz),
    localStart: localTimeOf(b.start_at, tz),
    localEnd: localTimeOf(b.end_at, tz),
  });

  const created = v.diff.created.map((c) => ({
    ...draft(c),
    ref: c.ref,
    templateId: upserts[Number(c.ref.slice(4))]?.templateId ?? null,
  }));
  const moved = v.diff.moved.map((m) => ({
    id: m.id,
    before: blockOut(v.rowsById.get(m.id)!, tz, names),
    after: draft(m.after),
    timeChanged: m.time_changed,
  }));
  const deleted = v.diff.deleted.map((d) => blockOut(v.rowsById.get(d.id)!, tz, names));

  const anchor =
    args.date !== undefined
      ? localDayRange(args.date, tz).start_at
      : (created[0]?.startAt ?? moved[0]?.after.startAt ?? deleted[0]?.startAt ?? now.toISOString());
  const careerShare = weekCareerShare(db, anchor, {
    add: [...v.diff.created.map((c) => c), ...v.diff.moved.map((m) => m.after)],
    removeIds: [...v.diff.deleted.map((d) => d.id), ...v.diff.moved.map((m) => m.id)],
  });

  const parts = [
    created.length && `${created.length} new`,
    moved.length && `${moved.length} moved`,
    deleted.length && `${deleted.length} removed`,
  ].filter(Boolean);
  const summary =
    (parts.length ? parts.join(', ') : 'No changes') +
    (v.errors.length ? ` · ${v.errors.length} problem${v.errors.length > 1 ? 's' : ''}` : '');

  return {
    proposalId: newId(now.getTime()),
    source: given ? 'given' : 'template',
    ok: v.ok,
    errors: v.errors,
    changeCount: v.changeCount,
    needsPreview: v.needsPreview,
    created,
    moved,
    deleted,
    unchanged: v.diff.unchanged,
    apply: { upserts, deletes, ...(reason ? { reason } : {}) },
    careerShare,
    template,
    summary,
  };
}
