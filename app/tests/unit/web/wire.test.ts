import { describe, expect, it } from 'vitest';
import { decodeWire, encodeWire, WireError } from '@core/web/wire';
import * as client from '../../../src/ui/lib/wire';

describe('web bridge wire format', () => {
  const bytes = new Uint8Array([0, 1, 2, 250, 255]);

  it('round-trips binary values both ways between browser and server codecs', () => {
    const input = { data: bytes, nested: [{ buf: bytes.buffer.slice(0) }], text: 'hi', n: 3, none: null };
    const onWire = JSON.parse(JSON.stringify(client.encodeWire(input))) as unknown;
    expect(onWire).toMatchObject({ data: { $bytes: 'AAEC+v8=' }, text: 'hi' });
    const server = decodeWire(onWire) as { data: Uint8Array; nested: [{ buf: Uint8Array }] };
    expect([...server.data]).toEqual([...bytes]);
    expect([...server.nested[0].buf]).toEqual([...bytes]);

    const back = client.decodeWire(
      JSON.parse(JSON.stringify(encodeWire({ ok: true, data: { file: Buffer.from(bytes) } }))),
    ) as {
      data: { file: Uint8Array };
    };
    expect(back.data.file).toBeInstanceOf(Uint8Array);
    expect([...back.data.file]).toEqual([...bytes]);
  });

  it('only decodes an object whose single key is $bytes, and rejects bad base64 / prototype keys / deep nesting', () => {
    expect(decodeWire({ $bytes: 'AA==', other: 1 })).toEqual({ $bytes: 'AA==', other: 1 });
    expect(() => decodeWire({ $bytes: 'not base64!' })).toThrow(WireError);
    const polluted = decodeWire(JSON.parse('{"__proto__":{"admin":true},"a":1}')) as Record<string, unknown>;
    expect(polluted).toEqual({ a: 1 });
    expect(({} as Record<string, unknown>).admin).toBeUndefined();
    let deep: unknown = 1;
    for (let i = 0; i < 100; i += 1) deep = [deep];
    expect(() => decodeWire(deep)).toThrow(WireError);
  });
});
