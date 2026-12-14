import { mkdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { newId } from '../../db/ids';
import { exportAniosJson, exportAniosZip } from '../../importexport';
import { exportReadersFromDb } from '../../importexport/appReaders';
import { getPlatform } from '../../platform';
import { getPreference } from '../../preferences/read';
import { localDate } from '../reports/schemas';

/**
 * Export to `.anios.json` (or a ZIP bundle with attachments): everything, or a local date range. The file has
 * no database ids, secrets or API keys and round-trips through import_anios. Written to <userData>/exports.
 */
const command = defineCommand({
  name: 'export_anios',
  description: 'Export data as an .anios.json file (full or a date range), or a ZIP bundle with attachments.',
  input: z
    .object({
      from: localDate.optional(),
      to: localDate.optional(),
      format: z.enum(['json', 'zip']).default('json'),
      note: z.string().max(200).optional(),
      /** Absolute output path; default <userData>/exports/<name>. */
      path: z.string().optional(),
    })
    .refine((v) => (v.from == null) === (v.to == null), { message: 'Give both from and to', path: ['to'] })
    .refine((v) => !v.from || !v.to || v.from <= v.to, {
      message: 'from must be on or before to',
      path: ['to'],
    }),
  output: z.object({
    path: z.string(),
    format: z.enum(['json', 'zip']),
    bytes: z.number(),
    warnings: z.array(z.string()),
  }),
  mutates: false,
  exposeToAi: false,
  run(ctx, input) {
    const platform = getPlatform();
    const tz = getPreference(ctx.db, 'work.timezone');
    const range = input.from && input.to ? { from: input.from, to: input.to } : undefined;
    const readers = exportReadersFromDb(ctx.db, platform.paths.attachments);
    const opts = { timezone: tz, range, note: input.note, now: ctx.now, newId: () => newId() };
    const stamp = ctx.nowIso.replace(/[:.]/g, '-');
    const name = `founder-os-${range ? `${range.from}_${range.to}` : 'full'}-${stamp}.${input.format === 'zip' ? 'zip' : 'anios.json'}`;
    if (input.path && !isAbsolute(input.path))
      throw new CommandError('validation_error', 'Use an absolute path', 'path');
    const dir = join(platform.paths.userData, 'exports');
    const out = input.path ?? join(dir, name);
    if (!input.path) mkdirSync(dir, { recursive: true });
    if (input.format === 'zip') {
      const r = exportAniosZip(readers, opts);
      writeFileSync(out, r.bytes);
      return { path: out, format: 'zip' as const, bytes: r.bytes.length, warnings: r.warnings };
    }
    const r = exportAniosJson(readers, opts);
    writeFileSync(out, r.text);
    return { path: out, format: 'json' as const, bytes: Buffer.byteLength(r.text), warnings: r.warnings };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    export_anios: typeof command;
  }
}
