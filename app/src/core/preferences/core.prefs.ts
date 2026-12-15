import { z } from 'zod';
import { definePreference } from './define';

/** Core / shell preferences. Domain agents add their own `<domain>.prefs.ts` files. */

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24h)');
const daySchema = z.object({ start: hhmm, end: hhmm }).nullable();

export const workingHours = definePreference({
  key: 'work.hours',
  description: 'Working hours per weekday (null = day off). Local time in work.timezone.',
  schema: z.object({
    mon: daySchema,
    tue: daySchema,
    wed: daySchema,
    thu: daySchema,
    fri: daySchema,
    sat: daySchema,
    sun: daySchema,
  }),
  default: {
    mon: { start: '09:00', end: '20:00' },
    tue: { start: '09:00', end: '20:00' },
    wed: { start: '09:00', end: '20:00' },
    thu: { start: '09:00', end: '20:00' },
    fri: { start: '09:00', end: '20:00' },
    sat: { start: '09:00', end: '20:00' },
    sun: null,
  },
});

export const timezone = definePreference({
  key: 'work.timezone',
  description: 'IANA time zone used for display and day boundaries.',
  schema: z.string().min(1),
  default: 'Asia/Kolkata',
});

export const theme = definePreference({
  key: 'ui.theme',
  description: 'Colour theme (dark-first).',
  schema: z.enum(['dark', 'light', 'system']),
  default: 'dark',
});

export const launchAtLogin = definePreference({
  key: 'system.launch_at_login',
  description: 'Start Founder OS at login and restart it after a crash (packaged app only).',
  schema: z.boolean(),
  default: true,
});

export const keepAwake = definePreference({
  key: 'system.keep_awake',
  description: 'Keep the Mac from idle-sleeping while Founder OS runs, so remote access stays up.',
  schema: z.boolean(),
  default: true,
});

export const aiProvider = definePreference({
  key: 'ai.provider',
  description: 'AI provider used for ALL AI tasks (transcription always uses OpenAI).',
  schema: z.enum(['anthropic', 'openai']),
  default: 'anthropic',
});

export const aiModels = definePreference({
  key: 'ai.models',
  description: 'Model ids per provider. Strings so they are easy to change.',
  schema: z.object({
    anthropic: z.object({ main: z.string().min(1) }),
    openai: z.object({ main: z.string().min(1), transcribe: z.string().min(1) }),
  }),
  default: {
    // DECISIONS §23 (Sonnet for everything, Opus selectable); OpenAI ids match core/ai/models.ts.
    anthropic: { main: 'claude-sonnet-5-5' },
    openai: { main: 'gpt-6.2-sol', transcribe: 'gpt-transcribe' },
  },
});

export const aiDailyCap = definePreference({
  key: 'ai.daily_auto_cap',
  description: 'Maximum automatic AI requests per day; manual requests still work after the cap.',
  schema: z.number().int().min(0),
  default: 50,
});

export const inboxAutoProcess = definePreference({
  key: 'inbox.auto_process',
  description: 'Process inbox items with AI automatically on capture (within the daily cap).',
  schema: z.boolean(),
  default: true,
});

export const checkinCadence = definePreference({
  key: 'checkin.cadence_minutes',
  description: 'Minutes between check-ins during working hours.',
  schema: z.number().int().min(15).max(240),
  default: 60,
});

export const hotkeys = definePreference({
  key: 'hotkeys',
  description: 'Global hotkeys (Electron accelerator strings). Empty string disables.',
  schema: z.object({
    quickCapture: z.string(),
    voiceCapture: z.string(),
    screenshotCapture: z.string(),
  }),
  default: {
    quickCapture: 'Alt+Shift+Space',
    voiceCapture: 'Alt+Command+R',
    screenshotCapture: 'Alt+Command+V',
  },
});

export const mcp = definePreference({
  key: 'mcp',
  description: 'Local MCP server (off by default).',
  schema: z.object({ enabled: z.boolean(), port: z.number().int().min(1024).max(65535) }),
  default: { enabled: false, port: 7457 },
});

declare module '@shared/preferences' {
  interface PreferenceMap {
    'work.hours': z.output<typeof workingHours.schema>;
    'work.timezone': string;
    'ui.theme': 'dark' | 'light' | 'system';
    'system.launch_at_login': boolean;
    'system.keep_awake': boolean;
    'ai.provider': 'anthropic' | 'openai';
    'ai.models': z.output<typeof aiModels.schema>;
    'ai.daily_auto_cap': number;
    'inbox.auto_process': boolean;
    'checkin.cadence_minutes': number;
    hotkeys: z.output<typeof hotkeys.schema>;
    mcp: z.output<typeof mcp.schema>;
  }
}
