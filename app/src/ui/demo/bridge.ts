/**
 * The third `window.ani` (after the Electron preload and the web version's HTTPS bridge): the live demo answers
 * every command in the page. The real core runs in the browser (backend/runtime.ts); this file only queues calls
 * until it has booted, forwards its events to listeners, and answers desktop-only commands like the web version
 * does (src/ui/web/desktopOnly.ts) plus a few the demo refuses (secrets, files, tunnels).
 */
import type { CommandResult } from '@shared/result';
import { fail, ok, type Intercept, type WebBridge } from '../lib/webBridge';

/** Commands that need the Mac, the file system, secrets or the network. */
export const DEMO_REFUSED = new Set([
  'set_secret',
  'delete_secret',
  'backup_now',
  'restore_backup',
  'export_anios',
  'import_anios',
  'apply_import',
  'seed_import',
  'reveal_in_finder',
  'regenerate_mcp_token',
  'copy_mcp_client_config',
  'create_mcp_access_token',
  'install_cloudflared',
  'send_test_notification',
  'create_web_pairing_code',
  'render_resume_pdf',
  'get_job_document_file',
  'transcribe_audio',
  'capture_audio',
  'calendar_action',
]);

export const DEMO_REFUSED_MESSAGE =
  'Not available in the live demo. Download the desktop app to use it with your own data.';

export interface DemoBackend {
  run(name: string, input?: unknown): Promise<CommandResult<unknown>>;
}

export interface DemoBridge extends WebBridge {
  /** resolves when the in-browser backend is ready */
  ready: Promise<void>;
}

export function createDemoBridge(
  start: (dispatch: (event: string, payload: unknown) => void) => Promise<DemoBackend>,
): DemoBridge {
  const listeners = new Map<string, Set<(p: unknown) => void>>();
  const intercepts = new Map<string, Intercept>();

  function dispatch(name: string, payload: unknown) {
    listeners.get(name)?.forEach((cb) => {
      try {
        cb(payload);
      } catch (err) {
        console.error(`[demo] listener for ${name} failed`, err);
      }
    });
  }

  const backend = start(dispatch);
  const ready = backend.then(
    () => undefined,
    (e: unknown) => {
      console.error('[demo] backend failed to start', e);
    },
  );

  return {
    ready,
    async run(name, input) {
      const key = String(name);
      const ic = intercepts.get(key);
      if (ic) {
        try {
          return await ic(input ?? {});
        } catch (e) {
          return fail('internal', (e as Error).message || 'Something went wrong');
        }
      }
      if (DEMO_REFUSED.has(key)) return fail('unavailable', DEMO_REFUSED_MESSAGE);
      let be: DemoBackend;
      try {
        be = await backend;
      } catch (e) {
        return fail('unavailable', `The demo could not start in this browser: ${(e as Error).message}`);
      }
      return be.run(key, input ?? {});
    },
    on(event, cb) {
      const set = listeners.get(event) ?? new Set();
      set.add(cb as (p: unknown) => void);
      listeners.set(event, set);
      return () => {
        set.delete(cb as (p: unknown) => void);
      };
    },
    intercept(name, fn) {
      intercepts.set(name, fn);
    },
    emitLocal: dispatch,
    close() {
      listeners.clear();
    },
  };
}

export { ok, fail };
