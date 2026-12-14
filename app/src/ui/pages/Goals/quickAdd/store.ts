import { create } from 'zustand';

/** UI-only state of the ⌘N quick-add dialog. */
interface QuickAddState {
  open: boolean;
  initialText: string;
  show(initialText?: string): void;
  hide(): void;
}

export const useQuickAdd = create<QuickAddState>((set) => ({
  open: false,
  initialText: '',
  show: (initialText = '') => set({ open: true, initialText }),
  hide: () => set({ open: false, initialText: '' }),
}));
