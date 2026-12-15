import type { NavigateFunction } from 'react-router-dom';

/** Open Settings on the tab that holds a section (`settings-<id>`) and scroll to it (see Settings/index.tsx). */
export function goToSetting(navigate: NavigateFunction, id: string): void {
  navigate(`/settings?section=${encodeURIComponent(id)}`);
}
