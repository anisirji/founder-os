import { useEffect, useRef } from 'react';
import { CircleAlert, Loader2, RefreshCw, Wifi, WifiOff, X } from 'lucide-react';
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
 * - one calm connection pill: "Connecting to your Mac…", "Mac is offline or asleep" (retrying, with Retry), "Back
 *   online"; it also says when a change could not be saved because the Mac was unreachable.
 */
export function WebOverlays() {
  if (!isWeb()) return null;
  return (
    <>
      <ConnectionPill />
      <CheckinSheet />
    </>
  );
}

const NOTICE_FOR_MS = 6000;

function ConnectionPill() {
  const pill = useWebUi((s) => s.pill);
  const retry = useWebUi((s) => s.retry);
  const notice = useWebUi((s) => s.notice);
  const clearNotice = useWebUi((s) => s.clearNotice);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(clearNotice, NOTICE_FOR_MS);
    return () => clearTimeout(t);
  }, [notice, clearNotice]);
  if (pill === 'hidden' && !notice) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+0.5rem)] z-50 flex flex-col items-center gap-2 px-3">
      {pill !== 'hidden' ? (
        <div
          className="pointer-events-auto flex max-w-full items-center gap-2 rounded-full border bg-surface/95 py-1.5 pl-3 pr-1.5 text-xs font-medium shadow-lg backdrop-blur animate-in fade-in slide-in-from-top-2"
          role="status"
          aria-live="polite"
          data-state={pill}
          data-testid={pill === 'back' ? 'web-back-online' : 'web-reconnecting'}
        >
          {pill === 'connecting' ? (
            <>
              <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
              <span className="pr-1.5">Connecting to your Mac…</span>
            </>
          ) : pill === 'offline' ? (
            <>
              <WifiOff className="size-3.5 text-warning" />
              <span className="truncate">Mac is offline or asleep. Retrying…</span>
              <button
                type="button"
                className="flex items-center gap-1 rounded-full bg-surface-2 px-2 py-1 text-foreground hover:bg-surface-3"
                onClick={retry}
                data-testid="web-retry"
              >
                <RefreshCw className="size-3" /> Retry
              </button>
            </>
          ) : (
            <>
              <Wifi className="size-3.5 text-success" />
              <span className="pr-1.5">Back online</span>
            </>
          )}
        </div>
      ) : null}
      {notice ? (
        <div
          key={notice.id}
          className="pointer-events-auto flex max-w-[440px] items-start gap-2 rounded-xl border border-danger/30 bg-surface/95 px-3 py-2 text-xs shadow-lg backdrop-blur animate-in fade-in slide-in-from-top-2"
          role="alert"
          data-testid="web-offline-notice"
        >
          <CircleAlert className="mt-px size-3.5 shrink-0 text-danger" />
          <span>{notice.text}</span>
          <button type="button" aria-label="Dismiss" className="text-muted-foreground" onClick={clearNotice}>
            <X className="size-3.5" />
          </button>
        </div>
      ) : null}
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
