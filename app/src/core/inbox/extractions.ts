/**
 * AI extraction result → `extractions` rows, and accepted extraction → the command that creates the record.
 *
 * Payloads are stored camelCase with project names resolved to ids (the AI only sees names). Fingerprint
 * = hash(type + normalized title + inbox_item_id) (SPEC §7.5, `@core/logic` extractionFingerprint).
 */
import type { InboxExtraction } from '../ai/prompts/inbox';
import { extractionFingerprint } from '../logic/fingerprint';

export type ExtractionType = 'task' | 'goal' | 'event' | 'update';

export interface ExtractionDraft {
  type: ExtractionType;
  title: string;
  payload: Record<string, unknown>;
}

export interface ProjectLite {
  id: string;
  name: string;
}

const clean = <T extends Record<string, unknown>>(o: T): Record<string, unknown> =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null));

export function projectIdFor(projects: ProjectLite[], name: string | null | undefined): string | null {
  if (!name) return null;
  const n = name.trim().toLowerCase();
  return projects.find((p) => p.name.toLowerCase() === n)?.id ?? null;
}

/** Map the provider's structured output to extraction drafts. */
export function draftsFromExtraction(value: InboxExtraction, projects: ProjectLite[]): ExtractionDraft[] {
  const out: ExtractionDraft[] = [];
  for (const t of value.tasks) {
    out.push({
      type: 'task',
      title: t.title,
      payload: clean({
        title: t.title,
        nextAction: t.next_action,
        doneWhen: t.done_when,
        projectId: projectIdFor(projects, t.project),
        project: t.project,
        goalId: t.goal,
        estimateMin: t.estimate_min,
        priority: t.priority,
        dueAt: t.due_at,
        evidence: t.evidence,
      }),
    });
  }
  for (const g of value.goals) {
    out.push({
      type: 'goal',
      title: g.title,
      payload: clean({
        title: g.title,
        kind: g.kind,
        targetValue: g.target_value,
        unit: g.unit,
        deadline: g.deadline,
        projectId: projectIdFor(projects, g.project),
        project: g.project,
        weeklyCommitMinutes: g.weekly_commit_minutes,
        evidence: g.evidence,
      }),
    });
  }
  for (const e of value.events) {
    out.push({
      type: 'event',
      title: e.title,
      payload: clean({
        title: e.title,
        startAt: e.start_at,
        endAt: e.end_at,
        projectId: projectIdFor(projects, e.project),
        project: e.project,
        kind: e.kind,
        evidence: e.evidence,
      }),
    });
  }
  for (const u of value.updates) {
    out.push({
      type: 'update',
      title: u.target_title,
      payload: clean({
        title: u.target_title,
        targetType: u.target_type,
        targetId: u.target_id,
        kind: u.kind,
        valueDelta: u.value_delta,
        note: u.note,
        evidence: u.evidence,
      }),
    });
  }
  return out.filter((d) => d.title.trim());
}

export function fingerprintOf(type: ExtractionType, title: string, inboxItemId: string): string {
  return extractionFingerprint(type, title, inboxItemId);
}

/** Short human summary of extractions (used as the "what was read" text for screenshots). */
export function summarizeDrafts(drafts: ExtractionDraft[]): string {
  return drafts
    .map((d) => {
      const ev = typeof d.payload.evidence === 'string' ? ` — "${d.payload.evidence}"` : '';
      return `${d.type}: ${d.title}${ev}`;
    })
    .join('\n');
}
