import {
  CalendarDays,
  Clock,
  Database,
  FlaskConical,
  Globe,
  SlidersHorizontal,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';

/**
 * Settings tabs. A section picks one with `section.group` (falls back to "general"); tabs without a visible
 * section (desktop-only ones in the web version, demo-only ones outside the demo) are hidden.
 */
export interface SettingsGroup {
  id: string;
  label: string;
  description: string;
  icon: LucideIcon;
}

export const SETTINGS_GROUPS: readonly SettingsGroup[] = [
  {
    id: 'demo',
    label: 'About',
    description: 'What this live demo is and what it leaves out.',
    icon: FlaskConical,
  },
  {
    id: 'general',
    label: 'General',
    description: 'Your name, look, startup and keyboard shortcuts.',
    icon: SlidersHorizontal,
  },
  {
    id: 'planning',
    label: 'Planning',
    description: 'Working hours, check-ins and the projects your time goes to.',
    icon: Clock,
  },
  {
    id: 'ai',
    label: 'AI',
    description: 'Provider, API keys, models and the daily spending cap.',
    icon: Sparkles,
  },
  {
    id: 'calendar',
    label: 'Calendar',
    description: 'Import events from Google Calendar.',
    icon: CalendarDays,
  },
  {
    id: 'remote',
    label: 'Remote & MCP',
    description: 'Let Codex, ChatGPT and Claude use Founder OS, and open it on the web.',
    icon: Globe,
  },
  { id: 'data', label: 'Data', description: 'Import, export and backups.', icon: Database },
];

export const DEFAULT_GROUP = 'general';
