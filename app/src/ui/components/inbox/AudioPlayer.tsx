import { useEffect, useRef, useState } from 'react';
import WaveSurfer from 'wavesurfer.js';
import { Pause, Play } from 'lucide-react';
import { Button } from '../ui/button';
import { formatClock } from '../../lib/format';
import { cn } from '../../lib/utils';

/** Read a CSS colour token and resolve it to something canvas understands. */
export function readToken(el: HTMLElement, name: string, fallback: string): string {
  const probe = document.createElement('span');
  probe.style.color = `var(${name}, ${fallback})`;
  el.appendChild(probe);
  const c = getComputedStyle(probe).color || fallback;
  probe.remove();
  return c;
}

/** Re-run `cb` when <html> class changes (theme switch). */
export function useThemeChange(cb: () => void) {
  useEffect(() => {
    const mo = new MutationObserver(cb);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => mo.disconnect();
  }, [cb]);
}

export interface AudioPlayerProps {
  url: string;
  /** Pre-computed peaks skip decoding (faster for long dumps). */
  peaks?: number[];
  durationSec?: number;
  height?: number;
  className?: string;
  label?: string;
}

/** Waveform player (WaveSurfer.js). Space/Enter on the play button toggles; click/drag the wave to seek. */
export function AudioPlayer({
  url,
  peaks,
  durationSec,
  height = 44,
  className,
  label = 'Audio',
}: AudioPlayerProps) {
  const host = useRef<HTMLDivElement>(null);
  const ws = useRef<WaveSurfer | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(durationSec ?? 0);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const w = WaveSurfer.create({
      container: el,
      url,
      ...(peaks ? { peaks: [peaks] } : {}),
      ...(durationSec ? { duration: durationSec } : {}),
      height,
      barWidth: 2,
      barGap: 2,
      barRadius: 2,
      cursorWidth: 1,
      normalize: true,
      dragToSeek: true,
      waveColor: readToken(el, '--wave', '#666'),
      progressColor: readToken(el, '--wave-progress', '#a78bfa'),
      cursorColor: readToken(el, '--foreground', '#fff'),
    });
    ws.current = w;
    const subs = [
      w.on('ready', (d) => setDuration(d)),
      w.on('timeupdate', (t) => setTime(t)),
      w.on('play', () => setPlaying(true)),
      w.on('pause', () => setPlaying(false)),
      w.on('finish', () => setPlaying(false)),
    ];
    return () => {
      subs.forEach((u) => u());
      w.destroy();
      ws.current = null;
    };
  }, [url, peaks, durationSec, height]);

  useThemeChange(() => {
    const el = host.current;
    if (!el || !ws.current) return;
    ws.current.setOptions({
      waveColor: readToken(el, '--wave', '#666'),
      progressColor: readToken(el, '--wave-progress', '#a78bfa'),
      cursorColor: readToken(el, '--foreground', '#fff'),
    });
  });

  return (
    <div
      className={cn(
        'flex items-center gap-3 rounded-lg border border-border bg-surface-2/60 p-2 pr-3',
        className,
      )}
    >
      <Button
        size="icon"
        variant="secondary"
        className="rounded-full"
        aria-label={playing ? `Pause ${label}` : `Play ${label}`}
        onClick={() => void ws.current?.playPause()}
      >
        {playing ? <Pause /> : <Play className="translate-x-px" />}
      </Button>
      <div ref={host} className="min-w-0 flex-1" aria-label={`${label} waveform`} role="img" />
      <span className="tabular w-20 shrink-0 text-right text-xs text-muted-foreground">
        {formatClock(time)} / {formatClock(duration)}
      </span>
    </div>
  );
}
