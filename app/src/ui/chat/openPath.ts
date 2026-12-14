import type { NavigateFunction } from 'react-router-dom';
import { goToSetting } from '../pages/Settings/goTo';
import { useTimelineStore } from '../pages/Timeline/store';

/**
 * Open an in-app path produced by chat cards or the model's `navigate` tool. Timeline view/date live in the
 * Timeline store (not the URL) and Settings sections are scrolled to, so both are applied here.
 */
export function openPath(navigate: NavigateFunction, path: string): void {
  const [base = '/', query = ''] = path.split('?');
  const params = new URLSearchParams(query);
  if (base === '/timeline') {
    const s = useTimelineStore.getState();
    const view = params.get('view');
    if (view === 'day' || view === 'week' || view === 'month') s.setView(view);
    const date = params.get('date');
    if (date) s.setDate(date);
    navigate('/timeline');
    return;
  }
  if (base === '/settings' && params.get('section')) {
    goToSetting(navigate, params.get('section')!);
    return;
  }
  navigate(path);
}
