import { useMemo, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { Button } from '../../../components/ui/button';
import { Card } from '../../../components/ui/card';
import { Input } from '../../../components/ui/input';
import { toast } from '../../../components/toast';
import { useDeleteLead, useLeads, useUpdateLead } from '../../../hooks/goals';
import { cn } from '../../../lib/utils';
import { stageLabel } from '../format';
import { LEAD_STATUSES, LeadFormDialog, type LeadRow } from '../dialogs/LeadFormDialog';
import { errorMessage, localDateInput, todayLocal, useTimezone } from '../format';
import { NativeSelect, Segmented } from '../ui';

/** Lead tracker (DECISIONS §20). Enrolled logs +1 enrolment; follow-ups become tasks. */
export function LeadTracker({
  formOpen,
  setFormOpen,
}: {
  formOpen: boolean;
  setFormOpen: (o: boolean) => void;
}) {
  const tz = useTimezone();
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<LeadRow | null>(null);
  const { data: all } = useLeads({ status: 'all' });
  const update = useUpdateLead();
  const remove = useDeleteLead();
  const today = todayLocal(tz);
  const onErr = (e: unknown) => toast(errorMessage(e), 'error');

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of all ?? []) c[r.status] = (c[r.status] ?? 0) + 1;
    return c;
  }, [all]);
  const rows = (all ?? []).filter(
    (r) =>
      (filter === 'all' || (r.status !== 'enrolled' && r.status !== 'lost')) &&
      (!search.trim() ||
        `${r.name} ${r.contact ?? ''} ${r.need ?? ''}`.toLowerCase().includes(search.trim().toLowerCase())),
  );

  const patch = (row: LeadRow, p: Omit<Parameters<typeof update.mutate>[0], 'id'>) =>
    update.mutate(
      { id: row.id, ...p },
      {
        onSuccess: (r) => {
          if (r.progressLogged) toast(`Enrolment logged for ${r.name}`, 'success');
        },
        onError: onErr,
      },
    );

  return (
    <div className="flex flex-col gap-4" data-testid="lead-tracker">
      <div className="flex flex-wrap items-center gap-2" aria-label="Leads by status">
        {LEAD_STATUSES.map((s) => (
          <span
            key={s}
            data-testid={`lead-count-${s}`}
            data-value={counts[s] ?? 0}
            className="rounded-full border bg-surface px-2.5 py-0.5 text-xs text-muted-foreground"
          >
            {stageLabel(s)} <span className="tabular font-medium text-foreground">{counts[s] ?? 0}</span>
          </span>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3 max-sm:flex-nowrap max-sm:gap-2">
        <Segmented
          label="Which leads"
          value={filter}
          onChange={setFilter}
          testId="lead-filter"
          options={[
            { value: 'open', label: 'Open' },
            { value: 'all', label: 'All' },
          ]}
        />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, contact or need"
          className="h-8 max-w-60 max-sm:h-9 max-sm:max-w-none max-sm:flex-1"
        />
      </div>
      {rows.length === 0 ? (
        <p className="rounded-xl border border-dashed px-6 py-10 text-center text-sm text-muted-foreground">
          {all && all.length ? 'No leads match.' : 'Track colleges, schools and professionals here.'}
        </p>
      ) : (
        <Card className="overflow-x-auto p-0">
          {/* Below sm each lead is a small card: name · actions, need, then status and follow-up side by side. */}
          <table className="w-full text-left text-[13px] max-sm:block">
            <thead className="border-b text-xs text-muted-foreground max-sm:hidden">
              <tr>
                <th className="px-3 py-2 font-medium">Lead</th>
                <th className="px-3 py-2 font-medium">Need</th>
                <th className="px-3 py-2 font-medium">Workshop</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Follow up</th>
                <th className="w-20 px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border max-sm:block">
              {rows.map((r) => {
                const follow = localDateInput(r.followUpAt, tz);
                const due = follow && follow <= today && r.status !== 'enrolled' && r.status !== 'lost';
                return (
                  <tr
                    key={r.id}
                    data-testid="lead-row"
                    data-id={r.id}
                    data-state={r.status}
                    className="max-sm:grid max-sm:grid-cols-2 max-sm:gap-x-2 max-sm:gap-y-2 max-sm:px-4 max-sm:py-3"
                  >
                    <td className="px-3 py-2 max-sm:block max-sm:p-0">
                      <div className="font-medium">{r.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {stageLabel(r.kind)}
                        {r.contact ? ` · ${r.contact}` : ''}
                      </div>
                    </td>
                    <td
                      className={cn(
                        'max-w-56 truncate px-3 py-2 text-xs text-muted-foreground',
                        'max-sm:col-span-2 max-sm:row-start-2 max-sm:block max-sm:max-w-none max-sm:p-0',
                        !r.need && 'max-sm:hidden',
                      )}
                      title={r.need ?? ''}
                    >
                      {r.need}
                    </td>
                    <td
                      className={cn(
                        'px-3 py-2 text-xs max-sm:col-span-2 max-sm:block max-sm:p-0',
                        !r.workshopInterest && 'max-sm:hidden',
                      )}
                    >
                      <span className="text-muted-foreground sm:hidden">Workshop interest: </span>
                      {r.workshopInterest ? 'Yes' : '—'}
                    </td>
                    <td className="px-3 py-2 max-sm:block max-sm:p-0">
                      <NativeSelect
                        aria-label={`Status of ${r.name}`}
                        data-testid="lead-status-select"
                        value={r.status}
                        onChange={(e) => patch(r, { status: e.target.value as LeadRow['status'] })}
                        className="w-28 max-sm:h-9 max-sm:w-full"
                      >
                        {LEAD_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {stageLabel(s)}
                          </option>
                        ))}
                      </NativeSelect>
                    </td>
                    <td className="px-3 py-2 max-sm:block max-sm:p-0">
                      <Input
                        type="date"
                        aria-label={`Follow-up date for ${r.name}`}
                        data-testid="lead-follow-up"
                        value={follow}
                        onChange={(e) => patch(r, { followUpAt: e.target.value || null })}
                        className={cn(
                          'h-8 w-36 text-xs max-sm:h-9 max-sm:w-full',
                          due && 'border-warning text-warning',
                        )}
                      />
                    </td>
                    <td className="px-2 py-2 max-sm:col-start-2 max-sm:row-start-1 max-sm:block max-sm:p-0">
                      <div className="flex justify-end gap-1">
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          aria-label={`Edit ${r.name}`}
                          onClick={() => setEditing(r)}
                        >
                          <Pencil />
                        </Button>
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          aria-label={`Delete ${r.name}`}
                          data-testid="lead-delete"
                          onClick={() =>
                            remove.mutate(
                              { id: r.id },
                              { onSuccess: () => toast(`Deleted ${r.name} (⌘Z to undo)`), onError: onErr },
                            )
                          }
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
      <LeadFormDialog
        open={formOpen || !!editing}
        lead={editing}
        onClose={() => {
          setFormOpen(false);
          setEditing(null);
        }}
      />
    </div>
  );
}
