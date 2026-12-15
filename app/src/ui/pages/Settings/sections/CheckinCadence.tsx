import type { SectionMeta } from '../../../lib/collect';
import { cn } from '../../../lib/utils';
import { usePreference, useSetPreference } from '../../../hooks/preferences';
import { SettingRow } from '../SettingRow';

export const section: SectionMeta = {
  id: 'checkin-cadence',
  title: 'Check-in cadence',
  order: 200,
  group: 'planning',
};

const OPTIONS = [30, 45, 60, 90, 120];

/** Minutes between check-ins during working hours (aligned to local midnight; 60 = on the hour). */
export default function CheckinCadenceSection() {
  const value = usePreference('checkin.cadence_minutes') ?? 60;
  const set = useSetPreference();
  return (
    <div data-testid="settings-section-checkins">
      <SettingRow
        label="Ask what I'm doing every"
        hint="Check-ins pause during meetings, breaks and protected blocks."
      >
        <div className="flex rounded-md border p-0.5" role="radiogroup" aria-label="Check-in cadence">
          {OPTIONS.map((m) => (
            <button
              key={m}
              role="radio"
              aria-checked={value === m}
              data-testid={`settings-checkin-cadence-${m}`}
              onClick={() => set.mutate({ key: 'checkin.cadence_minutes', value: m })}
              className={cn(
                'rounded px-2.5 py-1 text-xs text-muted-foreground',
                value === m && 'bg-secondary text-foreground',
              )}
            >
              {m < 60 ? `${m}m` : `${m / 60}h`.replace('.5h', 'h 30m')}
            </button>
          ))}
        </div>
      </SettingRow>
    </div>
  );
}
