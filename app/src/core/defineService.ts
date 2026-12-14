/**
 * Service definition helper, kept apart from services.ts: services.ts eagerly globs every
 * `src/core/**\/*.service.ts`, so a core service importing a value from services.ts would be circular.
 * Core services import `defineService` from here (`@core/defineService`); services.ts re-exports it.
 */
import type { Platform } from './platform';
import type { Runtime } from './runtime';

export interface ServiceCtx {
  rt: Runtime;
  platform: Platform;
}

/** What start() may return: nothing, or a stop function (called on quit). */
export type StopFn = () => void | Promise<void>;

/**
 * Long-running main-process service (scheduler tick, MCP server, calendar sync timer, hotkeys…).
 * Auto-discovered from `src/core/**\/<id>.service.ts` (no 'electron' imports) and
 * `electron/services/<id>.service.ts` (may import 'electron'). Started after the DB, bus, IPC, tray and
 * job runner are up; NOT started in tests or `--smoke-test`.
 */
export interface ServiceDef {
  /** MUST equal the file name (`<id>.service.ts`). */
  id: string;
  /** lower starts first (default 100) */
  order?: number;
  start(ctx: ServiceCtx): void | StopFn | Promise<void | StopFn>;
}

export const defineService = (def: ServiceDef): ServiceDef => def;
