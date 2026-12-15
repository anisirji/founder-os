import type { SectionMeta } from '../../../lib/collect';
import { usePreference, useSetPreference } from '../../../hooks/preferences';
import { Segmented, SettingRow } from '../SettingRow';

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
    <SettingRow label="Theme" hint="Dark-first. System follows macOS." control="full">
      <Segmented
        label="Theme"
        value={theme}
        options={OPTIONS}
        onChange={(v) => set.mutate({ key: 'ui.theme', value: v })}
      />
    </SettingRow>
  );
}
