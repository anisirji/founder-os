import { z } from 'zod';

/**
 * Binary input for commands (audio, images, files). window.ani.run uses structured clone, so a
 * Uint8Array or ArrayBuffer passed from the renderer arrives intact; this normalises both to Uint8Array.
 * Keep binary payloads reasonable (< ~50 MB); larger files should be streamed to disk by a worker.
 */
export const bytes = () =>
  z
    .union([z.instanceof(Uint8Array), z.instanceof(ArrayBuffer)])
    .transform((v) => (v instanceof Uint8Array ? v : new Uint8Array(v)));

/** UTC ISO-8601 timestamp string. */
export const isoDateTime = () => z.iso.datetime({ offset: true });

/** ULID string. */
export const ulidString = () => z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/, 'Expected a ULID');
