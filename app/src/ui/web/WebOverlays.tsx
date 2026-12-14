import { useEffect, useRef } from 'react';
import { WifiOff, X } from 'lucide-react';
import { Button } from '../components/ui/button';
import { usePendingCheckin } from '../hooks/checkins';
import { useTimeFormat } from '../hooks/sessions';
import { isWeb } from '../lib/webBridge';
import { CheckinForm } from '../mini/QuickCheckin/CheckinForm';
import { useWebUi } from './store';

/**
 * Web-only overlays (mounted by the Shell; render nothing in the desktop app):
 * - the Quick Check-in as an in-page sheet (the desktop's 360×220 always-on-top window), opened by
 *   open_quick_checkin and automatically when a new check-in comes due;
 * - a "Reconnecting to your Mac…" strip while the live event stream is down.
 */
export function WebOverlays() {
  if (!isWeb()) return null;
  return (
    <>
      <ConnectionStrip />
      <CheckinSheet />
    </>
  );
}

function ConnectionStrip() {
  const conn = useWebUi((s) => s.connection);
  if (conn !== 'reconnecting') return null;
  return (
    <div
      className="fixed inset-x-0 top-0 z-50 flex items-center justify-center gap-2 bg-warning/90 px-3 py-1 text-xs font-medium text-background"
      role="status"
      data-testid="web-reconnecting"
    >
      <WifiOff className="size-3.5" /> Reconnecting to Founder OS on your Mac…
    </div>
  );
}

function CheckinSheet() {
  const { open } = useWebUi((s) => s.checkin);
  const close = useWebUi((s) => s.closeCheckin);
  const openCheckin = useWebUi((s) => s.openCheckin);
  const pending = usePendingCheckin();
  const time = useTimeFormat();
  const checkin = pending.data?.checkin ?? null;
  const seen = useRef<string | null | undefined>(undefined);

  // A check-in that comes due while the page is open pops up, like the desktop mini window does.
  useEffect(() => {
    if (pending.isLoading) return;
    const id = checkin?.id ?? null;
    if (seen.current !== undefined && id && id !== seen.current) openCheckin({ checkinId: id });
    seen.current = id;
  }, [checkin?.id, pending.isLoading, openCheckin]);

  // Answered or skipped → the sheet closes by itself.
  useEffect(() => {
    if (open && !pending.isLoading && !checkin) {
      const t = setTimeout(close, 1200);
      return () => clearTimeout(t);
    }
  }, [open, checkin, pending.isLoading, close]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center"
      onClick={close}
      data-testid="web-checkin"
    >
      <div
        role="dialog"
        aria-label="Quick check-in"
        className="w-full max-w-[440px] rounded-t-2xl border bg-surface p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <span className="text-sm font-semibold">
            {checkin
              ? checkin.catchUp
                ? 'Catch-up check-in'
                : `Check-in ${time(checkin.dueAt)}`
              : 'Quick check-in'}
          </span>
          <Button size="icon-xs" variant="ghost" aria-label="Close" onClick={close}>
            <X />
          </Button>
        </div>
        {checkin ? (
          <CheckinForm checkin={checkin} />
        ) : (
          <p className="text-sm text-muted-foreground">No check-in is waiting.</p>
        )}
      </div>
    </div>
  );
}
