import { create } from 'zustand';
import type { ConnectionState } from '../lib/webBridge';

/**
 * Web-only UI state: the in-page Quick Check-in (replaces the desktop mini window), the live connection to the Mac
 * with what its pill shows (and the Retry action, set by install.ts), and a short notice (e.g. a change that could
 * not be saved).
 */

/** The connection pill: short blips stay invisible; recovering from a visible problem says "Back online" briefly. */
export type Pill = 'hidden' | 'connecting' | 'offline' | 'back';
export const SHOW_AFTER_MS = 1500;
export const BACK_FOR_MS = 2000;

interface WebUi {
  checkin: { open: boolean; checkinId: string | null; params: Record<string, string> };
  connection: ConnectionState;
  pill: Pill;
  notice: { id: number; text: string } | null;
  retry: () => void;
  openCheckin(params?: Record<string, string>): void;
  closeCheckin(): void;
  setConnection(s: ConnectionState): void;
  showNotice(text: string): void;
  clearNotice(): void;
  setRetry(fn: () => void): void;
}

export const useWebUi = create<WebUi>((set) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** the pill is showing a problem (so the recovery is worth a word) */
  let shown = false;
  const after = (ms: number, fn: () => void) => {
    clearTimeout(timer);
    timer = setTimeout(fn, ms);
  };
  return {
    checkin: { open: false, checkinId: null, params: {} },
    connection: 'connecting',
    pill: 'hidden',
    notice: null,
    retry: () => {},
    openCheckin: (params = {}) =>
      set({ checkin: { open: true, checkinId: params.checkinId ?? null, params } }),
    closeCheckin: () => set((s) => ({ checkin: { ...s.checkin, open: false } })),
    setConnection: (connection) => {
      clearTimeout(timer);
      if (connection === 'offline') {
        shown = true;
        return set({ connection, pill: 'offline' });
      }
      if (connection === 'online') {
        if (!shown) return set({ connection, pill: 'hidden' });
        shown = false;
        set({ connection, pill: 'back' });
        return after(BACK_FOR_MS, () => set({ pill: 'hidden' }));
      }
      // connecting / reconnecting: only worth a word if it takes a moment
      if (shown) return set({ connection, pill: 'connecting' });
      set({ connection, pill: 'hidden' });
      after(SHOW_AFTER_MS, () => {
        shown = true;
        set({ pill: 'connecting' });
      });
    },
    showNotice: (text) => set((s) => ({ notice: { id: (s.notice?.id ?? 0) + 1, text } })),
    clearNotice: () => set({ notice: null }),
    setRetry: (retry) => set({ retry }),
  };
});
