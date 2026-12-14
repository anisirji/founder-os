import type { AnyCommand } from './types';

/**
 * Auto-discovery: every `src/core/commands/**\/<name>.cmd.ts` with a default-exported
 * `defineCommand({...})` is registered. Nobody edits a central index.
 */
const modules = import.meta.glob<AnyCommand>('../commands/**/*.cmd.ts', { eager: true, import: 'default' });

export function discoverCommands(): AnyCommand[] {
  return Object.entries(modules).map(([path, cmd]) => {
    const file = path
      .split('/')
      .pop()!
      .replace(/\.cmd\.ts$/, '');
    if (!cmd || typeof cmd.run !== 'function')
      throw new Error(`${path} must default-export defineCommand(...)`);
    if (cmd.name !== file) throw new Error(`Command name "${cmd.name}" must match its file name (${path})`);
    return cmd;
  });
}

export function buildRegistry(commands: AnyCommand[]): Map<string, AnyCommand> {
  const map = new Map<string, AnyCommand>();
  for (const cmd of commands) {
    if (!/^[a-z][a-z0-9_]*$/.test(cmd.name)) throw new Error(`Command name must be snake_case: ${cmd.name}`);
    if (map.has(cmd.name)) throw new Error(`Duplicate command name: ${cmd.name}`);
    map.set(cmd.name, cmd);
  }
  return map;
}
