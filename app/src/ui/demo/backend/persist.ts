/** Snapshot ⇄ localStorage (gzip + base64). The SQLite file of a demo is a few hundred KB; gzipped ~10–20 %. */
import { gunzipSync, gzipSync } from 'fflate';
import { readStoredDemo, writeStoredDemo, type StoredDemo } from '../storage';

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, Math.min(i + 0x8000, bytes.length)));
  return btoa(s);
}

export function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function encodeSnapshot(db: Uint8Array, day: string, tz: string, now = new Date()): StoredDemo {
  return { v: 1, day, tz, savedAt: now.toISOString(), db: toBase64(gzipSync(db, { level: 6 })) };
}

/** The stored database for `day` (a demo from an earlier day is dropped: its "today" would be stale). */
export function loadSnapshot(day: string): Uint8Array | null {
  const s = readStoredDemo();
  if (!s || s.day !== day) return null;
  try {
    return gunzipSync(fromBase64(s.db));
  } catch {
    return null;
  }
}

export function saveSnapshot(db: Uint8Array, day: string, tz: string): boolean {
  return writeStoredDemo(encodeSnapshot(db, day, tz));
}
