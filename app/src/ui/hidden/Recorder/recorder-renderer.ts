/**
 * Runs inside the hidden recorder window (electron/recorder.html).
 * MediaRecorder → audio/webm;codecs=opus, chunks buffered here, the whole
 * recording handed back to main on stop.
 */
import type { RecorderCommand, RecorderReply, RecorderStartOptions } from '@core/capture/voice/protocol.js';

interface AniRecorderApi {
  onCommand(cb: (cmd: RecorderCommand) => void): void;
  reply(msg: RecorderReply): void;
}

declare global {
  interface Window {
    aniRecorder: AniRecorderApi;
  }
}

let recorder: MediaRecorder | null = null;
let stream: MediaStream | null = null;
let chunks: Blob[] = [];
let startedAt = 0;
let stoppedAt = 0;
let mime = 'audio/webm';
/** Resolves when MediaRecorder has flushed its final chunk. */
let stopped: Promise<void> | null = null;

const api = window.aniRecorder;

function pickMime(preferred: string): string {
  const candidates = [preferred, 'audio/webm;codecs=opus', 'audio/webm'];
  return candidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
}

function releaseStream(): void {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
}

async function start(opts: RecorderStartOptions): Promise<void> {
  if (recorder && recorder.state !== 'inactive') throw new Error('Already recording.');
  chunks = [];
  stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    video: false,
  });
  mime = pickMime(opts.mimeType);
  const rec = new MediaRecorder(stream, {
    ...(mime ? { mimeType: mime } : {}),
    audioBitsPerSecond: opts.audioBitsPerSecond,
  });
  mime = rec.mimeType || mime || 'audio/webm';
  rec.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };
  stopped = new Promise<void>((resolve) => {
    rec.onstop = () => {
      stoppedAt = performance.now();
      releaseStream();
      resolve();
    };
  });
  rec.onerror = (e) => {
    api.reply({
      id: -1,
      ok: false,
      type: 'interrupted',
      error: String((e as unknown as { error?: Error }).error?.message ?? 'Recorder error'),
    });
  };
  // Mic unplugged / revoked: stop and tell main; data stays buffered for stop().
  for (const track of stream.getAudioTracks()) {
    track.onended = () => {
      if (rec.state !== 'inactive') rec.stop();
      api.reply({ id: -1, ok: false, type: 'interrupted', error: 'Microphone disconnected.' });
    };
  }
  rec.start(opts.timesliceMs);
  startedAt = performance.now();
  recorder = rec;
}

async function stop(): Promise<{ data: ArrayBuffer; durationMs: number }> {
  if (!recorder) throw new Error('Not recording.');
  if (recorder.state !== 'inactive') recorder.stop();
  await stopped;
  const blob = new Blob(chunks, { type: mime });
  const data = await blob.arrayBuffer();
  const durationMs = Math.round((stoppedAt || performance.now()) - startedAt);
  recorder = null;
  chunks = [];
  return { data, durationMs };
}

function cancel(): void {
  if (recorder && recorder.state !== 'inactive') recorder.stop();
  recorder = null;
  chunks = [];
  releaseStream();
}

api.onCommand(async (cmd) => {
  try {
    switch (cmd.type) {
      case 'start':
        await start(cmd.options);
        api.reply({ id: cmd.id, ok: true, type: 'started' });
        break;
      case 'stop': {
        const { data, durationMs } = await stop();
        api.reply({ id: cmd.id, ok: true, type: 'stopped', data, mime, durationMs });
        break;
      }
      case 'cancel':
        cancel();
        api.reply({ id: cmd.id, ok: true, type: 'cancelled' });
        break;
    }
  } catch (err) {
    const e = err as Error;
    releaseStream();
    api.reply({
      id: cmd.id,
      ok: false,
      error: e?.message ?? String(err),
      ...(e?.name ? { errorName: e.name } : {}),
    });
  }
});

export {};
