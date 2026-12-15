import { useQuery } from '@tanstack/react-query';
import type { SectionMeta } from '../../../lib/collect';
import { runByName } from '../../../hooks/reports';
import { Kbd } from '../../../components/ui/kbd';
import { usePreference } from '../../../hooks/preferences';
import { SettingRow } from '../SettingRow';

export const section: SectionMeta = {
  id: 'hotkeys',
  title: 'Hotkeys',
  order: 850,
  desktopOnly: true,
  group: 'general',
};

const SYMBOL: Record<string, string> = {
  Alt: '⌥',
  Option: '⌥',
  Shift: '⇧',
  Command: '⌘',
  Cmd: '⌘',
  CommandOrControl: '⌘',
  CmdOrCtrl: '⌘',
  Control: '⌃',
  Ctrl: '⌃',
  Space: 'Space',
};

export const formatAccelerator = (acc: string) =>
  acc
    ? acc
        .split('+')
        .map((k) => SYMBOL[k] ?? k.toUpperCase())
        .join('')
    : 'Off';

/** Read-only list of the global hotkeys (DECISIONS §10) and the in-app shortcuts. */
/** Registration status from the capture domain's `get_capture_status` (by name); absent → preference only. */
function useCaptureStatus() {
  return useQuery({
    queryKey: ['cmd', 'get_capture_status', {}],
    queryFn: async () => {
      const r = await runByName('get_capture_status', {});
      return r.ok
        ? (r.data as {
            hotkeys?: Record<string, { accelerator?: string; registered?: boolean; error?: string | null }>;
          })
        : null;
    },
    meta: { entities: ['preferences'] },
  });
}

export default function HotkeysSection() {
  const keys = usePreference('hotkeys');
  const status = useCaptureStatus().data?.hotkeys;
  const note = (k: string) => {
    const st = status?.[k];
    if (!st) return undefined;
    return st.registered === false ? (st.error ?? 'Not registered (used by another app?)') : 'Active';
  };
  const rows: Array<[string, string, string?]> = [
    ['Quick capture', formatAccelerator(keys?.quickCapture ?? ''), note('quickCapture')],
    ['Voice capture', formatAccelerator(keys?.voiceCapture ?? ''), note('voiceCapture')],
    ['Screenshot to Inbox', formatAccelerator(keys?.screenshotCapture ?? ''), note('screenshotCapture')],
    ['Command palette', '⌘K'],
    ['Quick add task', '⌘N'],
    ['AI panel', '⌘J'],
    ['Undo', '⌘Z'],
    ['Start / pause timer (Today)', 'Space'],
  ];
  return (
    <div className="grid grid-cols-1 gap-2 @xl:grid-cols-2" data-testid="settings-section-hotkeys">
      {rows.map(([label, key, hint]) => (
        <SettingRow key={label} label={label} hint={hint} control="inline">
          <Kbd
            keys={
              key === 'Space' || key === 'Off'
                ? [key]
                : [...key.replace('Space', ' ').trimEnd()].concat(key.endsWith('Space') ? ['Space'] : [])
            }
          />
        </SettingRow>
      ))}
    </div>
  );
}
