/**
 * Type-level map of known preference keys → value types, filled by declaration merging from `*.prefs.ts`:
 *
 *   declare module '@shared/preferences' { interface PreferenceMap { 'checkin.cadence_minutes': number } }
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface PreferenceMap {}

export type PreferenceKey = keyof PreferenceMap & string;
