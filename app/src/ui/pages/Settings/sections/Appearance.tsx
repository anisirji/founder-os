import type { SectionMeta } from '../../../lib/collect';
import { cn } from '@ui/lib/utils';
import { usePreference, useSetPreference } from '../../../hooks/preferences';
import { SettingRow } from '../SettingRow';

export const section: SectionMeta = { id: 'appearance', title: 'Appearance', order: 900, group: 'general' };

const OPTIONS = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
  { value: 'system', label: 'System' },
] as const;

export default function AppearanceSection() {
  const theme = usePreference('ui.theme') ?? 'dark';
  const set = useSetPreference();
  return (
    <SettingRow label="Theme" hint="Dark-first. System follows macOS.">
      <div className="flex rounded-md border p-0.5" role="radiogroup" aria-label="Theme">
        {OPTIONS.map((o) => (
          <button
            key={o.value}
            role="radio"
            aria-checked={theme === o.value}
            onClick={() => set.mutate({ key: 'ui.theme', value: o.value })}
            className={cn(
              'rounded px-3 py-1 text-xs text-muted-foreground',
              theme === o.value && 'bg-secondary text-foreground',
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </SettingRow>
  );
}
