import { useState } from 'react';
import type { PreferenceMap } from '@shared/preferences';
import type { SectionMeta } from '../../../lib/collect';
import { Input } from '../../../components/ui/input';
import { toast } from '../../../components/toast';
import { usePreference, useSetPreference } from '../../../hooks/preferences';
import { SettingRow } from '../SettingRow';

export const section: SectionMeta = {
  id: 'working-hours',
  title: 'Working hours',
  order: 100,
  group: 'planning',
};

type Hours = PreferenceMap['work.hours'];
export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const LABEL: Record<(typeof DAYS)[number], string> = {
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  sat: 'Sat',
  sun: 'Sun',
};

/** Days + start/end per day (DECISIONS §9/§23, default 09:00–20:00 Mon–Sat) and the time zone. */
export default function WorkingHoursSection() {
  const hours = usePreference('work.hours');
  const tz = usePreference('work.timezone');
  const set = useSetPreference();
  const [tzDraft, setTzDraft] = useState<string | null>(null);
  if (!hours) return null;
  const save = (next: Hours) =>
    set.mutate({ key: 'work.hours', value: next }, { onError: (e) => toast(e.message, 'error') });
  return (
    <div className="flex flex-col gap-2" data-testid="settings-section-hours">
      <div className="grid gap-2 rounded-lg border bg-card p-3">
        {DAYS.map((d) => {
          const day = hours[d];
          return (
            // narrow panels: the day and both times on one line while they fit; touch screens open their own
            // time picker on tap, so the picker icon is hidden there to leave room for the time
            <div key={d} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm @lg:gap-x-3">
              <label className="flex h-10 w-14 shrink-0 items-center gap-2 @lg:h-auto @lg:w-20">
                <input
                  type="checkbox"
                  data-testid={`settings-hours-day-${d}`}
                  checked={!!day}
                  onChange={(e) =>
                    save({ ...hours, [d]: e.target.checked ? { start: '09:00', end: '20:00' } : null })
                  }
                />
                {LABEL[d]}
              </label>
              {day ? (
                <div className="flex min-w-0 flex-1 basis-44 items-center gap-2 @lg:flex-none @lg:basis-auto">
                  <Input
                    type="time"
                    className="h-10 min-w-0 flex-1 px-2 pointer-coarse:[&::-webkit-calendar-picker-indicator]:hidden @lg:h-9 @lg:w-32 @lg:flex-none @lg:px-3"
                    data-testid={`settings-hours-start-${d}`}
                    value={day.start}
                    onChange={(e) =>
                      e.target.value && save({ ...hours, [d]: { ...day, start: e.target.value } })
                    }
                  />
                  <span className="text-muted-foreground">to</span>
                  <Input
                    type="time"
                    className="h-10 min-w-0 flex-1 px-2 pointer-coarse:[&::-webkit-calendar-picker-indicator]:hidden @lg:h-9 @lg:w-32 @lg:flex-none @lg:px-3"
                    data-testid={`settings-hours-end-${d}`}
                    value={day.end}
                    onChange={(e) =>
                      e.target.value && save({ ...hours, [d]: { ...day, end: e.target.value } })
                    }
                  />
                </div>
              ) : (
                <span className="text-xs text-muted-foreground">Day off</span>
              )}
            </div>
          );
        })}
      </div>
      <SettingRow
        label="Time zone"
        hint="IANA name, e.g. Asia/Kolkata. Used for days and check-ins."
        control="full"
      >
        <Input
          className="h-10 w-full @lg:h-9 @lg:w-56"
          aria-label="Time zone"
          data-testid="settings-timezone"
          value={tzDraft ?? tz ?? ''}
          onChange={(e) => setTzDraft(e.target.value)}
          onBlur={() => {
            if (tzDraft == null || tzDraft === tz) return;
            try {
              new Intl.DateTimeFormat('en', { timeZone: tzDraft });
            } catch {
              toast(`Unknown time zone: ${tzDraft}`, 'error');
              setTzDraft(null);
              return;
            }
            set.mutate({ key: 'work.timezone', value: tzDraft }, { onSettled: () => setTzDraft(null) });
          }}
        />
      </SettingRow>
    </div>
  );
}
