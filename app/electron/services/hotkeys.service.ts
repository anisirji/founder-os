/**
 * Global capture hotkeys (DECISIONS §10) and the Electron side of capture:
 * - ⌥⇧Space quick text capture popup (route /quick-capture, saves with capture_text),
 * - ⌥⌘R voice dump (hidden MediaRecorder window → capture_audio, source hotkey_voice),
 * - ⌥⌘V paste the clipboard screenshot / copied image file to the Inbox (capture_image).
 *
 * Bindings come from the `hotkeys` preference and are re-applied without a restart whenever it changes.
 * The capture module's CaptureService stores the attachment and calls the capture_* commands; its own
 * auto-queue is OFF (`canAuto: () => false`) because the capture commands enqueue processing themselves
 * (the single auto-queue path, see src/core/inbox/capture.ts). Fills the CapturePort used by the
 * open_quick_capture / start_voice_capture / get_capture_status commands (tray items).
 */
import { join } from 'node:path';
import { session, type BrowserWindow } from 'electron';
import { defineService } from '@core/services';
import { getPreference } from '@core/preferences/read';
import { captureEnqueueJob, captureRunCommandViaBus } from '@core/capture/appAdapter';
import { AttachmentStore } from '@core/capture/attachments/store';
import { createSipsConverter } from '@core/capture/attachments/heic';
import { CaptureService } from '@core/capture/capture/service';
import { pasteScreenshotToInbox } from '@core/capture/clipboard/screenshot';
import { HotkeyManager, resolveHotkeyPreference, type HotkeyReport } from '@core/capture/hotkeys/manager';
import { setCapturePort, type VoiceOptions } from '@core/capture/port';
import type { CaptureResult } from '@core/capture/capture/service';
import { createHiddenWindowRecorder } from '@core/capture/voice/bridge';
import { VoiceDumpController, type VoiceStateInfo } from '@core/capture/voice/controller';
import { QuickCaptureWindow } from '@core/capture/windows/quickWindows';
import type { Logger } from '@core/capture/types';
import {
  createAudioRescue,
  createElectronWindowFactory,
  electronClipboard,
  electronGlobalShortcut,
  electronIpcMain,
  electronMediaAccess,
  electronScreen,
  openExternal,
} from '../capture/adapters';
import { isTrustedUrl } from '../windows';

declare module '@shared/events' {
  interface AniEvents {
    /** voice dump state changed (Inbox / tray indicator) */
    'capture:voice': { state: string; startedAt: string | null };
    /** global hotkeys were (re)registered; Settings → Hotkeys shows the result */
    'capture:hotkeys': { ok: boolean };
  }
}

const RENDERER_URL = process.env.ELECTRON_RENDERER_URL;

const loadAppRoute = (win: BrowserWindow, route: string): Promise<void> => {
  const hash = route.startsWith('/') ? route : `/${route}`;
  if (RENDERER_URL) return win.loadURL(`${RENDERER_URL}#${hash}`);
  return win.loadFile(join(__dirname, '../renderer/index.html'), { hash });
};
const loadRecorderPage = (win: BrowserWindow): Promise<void> =>
  RENDERER_URL
    ? win.loadURL(`${RENDERER_URL}/recorder.html`)
    : win.loadFile(join(__dirname, '../renderer/recorder.html'));

const logger: Logger = {
  debug: () => {},
  info: () => {},
  warn: (m, meta) => console.warn(`[capture] ${m}`, meta ?? ''),
  error: (m, meta) => console.error(`[capture] ${m}`, meta ?? ''),
};

/** App preference shape → the capture module's binding names. */
function bindingsFrom(pref: { quickCapture: string; voiceCapture: string; screenshotCapture: string }) {
  return resolveHotkeyPreference({
    quickText: pref.quickCapture,
    voice: pref.voiceCapture,
    screenshot: pref.screenshotCapture,
  });
}

export default defineService({
  id: 'hotkeys',
  order: 20,
  start({ rt, platform }) {
    const notify = (title: string, body: string) => platform.notify({ title, body });
    const createWindow = createElectronWindowFactory({
      appPreload: join(__dirname, '../preload/index.cjs'),
      recorderPreload: join(__dirname, '../preload/recorder.cjs'),
      loadAppRoute,
      loadRecorderPage,
    });

    // Microphone: audio-only capture for our own windows (hidden recorder + Inbox Record button).
    // Other permission requests keep Electron's default behaviour.
    const ses = session.defaultSession;
    ses.setPermissionRequestHandler((wc, permission, callback, details) => {
      if (permission !== 'media') return callback(true);
      const types = (details as { mediaTypes?: string[] }).mediaTypes ?? [];
      callback(isTrustedUrl(wc.getURL()) && types.length > 0 && types.every((t) => t === 'audio'));
    });

    const store = new AttachmentStore({
      paths: { userData: platform.paths.userData },
      imageConverter: createSipsConverter(),
      logger,
    });
    const capture = new CaptureService({
      store,
      runCommand: captureRunCommandViaBus(rt.bus),
      enqueueJob: captureEnqueueJob(rt.db, () => rt.jobs.kick()),
      canAuto: () => false, // capture_* commands auto-queue themselves (one path)
      logger,
    });

    const quick = new QuickCaptureWindow({ createWindow, screen: electronScreen, logger });
    const recorder = createHiddenWindowRecorder({ createWindow, ipcMain: electronIpcMain, logger });
    const voice = new VoiceDumpController({
      recorder,
      mediaAccess: electronMediaAccess,
      capture,
      notify,
      openExternal,
      logger,
      rescue: createAudioRescue(platform.paths.userData),
      onStateChange: (s: VoiceStateInfo) =>
        rt.events.emit('capture:voice', { state: s.state, startedAt: s.startedAt ?? null }),
    });
    // Voice check-in replies: same hidden recorder, but the audio is interpreted instead of saved to the Inbox.
    let replyFor: string | null = null;
    const checkinVoice = new VoiceDumpController({
      recorder,
      mediaAccess: electronMediaAccess,
      openExternal,
      logger,
      notify: (title, body) =>
        title === 'Added to Inbox'
          ? notify('Check-in reply', 'Review the proposed times in the check-in window.')
          : title === 'Recording…'
            ? notify('Recording your check-in…', 'Press Reply by voice (or ⌥⌘R) again to stop.')
            : notify(title, body),
      onStateChange: (s: VoiceStateInfo) =>
        rt.events.emit('capture:voice', { state: s.state, startedAt: s.startedAt ?? null }),
      capture: {
        async captureAudio(a): Promise<CaptureResult> {
          const checkinId = replyFor ?? '';
          const res = await rt.bus.runRaw('interpret_checkin', {
            checkinId,
            audio: a.data,
            ...(a.declaredMime ? { audioMime: a.declaredMime } : {}),
          });
          rt.events.emit('checkin:interpretation', {
            checkinId,
            proposal: res.ok ? res.data : null,
            error: res.ok ? null : { code: res.error.code, message: res.error.message },
          });
          const proposalId = res.ok ? (res.data as { proposalId: string }).proposalId : '';
          return { itemId: proposalId, kind: 'audio', autoQueued: false };
        },
      },
    });
    // Home chat composer 🎙: same hidden recorder; the audio is transcribed and handed to the composer.
    const chatVoice = new VoiceDumpController({
      recorder,
      mediaAccess: electronMediaAccess,
      openExternal,
      logger,
      notify: (title, body) => {
        if (title !== 'Added to Inbox' && title !== 'Recording…') notify(title, body);
      },
      onStateChange: (s: VoiceStateInfo) =>
        rt.events.emit('capture:voice', { state: s.state, startedAt: s.startedAt ?? null }),
      capture: {
        async captureAudio(a): Promise<CaptureResult> {
          const res = await rt.bus.runRaw('transcribe_audio', {
            data: a.data,
            ...(a.declaredMime ? { mime: a.declaredMime } : {}),
            ...(a.durationMs ? { durationMs: a.durationMs } : {}),
          });
          rt.events.emit('chat:voice', {
            text: res.ok ? (res.data as { text: string }).text : null,
            error: res.ok ? null : { code: res.error.code, message: res.error.message },
          });
          return { itemId: '', kind: 'audio', autoQueued: false };
        },
      },
    });
    const toggleVoice = (o: VoiceOptions = {}) => {
      if (voice.current.state !== 'idle') return voice.toggle();
      if (checkinVoice.current.state !== 'idle') return checkinVoice.toggle();
      if (chatVoice.current.state !== 'idle') return chatVoice.toggle();
      if (o.purpose === 'chat') return chatVoice.toggle();
      if (o.purpose === 'checkin' && o.checkinId) {
        replyFor = o.checkinId;
        return checkinVoice.toggle();
      }
      return voice.toggle();
    };

    const screenshot = async () => {
      await pasteScreenshotToInbox({ clipboard: electronClipboard, capture, notify });
    };

    let lastReport: HotkeyReport | null = null;
    const hotkeys = new HotkeyManager({
      globalShortcut: electronGlobalShortcut,
      logger,
      handlers: {
        quickText: () => void quick.toggle(),
        voice: () => void toggleVoice(),
        screenshot: () => void screenshot(),
      },
      onReport: (r) => {
        lastReport = r;
        rt.events.emit('capture:hotkeys', { ok: r.ok });
        for (const res of r.results)
          if (res.status === 'in_use' || res.status === 'invalid' || res.status === 'blocked')
            console.warn(`[hotkeys] ${res.action}: ${res.status} ${res.message ?? ''}`);
      },
    });

    let current = JSON.stringify(getPreference(rt.db, 'hotkeys'));
    const apply = () => {
      const pref = getPreference(rt.db, 'hotkeys');
      current = JSON.stringify(pref);
      lastReport = hotkeys.apply(bindingsFrom(pref));
    };
    apply();
    const off = rt.events.on('db:changed', (e) => {
      if (!e.entities.includes('preferences')) return;
      if (JSON.stringify(getPreference(rt.db, 'hotkeys')) !== current) apply();
    });

    setCapturePort({
      openQuickCapture: () => quick.show(),
      hideQuickCapture: () => quick.hide(),
      toggleVoice,
      voiceState: () =>
        checkinVoice.current.state !== 'idle'
          ? checkinVoice.current
          : chatVoice.current.state !== 'idle'
            ? chatVoice.current
            : voice.current,
      pasteScreenshot: () => screenshot(),
      hotkeyReport: () => lastReport,
    });

    return () => {
      off();
      setCapturePort(null);
      hotkeys.dispose();
      quick.destroy();
    };
  },
});
