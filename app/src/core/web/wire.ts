/**
 * JSON wire format of the web bridge. `window.ani.run` over IPC uses structured clone, so binary values
 * (Uint8Array / ArrayBuffer: audio, images, uploaded files, rendered PDFs) arrive intact. Over HTTP they are
 * tagged as `{ "$bytes": "<base64>" }` in both directions. The renderer has its own copy of this codec in
 * `src/ui/lib/webBridge.ts` (the renderer cannot import core); `tests/unit/web/wire.test.ts` keeps them in step.
 */
export const BYTES_KEY = '$bytes';
const MAX_DEPTH = 64;

export class WireError extends Error {}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v) as unknown;
  return proto === Object.prototype || proto === null;
}

/** Server → browser: binary values become `{ $bytes }`, everything else is JSON as usual. */
export function encodeWire(v: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) throw new WireError('Value is nested too deeply');
  if (v instanceof Uint8Array)
    return { [BYTES_KEY]: Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64') };
  if (v instanceof ArrayBuffer) return { [BYTES_KEY]: Buffer.from(v).toString('base64') };
  if (Array.isArray(v)) return v.map((x) => encodeWire(x, depth + 1));
  if (isPlainObject(v)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = encodeWire(x, depth + 1);
    return out;
  }
  return v;
}

/** Browser → server: `{ $bytes }` (exactly that one key) becomes a Uint8Array. */
export function decodeWire(v: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) throw new WireError('Input is nested too deeply');
  if (Array.isArray(v)) return v.map((x) => decodeWire(x, depth + 1));
  if (isPlainObject(v)) {
    const keys = Object.keys(v);
    if (keys.length === 1 && keys[0] === BYTES_KEY) {
      const b64 = v[BYTES_KEY];
      if (typeof b64 !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(b64))
        throw new WireError('Binary value is not valid base64');
      const buf = Buffer.from(b64, 'base64');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    const out: Record<string, unknown> = {};
    for (const k of keys) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[k] = decodeWire(v[k], depth + 1);
    }
    return out;
  }
  return v;
}
