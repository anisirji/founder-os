import type { ReactNode } from 'react';
import { Toaster } from '../../components/toast';
import { usePreferences } from '../../hooks/preferences';
import Onboarding from '.';

/** Shows the first-run wizard until `firstrun.completed`; then the normal app shell. */
export function FirstRunGate({ children }: { children: ReactNode }) {
  const q = usePreferences();
  if (!q.data) return null;
  if (q.data['firstrun.completed'] !== true)
    return (
      <>
        <Onboarding />
        <Toaster />
      </>
    );
  return <>{children}</>;
}
