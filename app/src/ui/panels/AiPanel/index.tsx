import { X } from 'lucide-react';
import { Sparkles } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Kbd } from '../../components/ui/kbd';
import { useUi } from '../../app/store';
import { ChatView } from '../../chat/ChatView';
import { ChatHistory } from '../../chat/History';
import { useAiUsage } from '../../hooks/ai';

/**
 * AI side panel (⌘J) on every page but Home. It shows the same conversation as Home (DECISIONS §24): same
 * thread, same cards, same local-first routing.
 */
export function AiPanel() {
  const close = useUi((s) => s.setAiPanelOpen);
  const usage = useAiUsage();
  const u = usage.data;
  return (
    <div className="flex h-full flex-col" aria-label="AI assistant">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border pr-2 pl-3">
        <Sparkles className="size-4 text-ai" aria-hidden />
        <h2 className="text-sm font-semibold">Assistant</h2>
        <Kbd keys={['⌘', 'J']} className="max-sm:hidden" />
        <div className="ml-auto flex items-center">
          <ChatHistory />
          <Button size="icon-sm" variant="ghost" aria-label="Close assistant" onClick={() => close(false)}>
            <X />
          </Button>
        </div>
      </header>
      <div className="min-h-0 flex-1">
        <ChatView variant="panel" />
      </div>
      {u ? (
        <p className="shrink-0 px-3 pb-2 text-[11px] text-faint-foreground" data-testid="ai-usage">
          {u.today.autoRequests} of {u.cap} auto requests today · ${u.month.costUsd.toFixed(2)} this month
        </p>
      ) : null}
    </div>
  );
}
