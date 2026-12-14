/**
 * Ports pattern (CONVENTIONS §10): Electron-only capture features (quick-capture window, voice dump,
 * hotkey registration report). `electron/services/hotkeys.service.ts` installs the real implementation;
 * tests install a fake. Commands call `getCapturePort()`.
 */
import type { HotkeyReport } from './hotkeys/manager';
import type { VoiceStateInfo, VoiceToggleResult } from './voice/controller';

declare module '@shared/events' {
  interface AniEvents {
    /**
     * A voice check-in reply was recorded, transcribed and interpreted (start_voice_capture with purpose
     * 'checkin'). `proposal` is the interpret_checkin output to confirm, or `error` (e.g. needs_key → type it).
     */
    'checkin:interpretation': {
      checkinId: string;
      proposal: unknown;
      error: { code: string; message: string } | null;
    };
  }
}

export interface VoiceOptions {
  /**
   * 'inbox' (default) saves a voice dump; 'checkin' records a check-in reply and interprets it; 'chat' records
   * a Home chat message and emits its transcript (`chat:voice`).
   */
  purpose?: 'inbox' | 'checkin' | 'chat';
  checkinId?: string;
}

export interface CapturePort {
  openQuickCapture(): Promise<void> | void;
  hideQuickCapture(): void;
  /** Start, or stop and save, a recording. A recording in progress is always the one stopped. */
  toggleVoice(opts?: VoiceOptions): Promise<VoiceToggleResult>;
  voiceState(): VoiceStateInfo;
  pasteScreenshot(): Promise<void>;
  hotkeyReport(): HotkeyReport | null;
}

let port: CapturePort | null = null;

export function setCapturePort(p: CapturePort | null): void {
  port = p;
}

export function getCapturePort(): CapturePort | null {
  return port;
}
