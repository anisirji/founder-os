import { useState } from 'react';
import type { SectionMeta } from '../../../lib/collect';
import { Input } from '../../../components/ui/input';
import { toast } from '../../../components/toast';
import { usePreference, useSetPreference } from '../../../hooks/preferences';
import { SettingRow } from '../SettingRow';

export const section: SectionMeta = { id: 'profile', title: 'Profile', order: 50, group: 'general' };

/** `profile.name`: what the Home greeting and the AI call you. */
export default function ProfileSection() {
  const name = usePreference('profile.name');
  const set = useSetPreference();
  const [draft, setDraft] = useState<string | null>(null);
  const save = () => {
    if (draft === null) return;
    const value = draft.trim();
    setDraft(null);
    if (value === (name ?? '')) return;
    set.mutate({ key: 'profile.name', value }, { onError: (e) => toast(e.message, 'error') });
  };
  return (
    <SettingRow
      label="Your name"
      hint="Used in the Home greeting and by the AI. Leave empty for none."
      control="full"
    >
      <Input
        className="h-10 w-full @lg:h-9 @lg:w-48"
        data-testid="settings-profile-name"
        value={draft ?? name ?? ''}
        maxLength={60}
        placeholder="e.g. Alex"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === 'Enter' && save()}
      />
    </SettingRow>
  );
}
