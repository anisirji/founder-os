/**
 * Content sniffing for attachments. The stored extension is decided by the
 * bytes, never by the caller's file name (a renamed .exe stays a generic file).
 */

export type AttachmentKind = 'audio' | 'image' | 'file';

export type KnownFormat = 'm4a' | 'mp3' | 'wav' | 'webm' | 'png' | 'jpg' | 'heic';

export interface DetectedType {
  kind: AttachmentKind;
  /** Lower-case extension used for the stored file, without the dot. */
  ext: string;
  mime: string;
  /** True when the format was recognised from magic bytes. */
  sniffed: boolean;
}

export const FORMAT_INFO: Record<KnownFormat, { kind: AttachmentKind; mime: string }> = {
  m4a: { kind: 'audio', mime: 'audio/mp4' },
  mp3: { kind: 'audio', mime: 'audio/mpeg' },
  wav: { kind: 'audio', mime: 'audio/wav' },
  webm: { kind: 'audio', mime: 'audio/webm' },
  png: { kind: 'image', mime: 'image/png' },
  jpg: { kind: 'image', mime: 'image/jpeg' },
  heic: { kind: 'image', mime: 'image/heic' },
};

/** Extensions callers may use for the known formats (aliases → canonical). */
const EXT_ALIASES: Record<string, KnownFormat> = {
  m4a: 'm4a',
  mp4a: 'm4a',
  mp3: 'mp3',
  wav: 'wav',
  wave: 'wav',
  webm: 'webm',
  weba: 'webm',
  png: 'png',
  jpg: 'jpg',
  jpeg: 'jpg',
  heic: 'heic',
  heif: 'heic',
};

const MIME_ALIASES: Record<string, KnownFormat> = {
  'audio/mp4': 'm4a',
  'audio/m4a': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/webm': 'webm',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/heic': 'heic',
  'image/heif': 'heic',
};

/**
 * Extensions that could execute if the user double-clicked them in Finder.
 * Generic files with these extensions are stored as `.bin`; the original name
 * is kept only as metadata.
 */
const RISKY_EXTENSIONS = new Set([
  'app',
  'command',
  'tool',
  'sh',
  'zsh',
  'bash',
  'csh',
  'ksh',
  'fish',
  'py',
  'pl',
  'rb',
  'js',
  'mjs',
  'cjs',
  'jar',
  'pkg',
  'mpkg',
  'dmg',
  'scpt',
  'scptd',
  'applescript',
  'workflow',
  'action',
  'terminal',
  'webloc',
  'inetloc',
  'fileloc',
  'url',
  'exe',
  'bat',
  'cmd',
  'com',
  'msi',
  'ps1',
  'vbs',
  'dylib',
  'so',
  'kext',
  'plugin',
  'bundle',
  'prefpane',
  'saver',
  'osax',
  'service',
  'mobileconfig',
  'html',
  'htm',
  'svg',
  'xhtml',
]);

/** Text-like generic files the worker can read directly for extraction. */
export const TEXT_EXTENSIONS = new Set(['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'log', 'text']);

export function canonicalFormat(extOrMime: string | undefined): KnownFormat | undefined {
  if (!extOrMime) return undefined;
  const v = extOrMime.trim().toLowerCase().replace(/^\./, '');
  return EXT_ALIASES[v] ?? MIME_ALIASES[v.split(';')[0]!.trim()];
}

function ascii(buf: Uint8Array, start: number, len: number): string {
  let s = '';
  for (let i = start; i < start + len && i < buf.length; i++) s += String.fromCharCode(buf[i]!);
  return s;
}

const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']);
const M4A_BRANDS = new Set(['M4A ', 'M4B ', 'M4P ']);
const GENERIC_ISO_BRANDS = new Set([
  'isom',
  'iso2',
  'iso3',
  'iso4',
  'iso5',
  'iso6',
  'mp41',
  'mp42',
  'dash',
  '3gp4',
  '3gp5',
]);

/**
 * Identify a known format from the first bytes (≥ 64 recommended).
 * `hint` (declared extension or mime) only resolves genuinely ambiguous
 * containers (generic ISO-BMFF brands, which are used by both .m4a and .mp4).
 */
export function sniffFormat(head: Uint8Array, hint?: KnownFormat): KnownFormat | undefined {
  if (
    head.length >= 8 &&
    head[0] === 0x89 &&
    ascii(head, 1, 3) === 'PNG' &&
    head[4] === 0x0d &&
    head[5] === 0x0a
  ) {
    return 'png';
  }
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpg';
  if (head.length >= 12 && ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 4) === 'WAVE') return 'wav';
  if (head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
    // EBML: WebM declares DocType "webm"; plain Matroska is not accepted as webm.
    return ascii(head, 0, Math.min(head.length, 64)).includes('webm') ? 'webm' : undefined;
  }
  if (head.length >= 12 && ascii(head, 4, 4) === 'ftyp') {
    const major = ascii(head, 8, 4);
    if (HEIC_BRANDS.has(major)) return 'heic';
    if (M4A_BRANDS.has(major)) return 'm4a';
    if (GENERIC_ISO_BRANDS.has(major) && hint === 'm4a') return 'm4a';
    return undefined;
  }
  if (head.length >= 3 && ascii(head, 0, 3) === 'ID3') return 'mp3';
  if (head.length >= 2 && head[0] === 0xff && (head[1]! & 0xe0) === 0xe0) {
    const layer = (head[1]! >> 1) & 0x03; // 00 = reserved / AAC ADTS
    const version = (head[1]! >> 3) & 0x03; // 01 = reserved
    if (layer !== 0 && version !== 1) return 'mp3';
  }
  return undefined;
}

/** Lower-case, [a-z0-9] only, ≤ 10 chars; anything else becomes `bin`. */
export function safeGenericExtension(name: string | undefined): string {
  if (!name) return 'bin';
  const base = name.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return 'bin';
  const ext = base.slice(dot + 1).toLowerCase();
  if (!/^[a-z0-9]{1,10}$/.test(ext)) return 'bin';
  if (RISKY_EXTENSIONS.has(ext)) return 'bin';
  return ext;
}

export function extensionOf(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const base = name.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 && dot < base.length - 1 ? base.slice(dot + 1).toLowerCase() : undefined;
}

/** Combine sniffed bytes with the caller's hints. */
export function detectType(head: Uint8Array, originalName?: string, declaredMime?: string): DetectedType {
  const hint = canonicalFormat(extensionOf(originalName)) ?? canonicalFormat(declaredMime);
  const sniffed = sniffFormat(head, hint);
  if (sniffed) {
    const info = FORMAT_INFO[sniffed];
    return { kind: info.kind, ext: sniffed, mime: info.mime, sniffed: true };
  }
  return {
    kind: 'file',
    ext: safeGenericExtension(originalName),
    mime: 'application/octet-stream',
    sniffed: false,
  };
}

/**
 * Display-only file name: strips directories, control/bidi characters and
 * reserved characters, NFC-normalises and limits length. Never used on disk.
 */
export function sanitizeDisplayName(name: string | undefined, fallback = 'Untitled'): string {
  if (!name) return fallback;
  let base = name.split(/[\\/]/).pop() ?? '';
  base = base
    .normalize('NFC')
    // C0/C1 controls, bidi overrides/isolates, zero-width chars
    // eslint-disable-next-line no-control-regex, no-irregular-whitespace -- strips control/bidi/zero-width chars on purpose
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, '')
    .replace(/[:*?"<>|]/g, '_')
    .trim()
    .replace(/^\.+/, '');
  if (!base) return fallback;
  if (base.length > 180) {
    const ext = extensionOf(base);
    base = ext && ext.length <= 10 ? `${base.slice(0, 170)}….${ext}` : `${base.slice(0, 179)}…`;
  }
  return base;
}
