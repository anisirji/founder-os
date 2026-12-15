import { useState } from 'react';
import type { SectionMeta } from '../../../lib/collect';
import { Button } from '../../../components/ui/button';
import { toast } from '../../../components/toast';
import { useCommandMutation, useCommandQuery } from '../../../lib/query';
import { TAP } from '../mcp/tap';

export const section: SectionMeta = {
  id: 'mcp-setup',
  title: 'Connect Codex, ChatGPT and Claude',
  order: 620,
  group: 'remote',
};

const CATEGORIES = [
  { id: 'general', label: 'General' },
  { id: 'codex', label: 'Codex' },
  { id: 'chatgpt', label: 'ChatGPT' },
  { id: 'claude', label: 'Claude' },
] as const;

/** DECISIONS §32 setup steps (also readable over MCP with get_setup_guide). Snippets have a Copy button. */
export default function McpSetupSection() {
  const guide = useCommandQuery(
    'get_setup_guide',
    {},
    { entities: ['preferences'], refetchInterval: 10_000 },
  );
  const copy = useCommandMutation('copy_setup_guide_item');
  const [tab, setTab] = useState<(typeof CATEGORIES)[number]['id']>('codex');
  const [open, setOpen] = useState<string | null>(null);
  const steps = (guide.data?.steps ?? []).filter((s) => s.category === tab);
  return (
    <div className="flex flex-col gap-2" data-testid="settings-section-mcp-setup">
      <div className="flex flex-wrap gap-1" role="tablist">
        {CATEGORIES.map((c) => (
          <Button
            key={c.id}
            size="sm"
            role="tab"
            aria-selected={tab === c.id}
            variant={tab === c.id ? 'secondary' : 'ghost'}
            className={TAP.sm}
            data-testid={`mcp-setup-tab-${c.id}`}
            onClick={() => setTab(c.id)}
          >
            {c.label}
          </Button>
        ))}
      </div>
      {steps.map((s) => (
        <div
          key={s.key}
          className="flex flex-col gap-2 rounded-lg border bg-card px-4 py-3"
          data-testid="mcp-setup-step"
          data-key={s.key}
        >
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              className="min-h-10 min-w-0 flex-1 text-left text-sm break-words sm:min-h-0"
              onClick={() => setOpen(open === s.key ? null : s.key)}
              aria-expanded={open === s.key || !s.copy}
            >
              {s.title}
            </button>
            {s.copy ? (
              <Button
                size="sm"
                variant="secondary"
                className={TAP.sm}
                data-testid={`mcp-setup-copy-${s.key}`}
                onClick={() =>
                  copy.mutate(
                    { key: s.key },
                    {
                      onSuccess: () => toast('Copied', 'success'),
                      onError: (e) => toast(e.message, 'error'),
                    },
                  )
                }
              >
                Copy
              </Button>
            ) : null}
          </div>
          {!s.copy || open === s.key ? (
            <pre className="max-h-80 overflow-auto rounded bg-surface-2 px-3 py-2 text-xs whitespace-pre-wrap break-words">
              {s.body}
            </pre>
          ) : null}
        </div>
      ))}
    </div>
  );
}
