import { existsSync, readFileSync } from 'node:fs';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { inboxItems } from '../../db/schema';
import { resolveAttachment } from '../../inbox/attachments';

/**
 * The original attachment bytes (or the HEIC JPEG preview) for display in the renderer, which turns them into
 * a blob: URL. Not exposed to AI / MCP.
 */
const command = defineCommand({
  name: 'get_inbox_attachment',
  description: 'Read an inbox item attachment for display.',
  input: z.object({ id: z.string() }),
  output: z.object({ mime: z.string(), data: z.instanceof(Uint8Array).nullable(), name: z.string() }),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  run(ctx, input) {
    const item = ctx.getOrThrow(inboxItems, input.id);
    if (!item.attachmentPath) throw new CommandError('not_found', 'This item has no attachment');
    let rel = item.attachmentPath;
    let mime = item.mime ?? 'application/octet-stream';
    if (rel.endsWith('.heic')) {
      const preview = item.previewPath ?? rel.replace(/\.heic$/, '.preview.jpg');
      if (!existsSync(resolveAttachment(preview)))
        return { mime, data: null, name: item.originalName ?? rel };
      rel = preview;
      mime = 'image/jpeg';
    }
    const abs = resolveAttachment(rel);
    if (!existsSync(abs)) throw new CommandError('not_found', 'The attachment file is missing');
    return { mime, data: new Uint8Array(readFileSync(abs)), name: item.originalName ?? rel };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_inbox_attachment: typeof command;
  }
}
