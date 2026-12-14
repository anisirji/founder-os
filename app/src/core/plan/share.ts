/**
 * Planned career share (DECISIONS §23): career minutes / planned work minutes of a set of blocks.
 * Work = every current block except breaks (fixed, flexible, meeting), matching A-02. Blocks without a
 * project count as work but not as career.
 */
import type { Db } from '../db/client';
import { getPreference } from '../preferences/read';
import { localWeekRange, minutesBetween, type PlanBlock as LogicBlock } from '../logic';
import { currentBlocksIn, projectInfo, toLogicBlock } from './blocks';

export interface CareerShare {
  /** UTC range the share was computed over (the local Mon–Sun week) */
  from: string;
  to: string;
  careerMin: number;
  workMin: number;
  /** 0..1, null when nothing is planned */
  share: number | null;
  target: number;
  belowTarget: boolean;
  warning: string | null;
}

type ShareBlock = Pick<LogicBlock, 'start_at' | 'end_at' | 'kind' | 'project_id'>;

export function shareOf(
  blocks: readonly ShareBlock[],
  areaOf: (projectId: string | null | undefined) => 'career' | 'business' | null,
  range: { from: string; to: string },
  target: number,
): CareerShare {
  let careerMin = 0;
  let workMin = 0;
  const fromMs = Date.parse(range.from);
  const toMs = Date.parse(range.to);
  for (const b of blocks) {
    if (b.kind === 'break') continue;
    const s = Math.max(Date.parse(b.start_at), fromMs);
    const e = Math.min(Date.parse(b.end_at), toMs);
    if (e <= s) continue;
    const m = minutesBetween(new Date(s).toISOString(), new Date(e).toISOString());
    workMin += m;
    if (areaOf(b.project_id) === 'career') careerMin += m;
  }
  const share = workMin > 0 ? careerMin / workMin : null;
  const belowTarget = share !== null && share + 1e-9 < target;
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  return {
    from: range.from,
    to: range.to,
    careerMin,
    workMin,
    share,
    target,
    belowTarget,
    warning: belowTarget
      ? `Planned career share this week is ${pct(share!)}, below the ${pct(target)} target.`
      : null,
  };
}

/**
 * Career share of the local week containing `anchorIso`, over the current plan with `changes` applied
 * (created / moved blocks added, deleted or replaced ones removed).
 */
export function weekCareerShare(
  db: Db,
  anchorIso: string,
  changes: { add?: ShareBlock[]; removeIds?: string[] } = {},
): CareerShare {
  const tz = getPreference(db, 'work.timezone');
  const week = localWeekRange(anchorIso, tz, 1);
  const remove = new Set(changes.removeIds ?? []);
  const blocks: ShareBlock[] = [
    ...currentBlocksIn(db, week.start_at, week.end_at)
      .filter((b) => !remove.has(b.id))
      .map(toLogicBlock),
    ...(changes.add ?? []),
  ];
  const projects = projectInfo(db);
  return shareOf(
    blocks,
    (id) => (id ? (projects.get(id)?.area ?? null) : null),
    { from: week.start_at, to: week.end_at },
    getPreference(db, 'allocation.career_target'),
  );
}
