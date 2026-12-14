/**
 * Access to the running bus/DB for the few connect-domain commands that must start a *separate* bus run under
 * another actor (an import applied as actor `import`, an approved MCP call applied as actor `mcp`) or touch the
 * raw SQLite handle (restore). Filled at boot by `connect-runtime.service.ts`; tests call `setConnectRuntime`.
 */
import type { CommandBus } from '../bus/bus';
import { CommandError } from '../bus/types';
import type { Db, SqliteHandle } from '../db/client';
import type { EventHub } from '../events';

export interface ConnectRuntime {
  bus: CommandBus;
  db: Db;
  sqlite: SqliteHandle;
  events: EventHub;
}

let current: ConnectRuntime | null = null;

export function setConnectRuntime(rt: ConnectRuntime | null): void {
  current = rt;
}

export function getConnectRuntime(): ConnectRuntime {
  if (!current) throw new CommandError('unavailable', 'The app runtime is not ready yet');
  return current;
}

/**
 * Optional Electron capabilities (clipboard, Finder, browser). Filled by `electron/services/connect-ports.service.ts`.
 * Each is optional so core stays testable without Electron.
 */
export interface ConnectPorts {
  copyText?(text: string): void;
  revealPath?(path: string): void;
  openExternal?(url: string): void | Promise<void>;
}

let ports: ConnectPorts = {};

export function setConnectPorts(p: ConnectPorts): void {
  ports = { ...ports, ...p };
}

export function getConnectPorts(): ConnectPorts {
  return ports;
}
