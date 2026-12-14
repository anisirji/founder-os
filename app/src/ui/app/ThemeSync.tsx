import { useEffect } from 'react';
import { usePreference } from '../hooks/preferences';

/** Applies the ui.theme preference (dark-first; 'system' follows macOS). */
export function ThemeSync() {
  const theme = usePreference('ui.theme') ?? 'dark';
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && mq.matches);
      document.documentElement.classList.toggle('dark', dark);
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);
  return null;
}
