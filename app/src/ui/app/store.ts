import { create } from 'zustand';

/** Shell-level UI state only. Domain state lives in the DB and is read through query hooks. */
interface UiState {
  aiPanelOpen: boolean;
  paletteOpen: boolean;
  toggleAiPanel(): void;
  setAiPanelOpen(open: boolean): void;
  setPaletteOpen(open: boolean): void;
}

export const useUi = create<UiState>((set) => ({
  aiPanelOpen: false,
  paletteOpen: false,
  toggleAiPanel: () => set((s) => ({ aiPanelOpen: !s.aiPanelOpen })),
  setAiPanelOpen: (aiPanelOpen) => set({ aiPanelOpen }),
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
}));
