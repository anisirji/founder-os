import type { SectionMeta } from '../../../lib/collect';
import { Switch } from '@ui/components/ui/switch';
import { usePreference, useSetPreference } from '../../../hooks/preferences';
import { SettingRow } from '../SettingRow';

export const section: SectionMeta = {
  id: 'startup',
  title: 'Always on',
  order: 910,
  desktopOnly: true,
  group: 'general',
};

/** Always on: launch at login + restart after a crash (launchd agent), and no idle sleep (remote access). */
export default function StartupSection() {
  const launch = usePreference('system.launch_at_login') ?? true;
  const awake = usePreference('system.keep_awake') ?? true;
  const set = useSetPreference();
  return (
    <div className="flex flex-col gap-2">
      <SettingRow
        label="Start with the Mac"
        hint="Opens quietly in the menu bar when you log in, and restarts by itself if it ever crashes. Quitting from the menu is respected."
      >
        <Switch
          checked={launch}
          onCheckedChange={(v) => set.mutate({ key: 'system.launch_at_login', value: v })}
          aria-label="Start with the Mac"
          data-testid="settings-launch-at-login"
        />
      </SettingRow>
      <SettingRow
        label="Keep the Mac awake"
        hint="Stops idle sleep so the web version and MCP stay reachable while you are away. The screen can still turn off. Closing the lid still sleeps the Mac."
      >
        <Switch
          checked={awake}
          onCheckedChange={(v) => set.mutate({ key: 'system.keep_awake', value: v })}
          aria-label="Keep the Mac awake"
          data-testid="settings-keep-awake"
        />
      </SettingRow>
    </div>
  );
}
