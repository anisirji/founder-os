import type { SectionMeta } from '../../../lib/collect';
import { Switch } from '@ui/components/ui/switch';
import { usePreference, useSetPreference } from '../../../hooks/preferences';
import { SettingRow } from '../SettingRow';

export const section: SectionMeta = { id: 'startup', title: 'Startup', order: 910, desktopOnly: true };

export default function StartupSection() {
  const on = usePreference('system.launch_at_login') ?? true;
  const set = useSetPreference();
  return (
    <SettingRow
      label="Launch at login"
      hint="Founder OS starts quietly in the menu bar. Closing the window keeps it running."
    >
      <Switch
        checked={on}
        onCheckedChange={(v) => set.mutate({ key: 'system.launch_at_login', value: v })}
        aria-label="Launch at login"
      />
    </SettingRow>
  );
}
