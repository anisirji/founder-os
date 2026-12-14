/**
 * Pure mapping from Founder OS view-models to FullCalendar event inputs for the two-lane timeline.
 *
 * Two-lane approach (see README "Two-lane timeline"): every timed event carries a lane class
 * (`ani-lane-plan` / `ani-lane-rec`) plus a track class (`ani-trk-<i>-<n>`). FullCalendar still computes
 * its own overlap layout and writes it as inline `inset-inline` on the event *harness* (the event's
 * direct parent). timeline.css overrides that harness position with `:has(> .ani-lane-…)` + `!important`,
 * pinning plan events to the left half and recorded events to the right half of each day column. Tracks
 * split a lane further only when events in the *same* lane overlap. No premium (resource) plugin needed.
 */
import type { EventInput } from '@fullcalendar/react';
import { findProject } from '../../lib/projects';
import type {
  ActivitySource,
  GhostBlockVM,
  PlanBlockKind,
  PlanBlockVM,
  ProjectRef,
  RecordedSegmentVM,
  ScheduleProposalVM,
} from '../../types';

export const MAX_TRACKS = 3;

export type LaneKind = 'plan' | 'recorded' | 'superseded' | 'ghost';

export interface LaneEventProps {
  lane: LaneKind;
  refId: string;
  /** project id (null when none) */
  projectId?: string | null;
  colorKey: string;
  projectName: string;
  kind?: PlanBlockKind;
  source?: ActivitySource;
  locked?: boolean;
  protectedBlock?: boolean;
  google?: boolean;
  ghostChange?: GhostBlockVM['change'];
  dimmed?: boolean;
}

interface Span {
  id: string;
  start: number;
  end: number;
}

/**
 * Greedy interval-graph colouring: overlapping clusters get tracks 0..n-1, capped at MAX_TRACKS
 * (extra events share the last track rather than becoming unreadably thin).
 */
export function assignTracks(
  items: { id: string; start: string; end: string }[],
): Map<string, { track: number; tracks: number }> {
  const spans: Span[] = items
    .map((i) => ({ id: i.id, start: Date.parse(i.start), end: Date.parse(i.end) }))
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const out = new Map<string, { track: number; tracks: number }>();
  let cluster: { span: Span; track: number }[] = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    const n = Math.min(MAX_TRACKS, Math.max(1, ...cluster.map((c) => c.track + 1)));
    for (const c of cluster) out.set(c.span.id, { track: Math.min(c.track, n - 1), tracks: n });
    cluster = [];
  };
  for (const s of spans) {
    if (s.start >= clusterEnd && cluster.length) flush();
    const trackEnds: number[] = [];
    for (const c of cluster) trackEnds[c.track] = Math.max(trackEnds[c.track] ?? -Infinity, c.span.end);
    let track = trackEnds.findIndex((end) => end <= s.start);
    if (track === -1) track = trackEnds.length;
    cluster.push({ span: s, track });
    clusterEnd = Math.max(clusterEnd, s.end);
  }
  if (cluster.length) flush();
  return out;
}

export interface BuildEventsInput {
  planBlocks: PlanBlockVM[];
  recorded: RecordedSegmentVM[];
  superseded?: PlanBlockVM[];
  proposal?: ScheduleProposalVM | null;
  showOriginal?: boolean;
  projects: ProjectRef[];
  /** Let the user drag/resize fixed and protected blocks (the caller asks for confirmation). */
  lockedEditable?: boolean;
}

const isLocked = (b: Pick<PlanBlockVM, 'kind' | 'protected' | 'calendarSource'>) =>
  b.kind === 'fixed' || !!b.protected || b.calendarSource === 'google';

/** Build the timed events for timeGrid day/week. */
export function buildTimelineEvents({
  planBlocks,
  recorded,
  superseded = [],
  proposal,
  showOriginal,
  projects,
  lockedEditable = false,
}: BuildEventsInput): EventInput[] {
  const events: EventInput[] = [];
  const color = (id: string | null) => {
    const p = findProject(projects, id);
    return { colorKey: p?.colorKey ?? 'unknown', projectName: p?.name ?? 'No project' };
  };
  const replaced = new Set((proposal?.blocks ?? []).map((g) => g.replacesId).filter(Boolean) as string[]);

  // Overlays (original plan, AI ghosts) share the plan lane's tracks, so an overlay sits *beside* the
  // block it differs from instead of on top of it.
  const visibleSuperseded = showOriginal ? superseded : [];
  const ghosts = proposal?.blocks ?? [];
  const planTracks = assignTracks([
    ...planBlocks.map((b) => ({ id: `plan:${b.id}`, start: b.start, end: b.end })),
    ...visibleSuperseded.map((b) => ({ id: `sup:${b.id}`, start: b.start, end: b.end })),
    ...ghosts.map((b) => ({ id: `ghost:${b.id}`, start: b.start, end: b.end })),
  ]);
  const trackOf = (id: string) => planTracks.get(id) ?? { track: 0, tracks: 1 };

  for (const b of planBlocks) {
    const t = trackOf(`plan:${b.id}`);
    const locked = isLocked(b);
    const props: LaneEventProps = {
      lane: 'plan',
      refId: b.id,
      projectId: b.projectId,
      ...color(b.projectId),
      kind: b.kind,
      locked,
      protectedBlock: !!b.protected,
      google: b.calendarSource === 'google',
      dimmed: replaced.has(b.id),
    };
    events.push({
      id: `plan:${b.id}`,
      title: b.title,
      start: b.start,
      end: b.end,
      startEditable: !locked || lockedEditable,
      durationEditable: !locked || lockedEditable,
      className: cls('plan', t, {
        'ani-locked': locked,
        'ani-dimmed': props.dimmed,
        'ani-break': b.kind === 'break',
      }),
      extendedProps: props,
    });
  }

  const recTracks = assignTracks(recorded);
  for (const r of recorded) {
    const t = recTracks.get(r.id) ?? { track: 0, tracks: 1 };
    events.push({
      id: `rec:${r.id}`,
      title: r.label,
      start: r.start,
      end: r.end,
      editable: false,
      className: cls('rec', t, { [`ani-src-${r.source}`]: true }),
      extendedProps: {
        lane: 'recorded',
        refId: r.id,
        projectId: r.projectId,
        ...color(r.source === 'unknown' ? null : r.projectId),
        source: r.source,
      } satisfies LaneEventProps,
    });
  }

  for (const s of visibleSuperseded) {
    events.push({
      id: `sup:${s.id}`,
      title: s.title,
      start: s.start,
      end: s.end,
      editable: false,
      className: cls('plan', trackOf(`sup:${s.id}`), { 'ani-superseded': true }),
      extendedProps: {
        lane: 'superseded',
        refId: s.id,
        projectId: s.projectId,
        ...color(s.projectId),
        kind: s.kind,
      } satisfies LaneEventProps,
    });
  }

  // 'remove' ghosts dim the block they replace and sit beside it as a struck-through marker.
  for (const g of ghosts) {
    events.push({
      id: `ghost:${g.id}`,
      title: g.title,
      start: g.start,
      end: g.end,
      editable: false,
      className: cls('plan', trackOf(`ghost:${g.id}`), {
        'ani-ghost': true,
        'ani-ghost-remove': g.change === 'remove',
      }),
      extendedProps: {
        lane: 'ghost',
        refId: g.id,
        projectId: g.projectId,
        ...color(g.projectId),
        kind: g.kind,
        ghostChange: g.change,
      } satisfies LaneEventProps,
    });
  }
  return events;
}

function cls(
  lane: 'plan' | 'rec',
  t: { track: number; tracks: number },
  extra: Record<string, boolean | undefined>,
): string {
  return [
    'ani-ev',
    `ani-lane-${lane}`,
    `ani-trk-${t.track}-${t.tracks}`,
    ...Object.entries(extra)
      .filter(([, v]) => v)
      .map(([k]) => k),
  ].join(' ');
}

/* ------------------------------------------------------------------ Month summaries */

export interface DaySummary {
  date: string; // yyyy-mm-dd local
  planMin: number;
  recordedMin: number;
  plan: { colorKey: string; min: number }[];
  recorded: { colorKey: string; min: number; source: ActivitySource }[];
}

function localDay(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Month view shows one compact plan-vs-recorded summary per day instead of individual blocks. */
export function buildMonthSummaries(
  planBlocks: PlanBlockVM[],
  recorded: RecordedSegmentVM[],
  projects: ProjectRef[],
): EventInput[] {
  const days = new Map<string, DaySummary>();
  const get = (d: string) => {
    let s = days.get(d);
    if (!s) days.set(d, (s = { date: d, planMin: 0, recordedMin: 0, plan: [], recorded: [] }));
    return s;
  };
  const key = (id: string | null) => findProject(projects, id)?.colorKey ?? 'unknown';
  const mins = (a: string, b: string) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 60000));
  for (const b of planBlocks) {
    if (b.kind === 'break') continue;
    const s = get(localDay(b.start));
    const m = mins(b.start, b.end);
    s.planMin += m;
    addTo(s.plan, key(b.projectId), m);
  }
  for (const r of recorded) {
    const s = get(localDay(r.start));
    const m = mins(r.start, r.end);
    if (r.source !== 'unknown') s.recordedMin += m;
    const ck = r.source === 'unknown' ? 'unknown' : key(r.projectId);
    const existing = s.recorded.find((x) => x.colorKey === ck);
    if (existing) existing.min += m;
    else s.recorded.push({ colorKey: ck, min: m, source: r.source });
  }
  return [...days.values()].map((s) => ({
    id: `sum:${s.date}`,
    start: s.date,
    allDay: true,
    editable: false,
    title: `Plan ${s.planMin}m, recorded ${s.recordedMin}m`,
    className: 'ani-month-summary',
    extendedProps: { summary: s },
  }));
}

function addTo(list: { colorKey: string; min: number }[], colorKey: string, min: number) {
  const e = list.find((x) => x.colorKey === colorKey);
  if (e) e.min += min;
  else list.push({ colorKey, min });
}

/** Parse FullCalendar's prefixed event id back into a lane reference. */
export function parseEventId(id: string): { lane: LaneKind; id: string } | null {
  const [prefix, ...rest] = id.split(':');
  const ref = rest.join(':');
  switch (prefix) {
    case 'plan':
      return { lane: 'plan', id: ref };
    case 'rec':
      return { lane: 'recorded', id: ref };
    case 'sup':
      return { lane: 'superseded', id: ref };
    case 'ghost':
      return { lane: 'ghost', id: ref };
    default:
      return null;
  }
}
