/** Pure mappers: inbox command outputs → UI kit view models. */
import type { CommandOutput } from '@shared/commands';
import { formatMinutes } from '../../lib/format';
import type { ExtractionVM, InboxItemVM, InboxOriginal } from '../../types';

type ListRow = CommandOutput<'list_inbox'>[number];
type Detail = CommandOutput<'get_inbox_item'>;
type Extraction = Detail['extractions'][number];

const KIND_LABEL = { text: 'Note', audio: 'Voice note', image: 'Image', file: 'File' } as const;

const firstLine = (s: string | null | undefined) =>
  s
    ?.split('\n')
    .map((l) => l.trim())
    .find(Boolean) ?? '';

/** "just now", "5 min ago", "14:05", "12 Dec 14:05" */
export function relativeLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const diff = (now.getTime() - d.getTime()) / 60_000;
  if (diff < 1) return 'just now';
  if (diff < 60) return `${Math.floor(diff)} min ago`;
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.toDateString() === now.toDateString()) return hm;
  return `${d.getDate()} ${d.toLocaleString('en-GB', { month: 'short' })} ${hm}`;
}

export function toItemVM(r: ListRow | Detail['item'], now?: Date): InboxItemVM {
  const preview = firstLine(r.rawText) || firstLine(r.transcript) || r.originalName || KIND_LABEL[r.kind];
  return {
    id: r.id,
    kind: r.kind,
    preview,
    createdLabel: relativeLabel(r.createdAt, now),
    status: r.status,
    ...(r.error ? { error: r.error } : {}),
    ...('proposedCount' in r && r.proposedCount ? { extractionCount: r.proposedCount } : {}),
    ...(r.durationMs ? { durationSec: Math.round(r.durationMs / 1000) } : {}),
  };
}

const sizeLabel = (n: number | null) =>
  n == null
    ? ''
    : n < 1024 * 1024
      ? `${Math.max(1, Math.round(n / 1024))} KB`
      : `${(n / 1024 / 1024).toFixed(1)} MB`;

export function toOriginal(item: Detail['item'], url: string | null): InboxOriginal {
  switch (item.kind) {
    case 'audio':
      return url
        ? {
            kind: 'audio',
            url,
            ...(item.durationMs ? { durationSec: item.durationMs / 1000 } : {}),
            ...(item.transcript ? { transcript: item.transcript } : {}),
          }
        : { kind: 'text', text: item.transcript ?? item.rawText ?? 'Loading audio…' };
    case 'image':
      return url
        ? {
            kind: 'image',
            url,
            alt: item.originalName ?? 'Captured image',
            ...(item.transcript ? { ocrText: item.transcript } : {}),
          }
        : { kind: 'text', text: item.transcript ?? item.rawText ?? 'Loading image…' };
    case 'file':
      return { kind: 'file', name: item.originalName ?? 'File', sizeLabel: sizeLabel(item.sizeBytes) };
    default:
      return { kind: 'text', text: item.rawText ?? '' };
  }
}

const ENTITY_LABEL: Record<string, string> = {
  create_task: 'task',
  create_goal: 'goal',
  create_block: 'block',
  log_goal_progress: 'progress entry',
  complete_task: 'task update',
  set_goal_status: 'goal update',
};

const localTime = (iso: unknown) => {
  if (typeof iso !== 'string' || Number.isNaN(Date.parse(iso))) return null;
  const d = new Date(iso);
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export function toExtractionVM(x: Extraction): ExtractionVM {
  const p = x.payload;
  const fields: { label: string; value: string }[] = [];
  if (typeof p.estimateMin === 'number')
    fields.push({ label: 'Estimate', value: formatMinutes(p.estimateMin) });
  const due = localTime(p.dueAt);
  if (due) fields.push({ label: 'Due', value: due });
  const start = localTime(p.startAt);
  if (start) fields.push({ label: 'When', value: start });
  if (typeof p.deadline === 'string') fields.push({ label: 'Deadline', value: p.deadline });
  if (typeof p.targetValue === 'number')
    fields.push({
      label: 'Target',
      value: `${p.targetValue}${typeof p.unit === 'string' ? ` ${p.unit}` : ''}`,
    });
  if (typeof p.valueDelta === 'number') fields.push({ label: 'Progress', value: `+${p.valueDelta}` });
  if (x.type === 'update' && typeof p.kind === 'string') fields.push({ label: 'Update', value: p.kind });
  const accepted = x.status === 'accepted';
  return {
    id: x.id,
    type: x.type,
    title: typeof p.title === 'string' ? p.title : '(untitled)',
    projectId: typeof p.projectId === 'string' ? p.projectId : null,
    fields,
    status: x.status,
    ...(accepted ? { createdEntityLabel: entityLabel(x) } : {}),
  };
}

function entityLabel(x: Extraction): string {
  const byType = { task: 'task', goal: 'goal', event: 'block', update: 'update' } as const;
  return ENTITY_LABEL[String(x.payload.command ?? '')] ?? byType[x.type];
}

/** Items that need the user's attention (the nav badge). */
export function attentionCount(rows: ListRow[]): number {
  return rows.filter(
    (r) => r.status === 'ready' || r.status === 'failed' || r.status === 'needs_key' || r.status === 'new',
  ).length;
}
