/**
 * Desktop-only commands, answered in the browser (DECISIONS §34): the server refuses them for web sessions
 * (src/core/web/policy.ts), and these intercepts give the page the web equivalent instead.
 * - open_quick_checkin / close_quick_checkin → the in-page check-in modal (WebOverlays)
 * - start_voice_capture → MediaRecorder in the browser (chat / inbox / check-in)
 * - open_quick_capture → the Inbox page's capture bar
 * - reveal_in_finder → download the export / backup
 * - copy_setup_guide_item → the browser clipboard
 */
import { fail, ok, type WebBridge } from '../lib/webBridge';
import { useWebUi } from './store';
import { toggleWebVoice, type VoicePurpose } from './recorder';

export function registerDesktopOnly(bridge: WebBridge): void {
  bridge.intercept('open_quick_checkin', (input) => {
    const id = (input as { checkinId?: string }).checkinId;
    useWebUi.getState().openCheckin(id ? { checkinId: id } : {});
    return ok({ opened: true });
  });
  bridge.intercept('close_quick_checkin', () => {
    useWebUi.getState().closeCheckin();
    return ok({ closed: true });
  });
  bridge.intercept('start_voice_capture', async (input) => {
    const i = input as { purpose?: VoicePurpose; checkinId?: string };
    return ok(await toggleWebVoice(i, bridge.emitLocal));
  });
  bridge.intercept('open_quick_capture', () => {
    window.location.hash = '#/inbox';
    return ok({ opened: true });
  });
  bridge.intercept('hide_quick_capture', () => ok({ hidden: true }));
  bridge.intercept('reveal_in_finder', (input) => {
    const path = (input as { path?: string }).path;
    if (!path) return fail('validation_error', 'No file to download');
    const a = document.createElement('a');
    a.href = `/api/file?path=${encodeURIComponent(path)}`;
    a.download = path.split('/').pop() ?? 'download';
    document.body.appendChild(a);
    a.click();
    a.remove();
    return ok({ revealed: true });
  });
  bridge.intercept('copy_setup_guide_item', async (input) => {
    const key = (input as { key?: string }).key ?? '';
    const res = await bridge.run('get_setup_guide', {});
    if (!res.ok) return res;
    const step = (res.data as { steps: Array<{ key: string; body: string }> }).steps.find(
      (s) => s.key === key,
    );
    if (!step) return fail('not_found', `Unknown setup step ${key}`);
    try {
      await navigator.clipboard.writeText(step.body);
    } catch {
      return fail('unavailable', 'The browser did not allow copying. Select the text and copy it instead.');
    }
    return ok({ copied: true, key });
  });
}
