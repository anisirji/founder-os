import { create } from 'zustand';
import { cn } from '@ui/lib/utils';

export type ToastKind = 'info' | 'success' | 'error';
interface ToastItem {
  id: number;
  message: string;
  kind: ToastKind;
}
interface ToastState {
  items: ToastItem[];
  push(message: string, kind?: ToastKind): void;
  dismiss(id: number): void;
}

let seq = 0;
const useToasts = create<ToastState>((set, get) => ({
  items: [],
  push(message, kind = 'info') {
    const id = ++seq;
    set({ items: [...get().items, { id, message, kind }].slice(-4) });
    setTimeout(() => get().dismiss(id), 3500);
  },
  dismiss: (id) => set({ items: get().items.filter((t) => t.id !== id) }),
}));

/** Show a short message in the bottom-right corner (clear of the Home chat composer). */
export const toast = (message: string, kind?: ToastKind) => useToasts.getState().push(message, kind);

export function Toaster() {
  const items = useToasts((s) => s.items);
  return (
    <div
      className="pointer-events-none fixed right-4 bottom-4 z-50 flex max-w-sm flex-col items-end gap-2 max-sm:bottom-[calc(4.25rem+env(safe-area-inset-bottom))]"
      data-testid="toaster"
    >
      {items.map((t) => (
        <div
          key={t.id}
          role="status"
          className={cn(
            'pointer-events-auto rounded-lg border bg-popover px-4 py-2 text-sm text-popover-foreground shadow-lg animate-in fade-in slide-in-from-bottom-2',
            t.kind === 'error' && 'border-destructive/50 text-destructive',
          )}
        >
          {t.message}
        </div>
      ))}
    </div>
  );
}
