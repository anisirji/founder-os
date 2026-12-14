import type { DiffChangeVM } from '../../types';

/**
 * Diff rows for a preview card from a propose_schedule output / apply_schedule input. The plan domain's
 * propose_schedule returns `{ created, moved, deleted, … }`; older / generic shapes
 * `{ changes|diff|ops: [{ op, title }] }`, `{ upserts, deletes }` and `{ blocks }` are read too.
 */
export function diffRows(preview: unknown, input: unknown): DiffChangeVM[] {
  const src = planArrays(preview) ?? pickArray(preview) ?? planArrays(input) ?? pickArray(input) ?? [];
  return src.slice(0, 40).map((raw, i) => {
    const c = (raw ?? {}) as Record<string, unknown>;
    const op = String(c.op ?? c.kind ?? c.change ?? 'add').toLowerCase();
    const block = (c.block ?? c.after ?? c) as Record<string, unknown>;
    const before = (c.before ?? null) as Record<string, unknown> | null;
    return {
      id: String(c.id ?? block.id ?? i),
      op:
        op.startsWith('rem') || op.startsWith('del')
          ? 'remove'
          : op.startsWith('mov')
            ? 'move'
            : op.startsWith('upd')
              ? 'update'
              : 'add',
      title: String(block.title ?? c.title ?? 'Block'),
      projectId: (block.projectId ?? block.project_id ?? null) as string | null,
      ...(before ? { before: range(before) } : {}),
      ...(range(block) ? { after: range(block) } : {}),
      ...(c.locked || block.protected ? { locked: true } : {}),
    } satisfies DiffChangeVM;
  });
}

/** `{ created, moved, deleted }` (propose_schedule) or `{ upserts, deletes }` → op-tagged rows. */
function planArrays(v: unknown): unknown[] | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const tag = (k: string, op: string) =>
    Array.isArray(o[k])
      ? (o[k] as unknown[]).map((x) =>
          x && typeof x === 'object' ? { op, ...(x as object) } : { op, id: x, title: String(x) },
        )
      : [];
  const rows = [
    ...tag('created', 'add'),
    ...tag('moved', 'move'),
    ...tag('deleted', 'remove'),
    ...tag('upserts', 'add'),
    ...tag('deletes', 'remove'),
  ];
  return rows.length ? rows : null;
}

function pickArray(v: unknown): unknown[] | null {
  if (Array.isArray(v)) return v;
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  for (const k of ['changes', 'diff', 'ops', 'blocks', 'items'])
    if (Array.isArray(o[k])) return o[k] as unknown[];
  return null;
}

function range(b: Record<string, unknown>): string | undefined {
  const s = b.startAt ?? b.start_at ?? b.start;
  const e = b.endAt ?? b.end_at ?? b.end;
  if (typeof s !== 'string' || typeof e !== 'string') return undefined;
  const f = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime())
      ? iso
      : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  return `${f(s)}–${f(e)}`;
}
