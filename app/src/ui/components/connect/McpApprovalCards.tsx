import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { onEvent } from '../../lib/ani';
import { useCommandMutation, useCommandQuery } from '../../lib/query';
import { Button } from '../ui/button';
import { toast } from '../toast';

/** Pending MCP changes (DECISIONS §23): preview + Approve / Reject. Nothing applies until approved. */
export function McpApprovalCards({ showEmpty = false }: { showEmpty?: boolean }) {
  const qc = useQueryClient();
  const q = useCommandQuery('list_mcp_approvals', { status: 'pending' }, { entities: ['mcp_approvals'] });
  const decide = useCommandMutation('decide_mcp_approval');
  useEffect(
    () =>
      onEvent('mcp:approval', () => void qc.invalidateQueries({ queryKey: ['cmd', 'list_mcp_approvals'] })),
    [qc],
  );
  const rows = q.data ?? [];
  if (!rows.length)
    return showEmpty ? (
      <p className="text-sm text-muted-foreground">No MCP changes are waiting for approval.</p>
    ) : null;
  return (
    <div className="flex flex-col gap-2" data-testid="mcp-approvals">
      {rows.map((a) => (
        <div
          key={a.id}
          data-testid="mcp-approval"
          data-id={a.id}
          data-state={a.status}
          className="flex flex-col gap-2 rounded-xl border border-ai/25 bg-card p-3"
        >
          <div className="flex items-center gap-2 text-sm">
            <ShieldCheck className="size-4 text-ai" />
            <span className="font-medium">MCP wants to: {a.summary}</span>
          </div>
          <pre className="max-h-40 overflow-auto rounded-md bg-surface-2 p-2 text-[11px] leading-4 text-muted-foreground">
            {JSON.stringify(a.input, null, 2)}
          </pre>
          <div className="flex gap-2">
            <Button
              size="sm"
              className="max-sm:h-10 max-sm:flex-1"
              data-testid="mcp-approval-approve"
              disabled={decide.isPending}
              onClick={() =>
                decide.mutate(
                  { id: a.id, decision: 'approve' },
                  {
                    onSuccess: (r) =>
                      toast(
                        r.approval.status === 'approved'
                          ? 'Approved and applied (⌘Z to undo)'
                          : `Failed: ${r.approval.error}`,
                        r.approval.status === 'approved' ? 'success' : 'error',
                      ),
                    onError: (e) => toast(e.message, 'error'),
                  },
                )
              }
            >
              Approve
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="max-sm:h-10 max-sm:flex-1 max-sm:border max-sm:border-border"
              data-testid="mcp-approval-reject"
              disabled={decide.isPending}
              onClick={() =>
                decide.mutate(
                  { id: a.id, decision: 'reject' },
                  { onSuccess: () => toast('Rejected', 'info') },
                )
              }
            >
              Reject
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
