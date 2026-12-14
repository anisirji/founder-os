/**
 * Browser voice capture for the web version (replaces the Mac's hidden recorder window): MediaRecorder →
 * the same commands the desktop recorder feeds (transcribe_audio for the chat composer, capture_audio for an
 * Inbox voice dump, interpret_checkin for a check-in reply).
 */
import { run } from '../lib/ani';

export type VoicePurpose = 'inbox' | 'checkin' | 'chat';
export interface VoiceResult {
  action: 'started' | 'saved' | 'discarded' | 'ignored' | 'error';
  itemId: string | null;
  message: string | null;
}

const MAX_MS = 10 * 60_000;
let active: {
  rec: MediaRecorder;
  chunks: Blob[];
  stream: MediaStream;
  purpose: VoicePurpose;
  checkinId: string | null;
  startedAt: number;
  timer: ReturnType<typeof setTimeout>;
} | null = null;

function pickMime(): string | undefined {
  const MR = globalThis.MediaRecorder;
  for (const m of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'])
    if (MR?.isTypeSupported?.(m)) return m;
  return undefined;
}

export function isRecording(): boolean {
  return !!active;
}

export async function toggleWebVoice(
  opts: { purpose?: VoicePurpose; checkinId?: string },
  emit: (event: string, payload: unknown) => void,
): Promise<VoiceResult> {
  if (active) return stop(emit);
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined')
    return { action: 'error', itemId: null, message: 'This browser cannot record audio.' };
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    return {
      action: 'error',
      itemId: null,
      message: 'Microphone access was blocked. Allow it for this site and try again.',
    };
  }
  const mime = pickMime();
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data);
  };
  rec.start(1000);
  const startedAt = Date.now();
  active = {
    rec,
    chunks,
    stream,
    purpose: opts.purpose ?? 'inbox',
    checkinId: opts.checkinId ?? null,
    startedAt,
    timer: setTimeout(() => void stop(emit), MAX_MS),
  };
  emit('capture:voice', { state: 'recording', startedAt: new Date(startedAt).toISOString() });
  return { action: 'started', itemId: null, message: null };
}

async function stop(emit: (event: string, payload: unknown) => void): Promise<VoiceResult> {
  const a = active;
  if (!a) return { action: 'ignored', itemId: null, message: 'Not recording' };
  active = null;
  clearTimeout(a.timer);
  await new Promise<void>((resolve) => {
    a.rec.onstop = () => resolve();
    a.rec.stop();
  });
  a.stream.getTracks().forEach((t) => t.stop());
  emit('capture:voice', { state: 'idle', startedAt: null });
  const durationMs = Date.now() - a.startedAt;
  const mime = (a.rec.mimeType || a.chunks[0]?.type || 'audio/webm').split(';')[0]!;
  const data = new Uint8Array(await new Blob(a.chunks, { type: mime }).arrayBuffer());
  if (data.length < 200 || durationMs < 500)
    return { action: 'discarded', itemId: null, message: 'The recording was too short.' };
  try {
    if (a.purpose === 'chat') {
      try {
        const r = await run('transcribe_audio', { data, mime, durationMs });
        emit('chat:voice', { text: r.text, error: null });
      } catch (e) {
        const err = e as { code?: string; message?: string };
        emit('chat:voice', {
          text: null,
          error: { code: err.code ?? 'error', message: err.message ?? 'Transcription failed' },
        });
      }
      return { action: 'saved', itemId: null, message: null };
    }
    if (a.purpose === 'checkin' && a.checkinId) {
      try {
        const r = await run('interpret_checkin', { checkinId: a.checkinId, audio: data, audioMime: mime });
        emit('checkin:interpretation', { checkinId: a.checkinId, proposal: r, error: null });
      } catch (e) {
        const err = e as { code?: string; message?: string };
        emit('checkin:interpretation', {
          checkinId: a.checkinId,
          proposal: null,
          error: { code: err.code ?? 'error', message: err.message ?? 'Could not read the recording' },
        });
      }
      return { action: 'saved', itemId: null, message: null };
    }
    const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
    const out = await run('capture_audio', {
      data,
      mime,
      durationMs,
      originalName: `voice-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.${ext}`,
      source: 'hotkey_voice',
    });
    return { action: 'saved', itemId: out.id, message: null };
  } catch (e) {
    return { action: 'error', itemId: null, message: (e as Error).message };
  }
}
