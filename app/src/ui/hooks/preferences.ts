import type { PreferenceKey, PreferenceMap } from '@shared/preferences';
import { useCommandMutation, useCommandQuery } from '../lib/query';

/** All preferences (merged over defaults). */
export function usePreferences() {
  return useCommandQuery('get_preferences', {}, { entities: ['preferences'] });
}

/** One typed preference value (undefined while loading). */
export function usePreference<K extends PreferenceKey>(key: K): PreferenceMap[K] | undefined {
  const q = usePreferences();
  return q.data?.[key] as PreferenceMap[K] | undefined;
}

export function useSetPreference() {
  return useCommandMutation('set_preference');
}
