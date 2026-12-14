import { describe, expect, it } from 'vitest';
import { extractionFingerprint, normalizeTitle, sha256Hex, utf8Encode } from '@core/logic/fingerprint';

describe('sha256Hex (known vectors)', () => {
  it.each([
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    [
      'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    ],
    [
      'The quick brown fox jumps over the lazy dog',
      'd7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592',
    ],
  ])('sha256(%j)', (input, hex) => {
    expect(sha256Hex(input)).toBe(hex);
  });
  it('handles multi-block input (1,000 "a")', () => {
    expect(sha256Hex('a'.repeat(1000))).toBe(
      '41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3',
    );
  });
  it('utf8 encodes multi-byte and astral chars', () => {
    expect([...utf8Encode('é')]).toEqual([0xc3, 0xa9]);
    expect([...utf8Encode('₹')]).toEqual([0xe2, 0x82, 0xb9]);
    expect([...utf8Encode('😀')]).toEqual([0xf0, 0x9f, 0x98, 0x80]);
  });
});

describe('normalizeTitle', () => {
  it.each([
    ['  Fix Learning   driver-login!! ', 'fix learning driver login'],
    ['Café résumé', 'cafe resume'],
    ['ＦＵＬＬ width', 'full width'],
    ['Call recruiter (Mon)', 'call recruiter mon'],
    ['नमस्ते  task', 'नमस्ते task'],
    ['', ''],
  ])('%j → %j', (input, out) => {
    expect(normalizeTitle(input)).toBe(out);
  });
});

describe('extractionFingerprint', () => {
  it('is stable across cosmetic title differences', () => {
    expect(extractionFingerprint('task', 'Fix Learning login', 'inb1')).toBe(
      extractionFingerprint('task', '  fix learning LOGIN!', 'inb1'),
    );
  });
  it('differs by type, title and inbox item', () => {
    const a = extractionFingerprint('task', 'Fix login', 'inb1');
    expect(extractionFingerprint('goal', 'Fix login', 'inb1')).not.toBe(a);
    expect(extractionFingerprint('task', 'Fix logout', 'inb1')).not.toBe(a);
    expect(extractionFingerprint('task', 'Fix login', 'inb2')).not.toBe(a);
  });
  it('field separator prevents concatenation collisions', () => {
    expect(extractionFingerprint('task', 'a', 'bc')).not.toBe(extractionFingerprint('task', 'ab', 'c'));
  });
  it('is 64 lowercase hex chars', () => {
    expect(extractionFingerprint('event', 'x', 'y')).toMatch(/^[0-9a-f]{64}$/);
  });
});
