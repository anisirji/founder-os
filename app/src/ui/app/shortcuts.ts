import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useUi } from './store';
import { undoLast } from './undo';

const isEditable = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/**
 * App-wide shortcuts: ⌘K palette · ⌘J AI panel · ⌘Z undo (outside text fields) · ⌘1–5 pages · ⌘, settings.
 * Page-local shortcuts (Space on Today, ⌘N quick add) belong to their page/domain.
 */
export function useGlobalShortcuts() {
  const navigate = useNavigate();
  useEffect(() => {
    const pages = ['/', '/inbox', '/timeline', '/goals', '/jobs'];
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      const ui = useUi.getState();
      if (k === 'k') {
        e.preventDefault();
        ui.setPaletteOpen(!ui.paletteOpen);
      } else if (k === 'j') {
        e.preventDefault();
        // On Home the chat is the page: ⌘J focuses its composer instead of opening the side panel.
        const onHome = /^#\/?(\?|$)/.test(window.location.hash) || window.location.hash === '';
        if (onHome) document.querySelector<HTMLTextAreaElement>('[data-testid="ai-input"]')?.focus();
        else ui.toggleAiPanel();
      } else if (k === 'z' && !e.shiftKey && !isEditable(e.target)) {
        e.preventDefault();
        void undoLast();
      } else if (k === ',') {
        e.preventDefault();
        navigate('/settings');
      } else if (/^[1-5]$/.test(k)) {
        e.preventDefault();
        navigate(pages[Number(k) - 1]!);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate]);
}
