/**
 * Parse + validate an `.anios.json` document without touching the database:
 * JSON syntax → Zod schema → timezone normalisation (→ UTC ISO) → static ref graph checks.
 * Every problem is reported with a precise path such as `operations[3].data.start_at`.
 */
import { type z } from 'zod';
import {
  AniosFile,
  OPERATION_NAMES,
  type AniosFileParsed,
  type AttachmentEntry,
  type OpName,
  type OperationParsed,
} from './schema';
import { endOfLocalDayUtcIso, isValidDateString, toUtcIso } from './time';

export interface ImportIssue {
  /** e.g. "operations[3].data.start_at" ("" = whole file) */
  path: string;
  code: string;
  message: string;
}

export type NormalizedFile = AniosFileParsed;

export type ValidationResult =
  { ok: true; file: NormalizedFile; warnings: ImportIssue[] } | { ok: false; errors: ImportIssue[] };

export function formatPath(path: readonly PropertyKey[]): string {
  let out = '';
  for (const seg of path) {
    if (typeof seg === 'number') out += `[${seg}]`;
    else out += out ? `.${String(seg)}` : String(seg);
  }
  return out;
}

function zodIssues(error: z.ZodError, raw: unknown): ImportIssue[] {
  const issues: ImportIssue[] = [];
  for (const issue of error.issues) {
    const path = formatPath(issue.path);
    // Friendlier message for an unknown / missing `op` in the discriminated union.
    const isOpUnion =
      issue.code === 'invalid_union' &&
      issue.path[0] === 'operations' &&
      (issue.path.length === 2 || (issue.path.length === 3 && issue.path[2] === 'op'));
    if (isOpUnion) {
      const opPath = issue.path.slice(0, 2);
      const opValue = getAt(raw, [...opPath, 'op']);
      issues.push({
        path: `${formatPath(opPath)}.op`,
        code: 'unknown_op',
        message:
          opValue === undefined
            ? `Missing "op". Supported ops: ${OPERATION_NAMES.join(', ')}`
            : `Unknown op ${JSON.stringify(opValue)}. Supported ops: ${OPERATION_NAMES.join(', ')}`,
      });
      continue;
    }
    issues.push({ path, code: issue.code, message: issue.message });
  }
  return issues;
}

function getAt(obj: unknown, path: readonly PropertyKey[]): unknown {
  let cur: unknown = obj;
  for (const seg of path) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<PropertyKey, unknown>)[seg];
  }
  return cur;
}

/** Normalise one op's date-times to UTC ISO in place (on a copy). */
function normalizeOp(op: OperationParsed, index: number, tz: string, errors: ImportIssue[]): OperationParsed {
  const base = `operations[${index}].data`;
  const conv = (field: string, value: string | undefined): string | undefined => {
    if (value === undefined) return undefined;
    try {
      return toUtcIso(value, tz);
    } catch (e) {
      errors.push({ path: `${base}.${field}`, code: 'invalid_datetime', message: (e as Error).message });
      return value;
    }
  };
  const order = (startField: string, endField: string, start?: string, end?: string) => {
    if (start && end && Date.parse(end) <= Date.parse(start)) {
      errors.push({
        path: `${base}.${endField}`,
        code: 'invalid_range',
        message: `${endField} must be after ${startField}`,
      });
    }
  };
  switch (op.op) {
    case 'create_task': {
      const d = { ...op.data };
      if (d.due_at !== undefined) {
        d.due_at = isValidDateString(d.due_at) ? endOfLocalDayUtcIso(d.due_at, tz) : conv('due_at', d.due_at);
      }
      d.completed_at = conv('completed_at', d.completed_at);
      if (d.completed_at === undefined) delete d.completed_at;
      return { ...op, data: d };
    }
    case 'create_block': {
      const d = {
        ...op.data,
        start_at: conv('start_at', op.data.start_at)!,
        end_at: conv('end_at', op.data.end_at)!,
      };
      order('start_at', 'end_at', d.start_at, d.end_at);
      return { ...op, data: d };
    }
    case 'record_checkin': {
      const d = {
        ...op.data,
        period_start: conv('period_start', op.data.period_start)!,
        period_end: conv('period_end', op.data.period_end)!,
      };
      order('period_start', 'period_end', d.period_start, d.period_end);
      return { ...op, data: d };
    }
    case 'capture_text': {
      const d = { ...op.data };
      if (d.captured_at !== undefined) d.captured_at = conv('captured_at', d.captured_at);
      return { ...op, data: d };
    }
    default:
      return op;
  }
}

/** Reject absolute paths, "..", backslashes and empty segments in bundle paths. */
export function isSafeBundlePath(p: string): boolean {
  if (p.startsWith('/') || p.includes('\\') || /^[A-Za-z]:/.test(p)) return false;
  const segs = p.split('/');
  return segs.every((s) => s !== '' && s !== '.' && s !== '..');
}

const REF_FIELD_TARGET: Record<string, { field: string; target: OpName | 'attachment' }[]> = {
  create_task: [{ field: 'goal_ref', target: 'create_goal' }],
  create_block: [{ field: 'task_ref', target: 'create_task' }],
  record_checkin: [{ field: 'task_ref', target: 'create_task' }],
  log_goal_progress: [
    { field: 'goal_ref', target: 'create_goal' },
    { field: 'evidence_task_ref', target: 'create_task' },
  ],
  capture_text: [{ field: 'attachment_ref', target: 'attachment' }],
};

function checkRefs(file: NormalizedFile, errors: ImportIssue[], warnings: ImportIssue[]): void {
  const defined = new Map<string, { index: number; op: OpName }>();
  file.operations.forEach((op, i) => {
    if (!op.ref) return;
    const prev = defined.get(op.ref);
    if (prev) {
      errors.push({
        path: `operations[${i}].ref`,
        code: 'duplicate_ref',
        message: `ref "${op.ref}" is already used by operations[${prev.index}]`,
      });
    } else defined.set(op.ref, { index: i, op: op.op });
  });

  const attachments = new Map<string, AttachmentEntry>();
  (file.attachments ?? []).forEach((a, i) => {
    if (attachments.has(a.ref)) {
      errors.push({
        path: `attachments[${i}].ref`,
        code: 'duplicate_ref',
        message: `attachment ref "${a.ref}" is used twice`,
      });
    }
    if (defined.has(a.ref)) {
      errors.push({
        path: `attachments[${i}].ref`,
        code: 'duplicate_ref',
        message: `attachment ref "${a.ref}" clashes with an operation ref`,
      });
    }
    if (!isSafeBundlePath(a.path)) {
      errors.push({
        path: `attachments[${i}].path`,
        code: 'unsafe_path',
        message: `Unsafe attachment path "${a.path}"`,
      });
    }
    attachments.set(a.ref, a);
  });

  const usedAttachments = new Set<string>();
  file.operations.forEach((op, i) => {
    for (const { field, target } of REF_FIELD_TARGET[op.op] ?? []) {
      const value = (op.data as Record<string, unknown>)[field];
      if (typeof value !== 'string') continue;
      const path = `operations[${i}].data.${field}`;
      if (target === 'attachment') {
        if (!attachments.has(value)) {
          errors.push({
            path,
            code: 'unknown_ref',
            message: `No attachment with ref "${value}" in the attachments list`,
          });
        }
        usedAttachments.add(value);
        continue;
      }
      const def = defined.get(value);
      if (!def) {
        errors.push({ path, code: 'unknown_ref', message: `ref "${value}" is not defined in this file` });
      } else if (def.index >= i) {
        errors.push({
          path,
          code: 'forward_ref',
          message: `ref "${value}" is defined later (operations[${def.index}]); refs must point to earlier operations`,
        });
      } else if (def.op !== target) {
        errors.push({
          path,
          code: 'ref_type_mismatch',
          message: `ref "${value}" points to a ${def.op} op (operations[${def.index}]) but ${field} needs ${target}`,
        });
      }
    }
  });

  (file.attachments ?? []).forEach((a, i) => {
    if (!usedAttachments.has(a.ref)) {
      warnings.push({
        path: `attachments[${i}]`,
        code: 'unused_attachment',
        message: `Attachment "${a.ref}" is not used by any operation and will be ignored`,
      });
    }
  });

  // Project names declared by create_project must be declared before they are used.
  const declared = new Map<string, number>();
  file.operations.forEach((op, i) => {
    if (op.op !== 'create_project') return;
    const key = op.data.name.toLowerCase();
    const prev = declared.get(key);
    if (prev !== undefined) {
      errors.push({
        path: `operations[${i}].data.name`,
        code: 'duplicate_project',
        message: `Project "${op.data.name}" is already created by operations[${prev}]`,
      });
    } else declared.set(key, i);
  });
  file.operations.forEach((op, i) => {
    if (op.op === 'create_project') return;
    const name = (op.data as { project?: string }).project;
    if (!name) return;
    const at = declared.get(name.toLowerCase());
    if (at !== undefined && at > i) {
      errors.push({
        path: `operations[${i}].data.project`,
        code: 'forward_ref',
        message: `Project "${name}" is created later by operations[${at}]; move that create_project op earlier`,
      });
    }
  });
}

/** Validate a document given as JSON text or an already-parsed value. */
export function validateAniosFile(input: string | unknown): ValidationResult {
  let raw: unknown = input;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input.replace(/^\uFEFF/, ''));
    } catch (e) {
      return {
        ok: false,
        errors: [{ path: '', code: 'invalid_json', message: `Not valid JSON: ${(e as Error).message}` }],
      };
    }
  }
  if (raw && typeof raw === 'object' && 'schema_version' in raw) {
    const v = (raw as { schema_version: unknown }).schema_version;
    if (v !== '1.0') {
      return {
        ok: false,
        errors: [
          {
            path: 'schema_version',
            code: 'unsupported_version',
            message: `Unsupported schema_version ${JSON.stringify(v)}; this app reads "1.0"`,
          },
        ],
      };
    }
  }
  const parsed = AniosFile.safeParse(raw);
  if (!parsed.success) return { ok: false, errors: zodIssues(parsed.error, raw) };

  const errors: ImportIssue[] = [];
  const warnings: ImportIssue[] = [];
  const file: NormalizedFile = {
    ...parsed.data,
    operations: parsed.data.operations.map((op, i) => normalizeOp(op, i, parsed.data.timezone, errors)),
  };
  checkRefs(file, errors, warnings);
  if (file.operations.length === 0) {
    warnings.push({
      path: 'operations',
      code: 'empty',
      message: 'The file has no operations; nothing will change',
    });
  }
  return errors.length ? { ok: false, errors } : { ok: true, file, warnings };
}
