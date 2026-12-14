import { Sparkles } from 'lucide-react';
import { useUi } from '../app/store';
import { useChatUi } from '../chat/store';
import { defineParser } from './define';
// Circular on purpose: the registry collects this file; the bindings are only read inside parse().
import { paletteActions, paletteParsers } from './registry';

/**
 * AI fallback for ⌘K (SPEC §12.1: "parses locally first and falls back to AI"): when no local parser and no
 * static action matches the text, offer "Ask AI: …", which opens the AI panel and sends it there.
 */
export default defineParser({
  id: 'ai.ask',
  parse(text) {
    const t = text.trim();
    if (t.split(/\s+/).length < 2) return [];
    const q = t.toLowerCase();
    if (paletteActions.some((a) => a.title.toLowerCase().includes(q))) return [];
    for (const p of paletteParsers) {
      if (p.id === 'ai.ask') continue;
      try {
        if (p.parse(t).length) return [];
      } catch {
        /* a broken parser must not hide the fallback */
      }
    }
    return [
      {
        id: 'ai.ask',
        title: `Ask AI: ${t.length > 60 ? `${t.slice(0, 59)}…` : t}`,
        section: 'AI',
        icon: Sparkles,
        order: 900,
        run(ctx) {
          // Home sends it in its own chat; elsewhere the ⌘J panel (same conversation) opens and sends it.
          useChatUi.getState().queue(t);
          const onHome = /^#\/?(\?|$)/.test(window.location.hash) || window.location.hash === '';
          if (!onHome) useUi.getState().setAiPanelOpen(true);
          ctx.close();
        },
      },
    ];
  },
});
