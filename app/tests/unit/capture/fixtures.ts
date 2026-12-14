import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { Clock, CommandResult, JobRequest, RunCommand } from '@core/capture/types.js';

const pad = (head: number[], n = 64) => {
  const out = new Uint8Array(Math.max(n, head.length));
  out.set(head);
  return out;
};
const a = (s: string) => [...s].map((c) => c.charCodeAt(0));

export const PNG = pad([0x89, ...a('PNG'), 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, ...a('IHDR')], 128);
export const JPG = pad([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...a('JFIF')], 128);
export const HEIC = pad([0, 0, 0, 0x18, ...a('ftypheic'), 0, 0, 0, 0, ...a('mif1heic')], 128);
export const M4A = pad([0, 0, 0, 0x20, ...a('ftypM4A '), 0, 0, 0, 0, ...a('M4A isommp42')], 128);
export const MP4_ISOM = pad([0, 0, 0, 0x20, ...a('ftypisom'), 0, 0, 2, 0, ...a('isomiso2avc1mp41')], 128);
export const WAV = pad([...a('RIFF'), 0x24, 0, 0, 0, ...a('WAVEfmt ')], 128);
export const MP3 = pad([...a('ID3'), 4, 0, 0, 0, 0, 0, 0], 128);
export const WEBM = pad(
  [0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x84, ...a('webm'), 0x42, 0x87],
  128,
);
export const TEXT = new TextEncoder().encode(
  'Call recruiter about the Stripe role tomorrow\nFix Learning login 90m',
);

export function tempDir(prefix = 'anios-capture-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function fixedClock(
  iso = '2026-12-14T10:30:00.000Z',
): Clock & { set(iso: string): void; advance(ms: number): void } {
  let t = new Date(iso).getTime();
  return {
    now: () => new Date(t),
    set: (v) => {
      t = new Date(v).getTime();
    },
    advance: (ms) => {
      t += ms;
    },
  };
}

let idCounter = 0;
/** Valid-looking ULIDs (Crockford base32, 26 chars). */
export function fakeUlid(): string {
  idCounter++;
  return `01JF8Z${String(idCounter).padStart(20, '0')}`;
}

export interface FakeBus {
  runCommand: RunCommand;
  calls: Array<{ name: string; input: unknown }>;
  jobs: JobRequest[];
  enqueueJob: (j: JobRequest) => Promise<string>;
  failNext?: { code: string; message: string };
}

export function fakeBus(): FakeBus {
  const bus: FakeBus = {
    calls: [],
    jobs: [],
    runCommand: (async (name: string, input: unknown) => {
      bus.calls.push({ name, input });
      if (bus.failNext) {
        const error = bus.failNext;
        bus.failNext = undefined;
        return { ok: false, error } as CommandResult<never>;
      }
      return { ok: true, data: { id: `item_${bus.calls.length}` } } as CommandResult<never>;
    }) as RunCommand,
    enqueueJob: async (j) => {
      bus.jobs.push(j);
      return `job_${bus.jobs.length}`;
    },
  };
  return bus;
}
