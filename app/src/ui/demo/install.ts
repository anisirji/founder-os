/**
 * Live demo entry (imported first by main.tsx). Only in the demo build (`VITE_DEMO=1`, vite.demo.config.mts):
 * installs the in-browser bridge as `window.ani` before the web version's install runs (which then does nothing),
 * marks the page as web (`html[data-platform=web]`, desktop-only UI hidden) and as the demo (`window.__aniDemo`).
 * In every other build the condition is a compile-time false, so the branch and the backend chunk are dropped.
 */
import { DEMO_HIDDEN_SECTIONS, DEMO_USER_NAME, type DemoGlobal } from './flags';
import { createDemoBridge, fail, ok } from './bridge';
import { registerDesktopOnly } from '../web/desktopOnly';
import { useWebUi } from '../web/store';
import { toast } from '../components/toast';

declare global {
  interface Window {
    __aniDemo?: DemoGlobal;
  }
}

// `import.meta.env.VITE_DEMO` inline (not DEMO_BUILD) so the bundler drops this branch and the backend chunk elsewhere.
if (import.meta.env.VITE_DEMO === '1' && typeof window !== 'undefined') {
  const bridge = createDemoBridge(async (dispatch) => {
    const { bootDemo } = await import('./backend/boot');
    const rt = await bootDemo({
      onEvent: (event, payload) => dispatch(event, payload),
      platform: {
        openQuickCheckin: (params) => useWebUi.getState().openCheckin(params ?? {}),
        closeQuickCheckin: () => useWebUi.getState().closeCheckin(),
        notify: (n) => toast(n.body ? `${n.title}: ${n.body}` : n.title, 'info'),
        showMainWindow: (path) => {
          if (path) window.location.hash = `#${path}`;
        },
      },
    });
    useWebUi.getState().setConnection('online');
    return { run: (name, input) => rt.run(name, input) };
  });
  registerDesktopOnly(bridge);
  bridge.intercept('start_voice_capture', () =>
    fail('unavailable', 'Voice capture is off in the live demo. Type instead, or use the desktop app.'),
  );
  bridge.intercept('reveal_in_finder', () => fail('unavailable', 'There are no files in the live demo.'));
  bridge.intercept('open_quick_capture', () => {
    window.location.hash = '#/inbox';
    return ok({ opened: true });
  });
  (window as unknown as { ani: unknown }).ani = bridge;
  window.__aniWeb = true;
  window.__aniDemo = { hiddenSections: DEMO_HIDDEN_SECTIONS, userName: DEMO_USER_NAME };
  document.documentElement.dataset.platform = 'web';
  document.documentElement.dataset.demo = '1';
}
