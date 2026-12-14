/**
 * Main ⇄ hidden recorder window protocol (IPC). Shared by
 * src/voice/bridge.ts (main) and electron/recorder-renderer.ts (renderer).
 */
export const RECORDER_CHANNELS = {
  /** main → renderer */
  command: 'recorder:command',
  /** renderer → main */
  reply: 'recorder:reply',
} as const;

export interface RecorderStartOptions {
  /** Default 'audio/webm;codecs=opus'. */
  mimeType: string;
  /** Default 32 kbps (≈ 14 MB/hour – under OpenAI's 25 MB transcription limit for ~1.7 h). */
  audioBitsPerSecond: number;
  /** MediaRecorder timeslice; chunks are buffered in the renderer. */
  timesliceMs: number;
}

export const DEFAULT_RECORDER_OPTIONS: RecorderStartOptions = {
  mimeType: 'audio/webm;codecs=opus',
  audioBitsPerSecond: 32_000,
  timesliceMs: 1_000,
};

export type RecorderCommand =
  | { id: number; type: 'start'; options: RecorderStartOptions }
  | { id: number; type: 'stop' }
  | { id: number; type: 'cancel' };

export type RecorderReply =
  | { id: number; ok: true; type: 'started' }
  | {
      id: number;
      ok: true;
      type: 'stopped';
      data: ArrayBuffer | Uint8Array;
      mime: string;
      durationMs: number;
    }
  | { id: number; ok: true; type: 'cancelled' }
  | { id: number; ok: false; error: string; errorName?: string }
  /** Unsolicited: the track ended (mic unplugged) or the recorder errored mid-way. id = -1. */
  | { id: -1; ok: false; type: 'interrupted'; error: string };

export interface RecordedAudio {
  data: Uint8Array;
  mime: string;
  durationMs: number;
}

export interface RecorderBridge {
  start(options?: Partial<RecorderStartOptions>): Promise<void>;
  stop(): Promise<RecordedAudio>;
  cancel(): Promise<void>;
  /** Unsolicited interruption (device lost). */
  onInterrupted(cb: (error: string) => void): void;
}
