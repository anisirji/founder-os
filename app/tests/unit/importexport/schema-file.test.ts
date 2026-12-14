import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildJsonSchema, jsonSchemaText, OPERATION_NAMES, validateAniosFile } from '@core/importexport';

const schemaPath = new URL('../../../src/core/importexport/schema/anios-1.0.schema.json', import.meta.url);

describe('published JSON Schema', () => {
  it('schema/anios-1.0.schema.json is up to date (UPDATE_SCHEMA=1 to regenerate)', () => {
    const text = jsonSchemaText();
    if (process.env.UPDATE_SCHEMA || !existsSync(schemaPath)) writeFileSync(schemaPath, text);
    expect(readFileSync(schemaPath, 'utf8')).toBe(text);
  });

  it('describes every op with a const discriminator', () => {
    const s = JSON.stringify(buildJsonSchema());
    for (const op of OPERATION_NAMES) expect(s).toContain(`"const":"${op}"`);
    expect(buildJsonSchema()).toMatchObject({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
    });
  });

  it('every example file is valid', () => {
    const dir = new URL('../../../src/core/importexport/examples/', import.meta.url);
    const files = readdirSync(dir).filter((f) => f.endsWith('.anios.json'));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const r = validateAniosFile(readFileSync(new URL(f, dir), 'utf8'));
      expect(r.ok ? 'ok' : JSON.stringify(r.errors), f).toBe('ok');
    }
  });

  it('the example in PROMPT.md is valid', () => {
    const md = readFileSync(
      new URL('../../../src/core/importexport/examples/PROMPT.md', import.meta.url),
      'utf8',
    );
    const blocks = [...md.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]!);
    const full = blocks.find((b) => b.includes('"operations": [\n'))!;
    const r = validateAniosFile(full);
    expect(r.ok ? 'ok' : JSON.stringify(r.errors)).toBe('ok');
  });
});
