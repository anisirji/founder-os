import { useState } from 'react';
import { KeyRound, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../components/ui/dialog';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { toast } from '../../../components/toast';
import { useCommandMutation } from '../../../lib/query';
import { useJobConnections } from '../../../hooks/jobs';
import { dateTimeLabel, Empty, errorMessage, Field, Section, useTimezone } from '../ui';

type Conn = NonNullable<ReturnType<typeof useJobConnections>['data']>[number];
const TONE = {
  ok: 'success',
  needs_refresh: 'warning',
  needs_verification: 'warning',
  failed: 'danger',
  unknown: 'neutral',
} as const;
const onErr = (e: unknown) => toast(errorMessage(e), 'error');

function ConnForm({ c, onClose }: { c: Conn | null; onClose: () => void }) {
  const save = useCommandMutation('upsert_job_connection');
  const [platform, setPlatform] = useState(c?.platform ?? '');
  const [account, setAccount] = useState(c?.account ?? '');
  const [env, setEnv] = useState(c?.executionEnv ?? '');
  const [step, setStep] = useState(c?.nextLoginStep ?? '');
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(
          {
            ...(c ? { id: c.id } : {}),
            platform,
            account,
            executionEnv: env,
            nextLoginStep: step || null,
          },
          { onSuccess: () => onClose(), onError: onErr },
        );
      }}
    >
      <DialogHeader>
        <DialogTitle>{c ? 'Edit account' : 'New account connection'}</DialogTitle>
        <DialogDescription>
          Only the reference and status are saved here. Passwords, tokens and one-time codes never are.
        </DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Platform">
          <Input
            value={platform}
            onChange={(e) => setPlatform(e.target.value)}
            placeholder="linkedin"
            autoFocus
          />
        </Field>
        <Field label="Account">
          <Input value={account} onChange={(e) => setAccount(e.target.value)} placeholder="you@example.com" />
        </Field>
      </div>
      <Field label="Where the session lives" hint="e.g. Codex browser on this Mac">
        <Input value={env} onChange={(e) => setEnv(e.target.value)} />
      </Field>
      <Field label="Next login step">
        <Input value={step} onChange={(e) => setStep(e.target.value)} />
      </Field>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!platform.trim() || !account.trim() || !env.trim()}>
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Account connections (brief §5): status and the next login step only — never secret values. */
export function Accounts() {
  const tz = useTimezone();
  const q = useJobConnections();
  const remove = useCommandMutation('delete_job_connection');
  const check = useCommandMutation('record_job_connection_check');
  const [editing, setEditing] = useState<Conn | 'new' | null>(null);
  return (
    <Section
      title="Account connections"
      count={q.data?.length ?? 0}
      testId="job-connections"
      action={
        <Button size="xs" variant="secondary" onClick={() => setEditing('new')}>
          <Plus /> Account
        </Button>
      }
    >
      {q.data?.length ? (
        q.data.map((c) => (
          <div
            key={c.id}
            className="flex items-start gap-3 border-b border-border/50 px-4 py-3 last:border-b-0"
            data-testid="job-connection"
            data-status={c.status}
          >
            <KeyRound className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 text-[13.5px] font-medium">
                {c.platform} <span className="font-normal text-muted-foreground">{c.account}</span>
                <Badge tone={TONE[c.status]}>{c.status.replace(/_/g, ' ')}</Badge>
              </p>
              <p className="text-xs text-muted-foreground">
                {[
                  c.executionEnv,
                  c.lastCheckAt ? `checked ${dateTimeLabel(c.lastCheckAt, tz)}` : 'never checked',
                  c.secretRef ? 'credential in Keychain' : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              {c.nextLoginStep ? (
                <p className="mt-0.5 text-xs text-warning">Next login step: {c.nextLoginStep}</p>
              ) : null}
            </div>
            {c.status !== 'ok' ? (
              <Button
                size="xs"
                variant="ghost"
                onClick={() =>
                  check.mutate({ id: c.id, status: 'ok', note: 'Checked by owner' }, { onError: onErr })
                }
              >
                Mark working
              </Button>
            ) : null}
            <Button size="icon-xs" variant="ghost" aria-label="Edit account" onClick={() => setEditing(c)}>
              <Pencil />
            </Button>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label="Delete account"
              onClick={() => remove.mutate({ id: c.id }, { onError: onErr })}
            >
              <Trash2 />
            </Button>
          </div>
        ))
      ) : (
        <Empty>No accounts yet. Agents add the job boards and mail accounts they use.</Empty>
      )}
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="sm:max-w-lg">
          {editing ? (
            <ConnForm c={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
          ) : null}
        </DialogContent>
      </Dialog>
    </Section>
  );
}
