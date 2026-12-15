import type { SectionMeta } from '../../../lib/collect';
import { usePreference, useSetPreference } from '../../../hooks/preferences';
import { Segmented, SettingRow } from '../SettingRow';

export const section: SectionMeta = {
  id: 'checkin-cadence',
  title: 'Check-in cadence',
  order: 200,
  group: 'planning',
};

const OPTIONS = [30, 45, 60, 90, 120].map((m) => ({
  value: m,
  label: m < 60 ? `${m}m` : `${m / 60}h`.replace('.5h', 'h 30m'),
  testId: `settings-checkin-cadence-${m}`,
}));

/** Minutes between check-ins during working hours (aligned to local midnight; 60 = on the hour). */
export default function CheckinCadenceSection() {
  const value = usePreference('checkin.cadence_minutes') ?? 60;
  const set = useSetPreference();
  return (
    <div data-testid="settings-section-checkins">
      <SettingRow
        label="Ask what I'm doing every"
        hint="Check-ins pause during meetings, breaks and protected blocks."
        control="full"
      >
        <Segmented
          label="Check-in cadence"
          value={value}
          options={OPTIONS}
          onChange={(m) => set.mutate({ key: 'checkin.cadence_minutes', value: m })}
        />
      </SettingRow>
    </div>
  );
}
