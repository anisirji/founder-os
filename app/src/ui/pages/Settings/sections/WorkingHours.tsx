import { useState } from 'react';
import type { PreferenceMap } from '@shared/preferences';
import type { SectionMeta } from '../../../lib/collect';
import { Input } from '../../../components/ui/input';
import { toast } from '../../../components/toast';
import { usePreference, useSetPreference } from '../../../hooks/preferences';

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
            <div key={d} className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
              <label className="flex w-20 items-center gap-2">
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
                <div className="flex items-center gap-2">
                  <Input
                    type="time"
                    className="w-[7.5rem] sm:w-32"
                    data-testid={`settings-hours-start-${d}`}
                    value={day.start}
                    onChange={(e) =>
                      e.target.value && save({ ...hours, [d]: { ...day, start: e.target.value } })
                    }
                  />
                  <span className="text-muted-foreground">to</span>
                  <Input
                    type="time"
                    className="w-[7.5rem] sm:w-32"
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
      <label className="flex items-center justify-between gap-4 rounded-lg border bg-card px-4 py-3 text-sm">
        <span>
          Time zone
          <span className="block text-xs text-muted-foreground">
            IANA name, e.g. Asia/Kolkata. Used for days and check-ins.
          </span>
        </span>
        <Input
          className="w-56"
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
      </label>
    </div>
  );
}
