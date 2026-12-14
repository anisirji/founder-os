import { useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy } from 'lucide-react';
import { Button } from '../../../components/ui/button';
import { toast } from '../../../components/toast';
import { cn } from '../../../lib/utils';
import { useCommandMutation } from '../../../lib/query';
import { Markdown } from '../../../chat/Markdown';
import { useJobSetupSteps, useSetupGuide } from '../../../hooks/jobs';
import { Empty, errorMessage, Section } from '../ui';

const CATEGORY: Record<string, string> = {
  general: 'Founder OS',
  codex: 'Codex',
  chatgpt: 'ChatGPT',
  claude: 'Claude',
};

/**
 * Saved setup steps (owner addition to the brief; DECISIONS §32): the checklist rows (done ticks, owner edits) with
 * the live setup guide text (URLs and paths filled in, never secrets) and Copy buttons. Also readable over MCP.
 */
export function SetupSteps() {
  const steps = useJobSetupSteps();
  const guide = useSetupGuide();
  const tick = useCommandMutation('set_job_setup_step');
  const copy = useCommandMutation('copy_setup_guide_item');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const rows = steps.data?.steps ?? [];
  const live = new Map((guide.data?.steps ?? []).map((s) => [s.key, s.body]));
  const groups = [...new Set(rows.map((r) => r.category ?? 'other'))];
  return (
    <div className="flex flex-col gap-4" data-testid="setup-steps">
      <p className="text-[13px] text-muted-foreground">
        {steps.data ? `${steps.data.done} of ${steps.data.total} done.` : ''} Connect Codex (local), ChatGPT
        (remote access) and Claude to the same job-search records. Agents can read these steps with{' '}
        <code className="rounded bg-surface-3 px-1 text-[12px]">list_job_setup_steps</code>.
      </p>
      {!rows.length ? <Empty>The setup guide is loading…</Empty> : null}
      {groups.map((g) => (
        <Section
          key={g}
          title={CATEGORY[g] ?? g}
          count={rows.filter((r) => (r.category ?? 'other') === g).length}
        >
          {rows
            .filter((r) => (r.category ?? 'other') === g)
            .map((s) => {
              const body = s.source === 'seed' ? (live.get(s.key) ?? s.body) : s.body;
              const expanded = open[s.key] ?? !s.copy;
              return (
                <div
                  key={s.key}
                  className="flex flex-col gap-2 border-b border-border/50 px-4 py-3 last:border-b-0"
                  data-testid="setup-step"
                  data-key={s.key}
                  data-done={!!s.doneAt}
                >
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={!!s.doneAt}
                      aria-label={`Done: ${s.title}`}
                      data-testid="setup-step-done"
                      onClick={() =>
                        tick.mutate(
                          { key: s.key, done: !s.doneAt },
                          { onError: (e) => toast(errorMessage(e), 'error') },
                        )
                      }
                      className={cn(
                        'flex size-4.5 shrink-0 items-center justify-center rounded border border-border-strong',
                        s.doneAt && 'border-success bg-success text-background',
                      )}
                    >
                      {s.doneAt ? <Check className="size-3" /> : null}
                    </button>
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[13.5px] font-medium"
                      onClick={() => setOpen({ ...open, [s.key]: !expanded })}
                      aria-expanded={expanded}
                    >
                      {expanded ? (
                        <ChevronDown className="size-3.5 text-faint-foreground" />
                      ) : (
                        <ChevronRight className="size-3.5 text-faint-foreground" />
                      )}
                      <span className={cn('truncate', s.doneAt && 'text-muted-foreground line-through')}>
                        {s.title}
                      </span>
                      {s.source === 'user' ? (
                        <span className="text-[11px] font-normal text-faint-foreground">edited</span>
                      ) : null}
                    </button>
                    {s.copy ? (
                      <Button
                        size="xs"
                        variant="secondary"
                        data-testid={`setup-copy-${s.key}`}
                        onClick={() =>
                          copy.mutate(
                            { key: s.key },
                            {
                              onSuccess: () => toast(`Copied “${s.title}”`, 'success'),
                              onError: (e) => toast(e.message, 'error'),
                            },
                          )
                        }
                      >
                        <Copy /> Copy
                      </Button>
                    ) : null}
                  </div>
                  {expanded && !s.copy ? (
                    <div
                      className="ml-7.5 text-[13px] leading-relaxed text-foreground/90 select-text"
                      data-testid="setup-step-body"
                    >
                      <Markdown text={body} />
                    </div>
                  ) : expanded ? (
                    <pre
                      className="ml-7.5 max-h-96 overflow-auto rounded-lg border bg-surface-2/60 px-3 py-2 text-[12px] leading-relaxed whitespace-pre-wrap select-text"
                      data-testid="setup-step-body"
                    >
                      {body}
                    </pre>
                  ) : null}
                </div>
              );
            })}
        </Section>
      ))}
    </div>
  );
}
