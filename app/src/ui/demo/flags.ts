/**
 * Live demo constants and runtime checks (no heavy imports: safe for every renderer module). The demo build
 * (vite.demo.config.mts) defines `import.meta.env.VITE_DEMO = "1"`; src/ui/demo/install.ts tests it inline.
 */

export const DEMO_REPO_URL = 'https://github.com/anisirji/founder-os';
export const DEMO_README_URL = `${DEMO_REPO_URL}#readme`;
export const DEMO_RELEASES_URL = `${DEMO_REPO_URL}/releases`;
export const DEMO_USER_NAME = 'Alex';

/** Settings / Today sections that need the Mac, secrets or the network: hidden in the demo. */
export const DEMO_HIDDEN_SECTIONS = [
  'ai',
  'google-calendar',
  'mcp',
  'mcp-setup',
  'mcp-remote',
  'mcp-tokens',
  'mcp-approvals',
  'web-access',
  'import-export',
  'backups',
  'hotkeys',
  'startup',
];

export interface DemoGlobal {
  hiddenSections: string[];
  userName: string;
}

/** True when the page runs the in-browser demo backend (set by src/ui/demo/install.ts). */
export function isDemo(): boolean {
  return (globalThis as { __aniDemo?: DemoGlobal }).__aniDemo !== undefined;
}

/** Name for greetings: the fictional demo user, or undefined (the component's default) outside the demo. */
export function demoUserName(): string | undefined {
  return (globalThis as { __aniDemo?: DemoGlobal }).__aniDemo?.userName;
}
