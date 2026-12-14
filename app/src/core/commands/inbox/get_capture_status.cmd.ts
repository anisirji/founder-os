import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { getCapturePort } from '../../capture/port';

/** Voice dump state and the last hotkey registration report (Settings → Hotkeys shows it). */
const command = defineCommand({
  name: 'get_capture_status',
  description: 'Voice dump state and global hotkey registration status.',
  input: z.object({}),
  output: z.object({
    available: z.boolean(),
    voice: z.object({ state: z.string(), startedAt: z.string().nullable() }),
    hotkeys: z
      .array(
        z.object({
          action: z.string(),
          requested: z.string().nullable(),
          active: z.string().nullable(),
          status: z.string(),
          message: z.string().nullable(),
        }),
      )
      .nullable(),
  }),
  mutates: false,
  exposeToAi: false,
  run() {
    const p = getCapturePort();
    const v = p?.voiceState();
    const report = p?.hotkeyReport() ?? null;
    return {
      available: !!p,
      voice: { state: v?.state ?? 'idle', startedAt: v?.startedAt ?? null },
      hotkeys: report
        ? report.results.map((r) => ({
            action: r.action,
            requested: r.requested,
            active: r.active,
            status: r.status,
            message: r.message ?? null,
          }))
        : null,
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_capture_status: typeof command;
  }
}
