/**
 * Importer: source → validate → resolve refs / projects / attachments → preview → apply.
 *
 * Everything app-specific is injected through `ImporterDeps`. `apply` runs every command inside one
 * injected (synchronous, better-sqlite3 style) transaction, so any failure rolls the whole file back.
 */
import { ulid } from 'ulid';
import { BundleError, isZip, readBundle, sha256Hex } from './bundle';
import type { AnyCommandInput, StoredAttachment } from './commandInputs';
import { OPERATION_NAMES, type AttachmentEntry, type OpName, type OperationParsed } from './schema';
import { validateAniosFile, type ImportIssue, type NormalizedFile } from './validate';

// ── Injected interfaces ─────────────────────────────────────────────────────────────────────────

export type CommandResultLike =
  | { ok: true; data: unknown; changes?: unknown[]; undoToken?: string }
  | { ok: false; error: { code: string; message: string; field?: string } };

export interface ImportCommandContext {
  actor: 'import';
  batchId: string;
}

export interface ImportRecord {
  import_id: string;
  file_name: string | null;
  /** UTC ISO */
  applied_at: string;
  batch_id: string;
  summary: {
    text: string;
    counts: Record<OpName, number>;
    source: NormalizedFile['source'];
    new_projects: string[];
  };
}

export interface ImporterDeps {
  /** Dispatch to the command bus. Must run synchronously inside the surrounding transaction. */
  runCommand(name: OpName, input: AnyCommandInput, ctx: ImportCommandContext): CommandResultLike;
  /** Run `fn` in one DB transaction; throw → rollback (e.g. `(fn) => db.transaction(fn)()`). */
  transaction<T>(fn: () => T): T;
  /** True when `imports` already has this import_id. */
  hasImport(importId: string): boolean;
  /** Insert the `imports` row. Called inside the transaction after all ops succeeded. */
  recordImport(record: ImportRecord): void;
  /** Case-insensitive lookup of a non-deleted project by name. */
  findProjectByName(name: string): { id: string; name: string } | undefined;
  /** Case-insensitive lookup of an existing goal by title (for log_goal_progress.goal). */
  findGoalByTitle?(title: string): { id: string; title: string } | undefined;
  /** Optional existence check for raw ids used in files (task_id, goal_id, evidence_id). */
  entityExists?(kind: 'task' | 'goal' | 'evidence', id: string): boolean;
  /** Persist a verified attachment (e.g. to attachments/YYYY/MM/<ulid>.<ext>) and return its stored path. */
  storeAttachment?(file: {
    ref: string;
    original_name: string;
    bytes: Uint8Array;
    sha256: string;
    media_type?: string;
  }): string;
  /** Delete a stored attachment after a rollback. */
  removeStoredAttachment?(path: string): void;
  /** Area for projects auto-created from an unknown name. Default "business". */
  newProjectArea?: 'career' | 'business';
  /** Id generator for batch ids. Default ulid(). */
  newId?(): string;
  now?(): Date;
  /** Pull the created entity id from a command's `data`. Default: `data.id`. */
  extractId?(op: OpName, data: unknown): string | undefined;
}

export interface ImportSource {
  /** Raw bytes (ZIP or JSON), JSON text, or an already-parsed object. */
  data: Uint8Array | string | object;
  fileName?: string;
  /** For a plain .anios.json with attachments: read a file relative to the JSON file's folder. */
  readFile?(relativePath: string): Uint8Array | undefined;
  /** ZIP uncompressed size cap. */
  maxBundleBytes?: number;
}

// ── Preview / plan types ────────────────────────────────────────────────────────────────────────

export interface PreviewOperation {
  index: number | null;
  op: OpName;
  label: string;
  /** "create" | "reuse" (existing project) */
  action: 'create' | 'reuse';
}

export interface ImportPreview {
  import_id: string;
  file_name: string | null;
  timezone: string;
  source: NormalizedFile['source'];
  already_imported: boolean;
  /** Counts of commands that will run (auto-created projects included in create_project). */
  counts: Record<OpName, number>;
  /** "Will create 6 tasks, 2 goals, 4 blocks; record 3 check-ins" */
  summary: string;
  new_projects: string[];
  warnings: ImportIssue[];
  notices: ImportIssue[];
  operations: PreviewOperation[];
}

interface Binding {
  field: string;
  key: string;
}

interface PlanStep {
  index: number | null;
  op: OpName;
  key: string;
  input: Record<string, unknown>;
  bind: Binding[];
  skip: boolean;
  attachmentRef?: string;
  label: string;
}

interface VerifiedAttachment {
  entry: AttachmentEntry;
  bytes: Uint8Array;
}

export interface ImportPlan {
  file: NormalizedFile;
  steps: PlanStep[];
  preset: Map<string, string>;
  attachments: Map<string, VerifiedAttachment>;
  preview: ImportPreview;
}

export type PrepareResult =
  | { ok: true; status: 'ready' | 'already_imported'; preview: ImportPreview; plan: ImportPlan }
  | { ok: false; status: 'invalid'; errors: ImportIssue[]; warnings: ImportIssue[] };

export type ApplyResult =
  | {
      status: 'applied';
      import_id: string;
      batch_id: string;
      counts: Record<OpName, number>;
      summary: string;
      created: { index: number | null; op: OpName; id?: string }[];
    }
  | { status: 'already_imported'; import_id: string; notice: string }
  | {
      status: 'failed';
      import_id: string;
      rolled_back: true;
      error: { index: number | null; op?: OpName; path: string; code: string; message: string };
    };

// ── Helpers ─────────────────────────────────────────────────────────────────────────────────────

export function emptyCounts(): Record<OpName, number> {
  return Object.fromEntries(OPERATION_NAMES.map((n) => [n, 0])) as Record<OpName, number>;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Will create 6 tasks, 2 goals, 4 blocks; record 1 check-in; …" */
export function summarize(counts: Record<OpName, number>): string {
  const create = [
    counts.create_project && plural(counts.create_project, 'project', 'projects'),
    counts.create_task && plural(counts.create_task, 'task', 'tasks'),
    counts.create_goal && plural(counts.create_goal, 'goal', 'goals'),
    counts.create_block && plural(counts.create_block, 'block', 'blocks'),
  ].filter(Boolean);
  const clauses: string[] = [];
  if (create.length) clauses.push(`create ${create.join(', ')}`);
  if (counts.record_checkin) clauses.push(`record ${plural(counts.record_checkin, 'check-in', 'check-ins')}`);
  if (counts.log_goal_progress) {
    clauses.push(`log ${plural(counts.log_goal_progress, 'goal progress entry', 'goal progress entries')}`);
  }
  if (counts.capture_text)
    clauses.push(`capture ${plural(counts.capture_text, 'inbox item', 'inbox items')}`);
  return clauses.length ? `Will ${clauses.join('; ')}` : 'Nothing to import';
}

function mediaKind(name: string, mediaType?: string): StoredAttachment['kind'] {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (mediaType?.startsWith('audio/') || ['m4a', 'mp3', 'wav', 'webm', 'aac', 'ogg'].includes(ext))
    return 'audio';
  if (mediaType?.startsWith('image/') || ['png', 'jpg', 'jpeg', 'heic', 'gif', 'webp'].includes(ext))
    return 'image';
  return 'file';
}

function opLabel(op: OperationParsed): string {
  switch (op.op) {
    case 'create_project':
      return op.data.name;
    case 'create_goal':
    case 'create_task':
      return op.data.title;
    case 'create_block':
      return op.data.title ?? `block ${op.data.start_at}`;
    case 'record_checkin':
      return op.data.label;
    case 'log_goal_progress':
      return `${op.data.value_delta >= 0 ? '+' : ''}${op.data.value_delta} on ${op.data.date}`;
    case 'capture_text':
      return op.data.text.length > 60 ? `${op.data.text.slice(0, 57)}...` : op.data.text;
  }
}

function strip<T extends Record<string, unknown>>(obj: T): T {
  for (const k of Object.keys(obj)) if (obj[k] === undefined) delete obj[k];
  return obj;
}

// ── Source loading ──────────────────────────────────────────────────────────────────────────────

interface LoadedSource {
  value: unknown;
  bundleFiles?: Map<string, Uint8Array>;
}

function loadSource(source: ImportSource): LoadedSource | ImportIssue {
  const { data } = source;
  if (data instanceof Uint8Array) {
    if (isZip(data)) {
      try {
        const b = readBundle(data, { maxTotalBytes: source.maxBundleBytes });
        return { value: b.manifestText, bundleFiles: b.files };
      } catch (e) {
        const code = e instanceof BundleError ? e.code : 'invalid_zip';
        return { path: '', code, message: (e as Error).message };
      }
    }
    return { value: new TextDecoder('utf-8').decode(data) };
  }
  return { value: data };
}

function verifyAttachments(
  file: NormalizedFile,
  loaded: LoadedSource,
  source: ImportSource,
  errors: ImportIssue[],
): Map<string, VerifiedAttachment> {
  const used = new Set<string>();
  for (const op of file.operations)
    if (op.op === 'capture_text' && op.data.attachment_ref) used.add(op.data.attachment_ref);
  const out = new Map<string, VerifiedAttachment>();
  (file.attachments ?? []).forEach((entry, i) => {
    if (!used.has(entry.ref)) return;
    const bytes = loaded.bundleFiles ? loaded.bundleFiles.get(entry.path) : source.readFile?.(entry.path);
    if (!bytes) {
      errors.push({
        path: `attachments[${i}].path`,
        code: 'missing_attachment',
        message: loaded.bundleFiles
          ? `"${entry.path}" is not in the ZIP bundle`
          : `Attachment "${entry.path}" was not found (import a ZIP bundle to include attachments)`,
      });
      return;
    }
    const actual = sha256Hex(bytes);
    if (actual !== entry.sha256.toLowerCase()) {
      errors.push({
        path: `attachments[${i}].sha256`,
        code: 'sha256_mismatch',
        message: `SHA-256 of "${entry.path}" is ${actual}, file says ${entry.sha256}`,
      });
      return;
    }
    if (entry.size !== undefined && entry.size !== bytes.length) {
      errors.push({
        path: `attachments[${i}].size`,
        code: 'size_mismatch',
        message: `"${entry.path}" is ${bytes.length} bytes, file says ${entry.size}`,
      });
      return;
    }
    out.set(entry.ref, { entry, bytes });
  });
  return out;
}

// ── Prepare (validate + resolve + preview) ──────────────────────────────────────────────────────

export function prepareImport(source: ImportSource, deps: ImporterDeps): PrepareResult {
  const loaded = loadSource(source);
  if ('code' in loaded) return { ok: false, status: 'invalid', errors: [loaded], warnings: [] };
  const v = validateAniosFile(loaded.value);
  if (!v.ok) return { ok: false, status: 'invalid', errors: v.errors, warnings: [] };
  const file = v.file;
  const errors: ImportIssue[] = [];
  const warnings: ImportIssue[] = [...v.warnings];
  const notices: ImportIssue[] = [];
  const now = deps.now?.() ?? new Date();

  const attachments = verifyAttachments(file, loaded, source, errors);
  if (attachments.size > 0 && !deps.storeAttachment) {
    errors.push({
      path: 'attachments',
      code: 'unsupported',
      message: 'This importer cannot store attachments',
    });
  }

  const steps: PlanStep[] = [];
  const preset = new Map<string, string>();
  const newProjects: string[] = [];
  const counts = emptyCounts();
  const opKey = (i: number) => `op:${i}`;
  const refIndex = new Map<string, number>();
  file.operations.forEach((op, i) => op.ref && refIndex.set(op.ref, i));
  const fileProjects = new Map<string, number>(); // lower name → op index
  const autoProjects = new Map<string, string>(); // lower name → key
  const fileGoalTitles = new Map<string, number>(); // lower title → op index

  const checkExists = (kind: 'task' | 'goal' | 'evidence', id: string, path: string) => {
    if (deps.entityExists && !deps.entityExists(kind, id)) {
      errors.push({
        path,
        code: 'not_found',
        message: `No ${kind === 'evidence' ? 'record' : kind} with id "${id}"`,
      });
    }
  };

  /** Resolve a project name to either a direct project_id or a binding. */
  const resolveProject = (name: string, step: PlanStep, path: string) => {
    const lower = name.toLowerCase();
    const inFile = fileProjects.get(lower);
    if (inFile !== undefined) {
      step.bind.push({ field: 'project_id', key: opKey(inFile) });
      return;
    }
    const existing = deps.findProjectByName(name);
    if (existing) {
      step.input.project_id = existing.id;
      return;
    }
    let key = autoProjects.get(lower);
    if (!key) {
      key = `project:${lower}`;
      autoProjects.set(lower, key);
      const area = deps.newProjectArea ?? 'business';
      steps.push({
        index: null,
        op: 'create_project',
        key,
        input: { name, area },
        bind: [],
        skip: false,
        label: name,
      });
      counts.create_project++;
      newProjects.push(name);
      warnings.push({
        path,
        code: 'project_created',
        message: `Project "${name}" does not exist and will be created (area: ${area})`,
      });
    }
    step.bind.push({ field: 'project_id', key });
  };

  const taskOpAt = (ref: string) => {
    const op = file.operations[refIndex.get(ref)!];
    return op?.op === 'create_task' ? op : undefined;
  };

  file.operations.forEach((op, i) => {
    const base = `operations[${i}].data`;
    const step: PlanStep = {
      index: i,
      op: op.op,
      key: opKey(i),
      input: {},
      bind: [],
      skip: false,
      label: opLabel(op),
    };
    switch (op.op) {
      case 'create_project': {
        fileProjects.set(op.data.name.toLowerCase(), i);
        const existing = deps.findProjectByName(op.data.name);
        if (existing) {
          step.skip = true;
          preset.set(step.key, existing.id);
          notices.push({
            path: `${base}.name`,
            code: 'project_exists',
            message: `Project "${existing.name}" already exists; it will be reused`,
          });
        } else {
          step.input = strip({ ...op.data });
          counts.create_project++;
        }
        break;
      }
      case 'create_goal': {
        const { project, ...rest } = op.data;
        step.input = strip({ ...rest });
        if (project) resolveProject(project, step, `${base}.project`);
        fileGoalTitles.set(op.data.title.toLowerCase(), i);
        counts.create_goal++;
        break;
      }
      case 'create_task': {
        const { project, goal_ref, goal_id, ...rest } = op.data;
        step.input = strip({ ...rest, source_import_id: file.import_id });
        if (project) resolveProject(project, step, `${base}.project`);
        if (goal_ref) step.bind.push({ field: 'goal_id', key: opKey(refIndex.get(goal_ref)!) });
        if (goal_id) {
          step.input.goal_id = goal_id;
          checkExists('goal', goal_id, `${base}.goal_id`);
        }
        counts.create_task++;
        break;
      }
      case 'create_block': {
        const { project, task_ref, task_id, title, ...rest } = op.data;
        const task = task_ref ? taskOpAt(task_ref) : undefined;
        step.input = strip({ ...rest, title: title ?? task?.data.title });
        const projectName = project ?? task?.data.project;
        if (project && task?.data.project && project.toLowerCase() !== task.data.project.toLowerCase()) {
          warnings.push({
            path: `${base}.project`,
            code: 'project_mismatch',
            message: `Block project "${project}" differs from its task's project "${task.data.project}"`,
          });
        }
        if (projectName) resolveProject(projectName, step, `${base}.project`);
        if (task_ref) step.bind.push({ field: 'task_id', key: opKey(refIndex.get(task_ref)!) });
        if (task_id) {
          step.input.task_id = task_id;
          checkExists('task', task_id, `${base}.task_id`);
        }
        const hours = (Date.parse(rest.end_at) - Date.parse(rest.start_at)) / 3_600_000;
        if (hours > 12) {
          warnings.push({
            path: `${base}.end_at`,
            code: 'long_block',
            message: `Block is ${hours.toFixed(1)} h long`,
          });
        }
        counts.create_block++;
        break;
      }
      case 'record_checkin': {
        const { project, task_ref, task_id, is_work, ...rest } = op.data;
        const task = task_ref ? taskOpAt(task_ref) : undefined;
        step.input = strip({ ...rest, is_work: is_work ?? rest.response_kind !== 'break' });
        const projectName = project ?? task?.data.project;
        if (projectName) resolveProject(projectName, step, `${base}.project`);
        if (task_ref) step.bind.push({ field: 'task_id', key: opKey(refIndex.get(task_ref)!) });
        if (task_id) {
          step.input.task_id = task_id;
          checkExists('task', task_id, `${base}.task_id`);
        }
        if (Date.parse(rest.period_end) > now.getTime()) {
          warnings.push({
            path: `${base}.period_end`,
            code: 'future_checkin',
            message: 'Check-in period ends in the future',
          });
        }
        counts.record_checkin++;
        break;
      }
      case 'log_goal_progress': {
        const { goal_ref, goal_id, goal, evidence_task_ref, evidence_id, ...rest } = op.data;
        step.input = strip({ ...rest });
        if (goal_ref) step.bind.push({ field: 'goal_id', key: opKey(refIndex.get(goal_ref)!) });
        if (goal_id) {
          step.input.goal_id = goal_id;
          checkExists('goal', goal_id, `${base}.goal_id`);
        }
        if (goal) {
          const inFile = fileGoalTitles.get(goal.toLowerCase());
          const existing = inFile === undefined ? deps.findGoalByTitle?.(goal) : undefined;
          if (inFile !== undefined) step.bind.push({ field: 'goal_id', key: opKey(inFile) });
          else if (existing) step.input.goal_id = existing.id;
          else errors.push({ path: `${base}.goal`, code: 'not_found', message: `No goal titled "${goal}"` });
        }
        if (evidence_task_ref)
          step.bind.push({ field: 'evidence_ref', key: opKey(refIndex.get(evidence_task_ref)!) });
        if (evidence_id) {
          step.input.evidence_ref = evidence_id;
          checkExists('evidence', evidence_id, `${base}.evidence_id`);
        }
        counts.log_goal_progress++;
        break;
      }
      case 'capture_text': {
        const { attachment_ref, ...rest } = op.data;
        step.input = strip({ ...rest });
        if (attachment_ref) step.attachmentRef = attachment_ref;
        counts.capture_text++;
        break;
      }
    }
    steps.push(step);
  });

  // Overlapping planned blocks inside the file (fixed/flexible/meeting; breaks excluded).
  const blocks = file.operations
    .map((op, i) => ({ op, i }))
    .filter(
      (x): x is { op: Extract<OperationParsed, { op: 'create_block' }>; i: number } =>
        x.op.op === 'create_block',
    )
    .filter((x) => x.op.data.kind !== 'break')
    .sort((a, b) => Date.parse(a.op.data.start_at) - Date.parse(b.op.data.start_at));
  for (let k = 1; k < blocks.length; k++) {
    const prev = blocks[k - 1]!;
    const cur = blocks[k]!;
    if (Date.parse(cur.op.data.start_at) < Date.parse(prev.op.data.end_at)) {
      warnings.push({
        path: `operations[${cur.i}].data.start_at`,
        code: 'overlapping_blocks',
        message: `Block overlaps operations[${prev.i}]`,
      });
    }
  }

  if (errors.length) return { ok: false, status: 'invalid', errors, warnings };

  const alreadyImported = deps.hasImport(file.import_id);
  const preview: ImportPreview = {
    import_id: file.import_id,
    file_name: source.fileName ?? null,
    timezone: file.timezone,
    source: file.source,
    already_imported: alreadyImported,
    counts,
    summary: alreadyImported ? 'Already imported; nothing to do' : summarize(counts),
    new_projects: newProjects,
    warnings,
    notices,
    operations: steps.map((s) => ({
      index: s.index,
      op: s.op,
      label: s.label,
      action: s.skip ? 'reuse' : 'create',
    })),
  };
  if (alreadyImported) {
    notices.push({
      path: 'import_id',
      code: 'already_imported',
      message: `import_id "${file.import_id}" was already imported`,
    });
  }
  return {
    ok: true,
    status: alreadyImported ? 'already_imported' : 'ready',
    preview,
    plan: { file, steps, preset, attachments, preview },
  };
}

// ── Apply ───────────────────────────────────────────────────────────────────────────────────────

class StepError extends Error {
  constructor(
    public readonly step: PlanStep | null,
    public readonly code: string,
    message: string,
    public readonly field?: string,
  ) {
    super(message);
  }
}

class AlreadyImportedError extends Error {}

const defaultExtractId = (_op: OpName, data: unknown): string | undefined => {
  if (data && typeof data === 'object' && 'id' in data && typeof (data as { id: unknown }).id === 'string') {
    return (data as { id: string }).id;
  }
  return undefined;
};

export function applyImport(plan: ImportPlan, deps: ImporterDeps): ApplyResult {
  const { file } = plan;
  const notice = `This file (import_id ${file.import_id}) was already imported; nothing changed.`;
  if (deps.hasImport(file.import_id))
    return { status: 'already_imported', import_id: file.import_id, notice };

  const batchId = (deps.newId ?? ulid)();
  const extractId = deps.extractId ?? defaultExtractId;
  const needed = new Set(plan.steps.flatMap((s) => s.bind.map((b) => b.key)));
  const stored: string[] = [];

  try {
    // Attachments are files, not rows: store them first, delete them again if the transaction fails.
    const storedByRef = new Map<string, StoredAttachment>();
    for (const [ref, { entry, bytes }] of plan.attachments) {
      const original_name = entry.path.split('/').pop()!;
      const path = deps.storeAttachment!({
        ref,
        original_name,
        bytes,
        sha256: entry.sha256.toLowerCase(),
        media_type: entry.media_type,
      });
      stored.push(path);
      storedByRef.set(
        ref,
        strip({
          path,
          sha256: entry.sha256.toLowerCase(),
          size: bytes.length,
          original_name,
          media_type: entry.media_type,
          kind: mediaKind(original_name, entry.media_type),
        }),
      );
    }

    const created = deps.transaction(() => {
      if (deps.hasImport(file.import_id)) throw new AlreadyImportedError();
      const ids = new Map(plan.preset);
      const out: { index: number | null; op: OpName; id?: string }[] = [];
      for (const step of plan.steps) {
        if (step.skip) continue;
        const input: Record<string, unknown> = { ...step.input };
        for (const b of step.bind) {
          const id = ids.get(b.key);
          if (!id)
            throw new StepError(
              step,
              'unresolved_ref',
              `Could not resolve ${b.field}: the referenced entity has no id`,
            );
          input[b.field] = id;
        }
        if (step.attachmentRef) input.attachment = storedByRef.get(step.attachmentRef);
        let res: CommandResultLike;
        try {
          res = deps.runCommand(step.op, input as unknown as AnyCommandInput, { actor: 'import', batchId });
        } catch (e) {
          throw new StepError(step, 'command_threw', (e as Error).message ?? String(e));
        }
        if (!res.ok) throw new StepError(step, res.error.code, res.error.message, res.error.field);
        const id = extractId(step.op, res.data);
        if (needed.has(step.key)) {
          if (!id) throw new StepError(step, 'missing_id', `${step.op} did not return an id`);
          ids.set(step.key, id);
        }
        out.push({ index: step.index, op: step.op, id });
      }
      deps.recordImport({
        import_id: file.import_id,
        file_name: plan.preview.file_name,
        applied_at: (deps.now?.() ?? new Date()).toISOString(),
        batch_id: batchId,
        summary: {
          text: summarize(plan.preview.counts),
          counts: plan.preview.counts,
          source: file.source,
          new_projects: plan.preview.new_projects,
        },
      });
      return out;
    });
    return {
      status: 'applied',
      import_id: file.import_id,
      batch_id: batchId,
      counts: plan.preview.counts,
      summary: summarize(plan.preview.counts).replace(/^Will /, 'Imported: '),
      created,
    };
  } catch (e) {
    for (const p of stored) {
      try {
        deps.removeStoredAttachment?.(p);
      } catch {
        /* best effort */
      }
    }
    if (e instanceof AlreadyImportedError)
      return { status: 'already_imported', import_id: file.import_id, notice };
    if (e instanceof StepError) {
      const s = e.step;
      const path = s?.index != null ? `operations[${s.index}]${e.field ? `.data.${e.field}` : ''}` : '';
      return {
        status: 'failed',
        import_id: file.import_id,
        rolled_back: true,
        error: {
          index: s?.index ?? null,
          op: s?.op,
          path,
          code: e.code,
          message:
            s?.index != null
              ? `operations[${s.index}] (${s.op} "${s.label}") failed: ${e.message}`
              : `Creating project "${s?.label}" failed: ${e.message}`,
        },
      };
    }
    return {
      status: 'failed',
      import_id: file.import_id,
      rolled_back: true,
      error: {
        index: null,
        path: '',
        code: 'transaction_failed',
        message: (e as Error).message ?? String(e),
      },
    };
  }
}

/** prepare + apply in one call (no preview step). */
export function importAnios(
  source: ImportSource,
  deps: ImporterDeps,
): ApplyResult | { status: 'invalid'; errors: ImportIssue[] } {
  const prepared = prepareImport(source, deps);
  if (!prepared.ok) return { status: 'invalid', errors: prepared.errors };
  return applyImport(prepared.plan, deps);
}
