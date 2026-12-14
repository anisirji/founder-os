import type { NavigateFunction } from 'react-router-dom';

/** Navigate to Settings and scroll to a section (`settings-<id>`); hash routing leaves no room for #anchors. */
export function goToSetting(navigate: NavigateFunction, id: string): void {
  navigate('/settings');
  setTimeout(() => document.getElementById(`settings-${id}`)?.scrollIntoView({ behavior: 'smooth' }), 80);
}
