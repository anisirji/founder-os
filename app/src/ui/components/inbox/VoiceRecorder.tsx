import { useEffect, useRef, useState } from 'react';
import WaveSurfer from 'wavesurfer.js';
import RecordPlugin from 'wavesurfer.js/plugins/record';
import { Mic, Pause, Play, Square, X } from 'lucide-react';
import { Button } from '../ui/button';
import { formatClock } from '../../lib/format';
import { cn } from '../../lib/utils';
import { readToken } from './AudioPlayer';

export interface VoiceRecorderProps {
  /** Called with the finished recording (webm/opus by default). */
  onComplete: (blob: Blob, durationSec: number) => void;
  onCancel?: () => void;
  onError?: (message: string) => void;
  /** Start recording as soon as the component mounts (hotkey ⌥⌘R flow). */
  autoStart?: boolean;
  className?: string;
}

type State = 'idle' | 'recording' | 'paused' | 'error';

/** Live scrolling waveform recorder using the WaveSurfer Record plugin. */
export function VoiceRecorder({ onComplete, onCancel, onError, autoStart, className }: VoiceRecorderProps) {
  const host = useRef<HTMLDivElement>(null);
  const rec = useRef<RecordPlugin | null>(null);
  const cancelled = useRef(false);
  const [state, setState] = useState<State>('idle');
  const [ms, setMs] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const cb = useRef({ onComplete, onError });
  // eslint-disable-next-line react-hooks/refs -- latest-callback ref, read only inside WaveSurfer handlers
  cb.current = { onComplete, onError };

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const ws = WaveSurfer.create({
      container: el,
      height: 40,
      barWidth: 2,
      barGap: 2,
      barRadius: 2,
      waveColor: readToken(el, '--danger', '#f87171'),
      progressColor: readToken(el, '--danger', '#f87171'),
      interact: false,
    });
    const r = ws.registerPlugin(RecordPlugin.create({ scrollingWaveform: true, renderRecordedAudio: false }));
    rec.current = r;
    let lastMs = 0;
    const subs = [
      r.on('record-progress', (t) => {
        lastMs = t;
        setMs(t);
      }),
      r.on('record-start', () => setState('recording')),
      r.on('record-pause', () => setState('paused')),
      r.on('record-resume', () => setState('recording')),
      r.on('record-end', (blob) => {
        setState('idle');
        setMs(0);
        if (!cancelled.current) cb.current.onComplete(blob, Math.round(lastMs / 1000));
        cancelled.current = false;
      }),
    ];
    return () => {
      subs.forEach((u) => u());
      ws.destroy();
      rec.current = null;
    };
  }, []);

  const start = async () => {
    setError(null);
    try {
      await rec.current?.startRecording();
    } catch (e) {
      const msg =
        e instanceof Error && e.name === 'NotAllowedError'
          ? 'Microphone access is blocked. Allow it in System Settings → Privacy → Microphone.'
          : 'Could not start the microphone.';
      setError(msg);
      setState('error');
      cb.current.onError?.(msg);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- start() is the external recorder; autoStart is a mount-time prop
    if (autoStart) void start();
  }, [autoStart]);

  const active = state === 'recording' || state === 'paused';
  return (
    <div className={cn('flex flex-col gap-2 rounded-lg border border-border bg-surface-2/60 p-2', className)}>
      <div className="flex items-center gap-2">
        {!active ? (
          <Button variant="destructive" onClick={() => void start()} aria-label="Start recording">
            <Mic /> Record
          </Button>
        ) : (
          <>
            <Button
              size="icon"
              variant="destructive"
              className="rounded-full"
              aria-label="Stop and save"
              onClick={() => rec.current?.stopRecording()}
            >
              <Square className="fill-current" />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={state === 'paused' ? 'Resume recording' : 'Pause recording'}
              onClick={() =>
                state === 'paused' ? rec.current?.resumeRecording() : rec.current?.pauseRecording()
              }
            >
              {state === 'paused' ? <Play /> : <Pause />}
            </Button>
          </>
        )}
        <div ref={host} className={cn('min-w-0 flex-1', !active && 'opacity-40')} aria-hidden />
        <span
          className="tabular flex w-14 items-center justify-end gap-1.5 text-xs text-muted-foreground"
          aria-live="off"
        >
          {state === 'recording' && (
            <span className="size-1.5 animate-pulse rounded-full bg-danger" aria-hidden />
          )}
          {formatClock(ms / 1000)}
        </span>
        {onCancel && (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Discard recording"
            onClick={() => {
              if (active) {
                cancelled.current = true;
                rec.current?.stopRecording();
              }
              onCancel();
            }}
          >
            <X />
          </Button>
        )}
      </div>
      {error ? <p className="px-1 text-xs text-danger">{error}</p> : null}
    </div>
  );
}
