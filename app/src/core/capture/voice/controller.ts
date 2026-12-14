import type { CaptureResult, CaptureService } from '../capture/service.js';
import { silentLogger, systemClock, type Clock, type Logger } from '../types.js';
import { ensureMicrophoneAccess, MIC_SETTINGS_URL, type MediaAccessLike } from './permissions.js';
import type { RecordedAudio, RecorderBridge } from './protocol.js';

export type VoiceState = 'idle' | 'starting' | 'recording' | 'stopping';

export interface VoiceStateInfo {
  state: VoiceState;
  /** ISO start time while recording (tray can show "● 0:42"). */
  startedAt?: string;
}

export interface VoiceDumpDeps {
  recorder: RecorderBridge;
  mediaAccess: MediaAccessLike;
  capture: Pick<CaptureService, 'captureAudio'>;
  clock?: Clock;
  logger?: Logger;
  notify?: (title: string, body: string) => void;
  /** shell.openExternal — used to open the Microphone privacy pane after a denial. */
  openExternal?: (url: string) => void;
  onStateChange?: (info: VoiceStateInfo) => void;
  /** Auto-stop after this long. Default 30 min. */
  maxDurationMs?: number;
  /** Recordings shorter than this are discarded (accidental double tap). Default 700 ms. */
  minDurationMs?: number;
  /**
   * Last resort when saving to the Inbox fails: persist the raw bytes
   * somewhere safe and return the path (shown to the user).
   */
  rescue?: (audio: RecordedAudio) => Promise<string>;
  setTimer?: (cb: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export type VoiceToggleResult =
  | { action: 'started' }
  | { action: 'saved'; result: CaptureResult }
  | { action: 'discarded'; reason: 'too_short' | 'cancelled' }
  | { action: 'ignored'; reason: 'busy' }
  | {
      action: 'error';
      stage: 'permission' | 'start' | 'stop' | 'save';
      message: string;
      rescuedPath?: string;
    };

/**
 * ⌥⌘R voice dump: first press starts recording (hidden MediaRecorder window),
 * second press stops and captures it as an audio inbox item.
 */
export class VoiceDumpController {
  private state: VoiceState = 'idle';
  private startedAt: Date | null = null;
  private timer: unknown = null;
  private readonly logger: Logger;
  private readonly clock: Clock;
  private readonly setTimer: (cb: () => void, ms: number) => unknown;
  private readonly clearTimer: (h: unknown) => void;

  constructor(private readonly deps: VoiceDumpDeps) {
    this.logger = deps.logger ?? silentLogger;
    this.clock = deps.clock ?? systemClock;
    this.setTimer = deps.setTimer ?? ((cb, ms) => setTimeout(cb, ms));
    this.clearTimer = deps.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    deps.recorder.onInterrupted((error) => {
      if (this.state !== 'recording') return;
      this.logger.warn('recording interrupted', { error });
      void this.stop(); // save whatever was recorded
    });
  }

  get current(): VoiceStateInfo {
    return { state: this.state, ...(this.startedAt ? { startedAt: this.startedAt.toISOString() } : {}) };
  }

  /** Hotkey / tray handler. */
  toggle(): Promise<VoiceToggleResult> {
    if (this.state === 'idle') return this.start();
    if (this.state === 'recording') return this.stop();
    return Promise.resolve({ action: 'ignored', reason: 'busy' });
  }

  async start(): Promise<VoiceToggleResult> {
    if (this.state !== 'idle') return { action: 'ignored', reason: 'busy' };
    this.setState('starting');
    let access;
    try {
      access = await ensureMicrophoneAccess(this.deps.mediaAccess);
    } catch (err) {
      return this.failIdle('permission', `Could not check microphone permission: ${String(err)}`);
    }
    if (access !== 'granted') {
      this.deps.notify?.(
        'Microphone access needed',
        access === 'restricted'
          ? 'Microphone access is restricted on this Mac.'
          : 'Allow Founder OS in System Settings → Privacy & Security → Microphone, then press ⌥⌘R again.',
      );
      if (access === 'denied') this.deps.openExternal?.(MIC_SETTINGS_URL);
      this.setState('idle');
      return { action: 'error', stage: 'permission', message: `Microphone ${access}.` };
    }
    try {
      await this.deps.recorder.start();
    } catch (err) {
      const msg =
        (err as Error)?.name === 'NotAllowedError'
          ? 'Microphone access was blocked.'
          : `Could not start recording: ${(err as Error)?.message ?? String(err)}`;
      return this.failIdle('start', msg);
    }
    this.startedAt = this.clock.now();
    this.timer = this.setTimer(
      () => {
        this.deps.notify?.('Voice dump stopped', 'Reached the maximum length; saved to Inbox.');
        void this.stop();
      },
      this.deps.maxDurationMs ?? 30 * 60_000,
    );
    this.setState('recording');
    this.deps.notify?.('Recording…', 'Press ⌥⌘R again to stop and save to Inbox.');
    return { action: 'started' };
  }

  async stop(): Promise<VoiceToggleResult> {
    if (this.state !== 'recording') return { action: 'ignored', reason: 'busy' };
    this.setState('stopping');
    this.clearAutoStop();
    let audio: RecordedAudio;
    try {
      audio = await this.deps.recorder.stop();
    } catch (err) {
      return this.failIdle('stop', `Could not stop recording: ${(err as Error)?.message ?? String(err)}`);
    }
    const started = this.startedAt;
    this.startedAt = null;
    const minMs = this.deps.minDurationMs ?? 700;
    if (audio.data.byteLength === 0 || audio.durationMs < minMs) {
      this.setState('idle');
      return { action: 'discarded', reason: 'too_short' };
    }
    try {
      const result = await this.deps.capture.captureAudio({
        data: audio.data,
        declaredMime: audio.mime,
        originalName: `Voice dump ${stamp(started ?? this.clock.now())}.webm`,
        durationMs: audio.durationMs,
        source: 'hotkey_voice',
      });
      this.setState('idle');
      this.deps.notify?.(
        'Added to Inbox',
        result.autoQueued ? 'Voice dump saved — transcribing now.' : 'Voice dump saved.',
      );
      return { action: 'saved', result };
    } catch (err) {
      const message = (err as Error)?.message ?? String(err);
      let rescuedPath: string | undefined;
      if (this.deps.rescue) {
        try {
          rescuedPath = await this.deps.rescue(audio);
        } catch (e) {
          this.logger.error('voice rescue failed', { error: String(e) });
        }
      }
      this.logger.error('voice dump save failed', { error: message, rescued: Boolean(rescuedPath) });
      this.deps.notify?.(
        'Voice dump not added to Inbox',
        rescuedPath ? `The recording was kept at ${rescuedPath}.` : message,
      );
      this.setState('idle');
      return { action: 'error', stage: 'save', message, ...(rescuedPath ? { rescuedPath } : {}) };
    }
  }

  /** Discard the current recording (e.g. tray "Cancel recording"). */
  async cancel(): Promise<VoiceToggleResult> {
    if (this.state !== 'recording') return { action: 'ignored', reason: 'busy' };
    this.clearAutoStop();
    this.startedAt = null;
    try {
      await this.deps.recorder.cancel();
    } catch (err) {
      this.logger.warn('recorder cancel failed', { error: String(err) });
    }
    this.setState('idle');
    return { action: 'discarded', reason: 'cancelled' };
  }

  private clearAutoStop(): void {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }

  private failIdle(stage: 'permission' | 'start' | 'stop', message: string): VoiceToggleResult {
    this.logger.error('voice dump failed', { stage, message });
    this.deps.notify?.('Voice dump failed', message);
    this.clearAutoStop();
    this.startedAt = null;
    this.setState('idle');
    return { action: 'error', stage, message };
  }

  private setState(s: VoiceState): void {
    this.state = s;
    this.deps.onStateChange?.(this.current);
  }
}

function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}`;
}
