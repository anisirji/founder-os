/**
 * Browser side of the web bridge's JSON wire format (mirror of `src/core/web/wire.ts`, which the renderer cannot
 * import): Uint8Array / ArrayBuffer ⇄ `{ "$bytes": "<base64>" }`. Kept in step by tests/unit/web/wire.test.ts.
 */
export const BYTES_KEY = '$bytes';

function toBase64(u: Uint8Array): string {
  let s = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < u.length; i += CHUNK) s += String.fromCharCode(...u.subarray(i, i + CHUNK));
  return btoa(s);
}

function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i);
  return out;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v) as unknown;
  return proto === Object.prototype || proto === null;
}

export function encodeWire(v: unknown): unknown {
  if (v instanceof Uint8Array) return { [BYTES_KEY]: toBase64(v) };
  if (v instanceof ArrayBuffer) return { [BYTES_KEY]: toBase64(new Uint8Array(v)) };
  if (Array.isArray(v)) return v.map(encodeWire);
  if (isPlainObject(v)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (x !== undefined) out[k] = encodeWire(x);
    return out;
  }
  return v;
}

export function decodeWire(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(decodeWire);
  if (isPlainObject(v)) {
    const keys = Object.keys(v);
    if (keys.length === 1 && keys[0] === BYTES_KEY && typeof v[BYTES_KEY] === 'string')
      return fromBase64(v[BYTES_KEY]);
    const out: Record<string, unknown> = {};
    for (const k of keys) out[k] = decodeWire(v[k]);
    return out;
  }
  return v;
}
