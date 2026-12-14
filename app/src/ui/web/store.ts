import { create } from 'zustand';
import type { ConnectionState } from '../lib/webBridge';

/** Web-only UI state: the in-page Quick Check-in (replaces the desktop mini window) and the live connection. */
interface WebUi {
  checkin: { open: boolean; checkinId: string | null; params: Record<string, string> };
  connection: ConnectionState;
  openCheckin(params?: Record<string, string>): void;
  closeCheckin(): void;
  setConnection(s: ConnectionState): void;
}

export const useWebUi = create<WebUi>((set) => ({
  checkin: { open: false, checkinId: null, params: {} },
  connection: 'connecting',
  openCheckin: (params = {}) => set({ checkin: { open: true, checkinId: params.checkinId ?? null, params } }),
  closeCheckin: () => set((s) => ({ checkin: { ...s.checkin, open: false } })),
  setConnection: (connection) => set({ connection }),
}));
