import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Input, Textarea } from '../../../components/ui/input';
import { Switch } from '../../../components/ui/switch';
import { toast } from '../../../components/toast';
import { cn } from '../../../lib/utils';
import { useCommandMutation } from '../../../lib/query';
import { useJobPolicy, useJobPolicyVersions, type JobPolicy } from '../../../hooks/jobs';
import { diffJson } from '../model';
import { dateTimeLabel, Empty, errorMessage, Field, NativeSelect, Section, useTimezone } from '../ui';

type Prefs = JobPolicy['preferences'];
type Perms = JobPolicy['permissions'];
type Category = keyof Perms;

const csv = (xs: string[] | undefined) => (xs ?? []).join(', ');
const list = (s: string) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
const numOrNull = (s: string) => (s.trim() === '' ? null : Number(s));
const onErr = (e: unknown) => toast(errorMessage(e), 'error');

function PreferencesForm({ prefs }: { prefs: Prefs }) {
  const save = useCommandMutation('set_job_search_preferences');
  const [f, setF] = useState(() => ({
    roleFamilies: csv(prefs.roleFamilies),
    seniority: csv(prefs.seniority),
    locations: csv(prefs.locations),
    workModes: prefs.workModes as string[],
    employmentTypes: prefs.employmentTypes as string[],
    excluded: csv(prefs.excludedEmployers),
    compMin: prefs.compensation.minimum?.toString() ?? '',
    compCurrency: prefs.compensation.currency ?? '',
    compPeriod: prefs.compensation.period,
    compBasis: prefs.compensation.basis,
    undisclosed: prefs.compensation.undisclosed,
    unknownLocation: prefs.unknownLocation,
    overlap: prefs.hourOverlap.minHours?.toString() ?? '',
    overlapTz: prefs.hourOverlap.timezone ?? '',
    appsPerDay: prefs.limits.applicationsPerDay?.toString() ?? '',
    followUpsPerDay: prefs.limits.followUpsPerDay?.toString() ?? '',
    outreachPerDay: prefs.limits.outreachPerDay?.toString() ?? '',
    firstAfter: String(prefs.followUp.firstAfterDays),
    between: String(prefs.followUp.minDaysBetween),
    maxFollowUps: String(prefs.followUp.maxFollowUps),
    notes: prefs.notes ?? '',
  }));
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const toggle = (key: 'workModes' | 'employmentTypes', v: string) =>
    set({ [key]: f[key].includes(v) ? f[key].filter((x) => x !== v) : [...f[key], v] });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    save.mutate(
      {
        preferences: {
          roleFamilies: list(f.roleFamilies),
          seniority: list(f.seniority),
          locations: list(f.locations),
          workModes: f.workModes as never,
          employmentTypes: f.employmentTypes as never,
          excludedEmployers: list(f.excluded),
          compensation: {
            minimum: numOrNull(f.compMin),
            currency: f.compCurrency.trim() || null,
            period: f.compPeriod,
            basis: f.compBasis,
            undisclosed: f.undisclosed,
          },
          unknownLocation: f.unknownLocation,
          hourOverlap: { minHours: numOrNull(f.overlap), timezone: f.overlapTz.trim() || null },
          limits: {
            applicationsPerDay: numOrNull(f.appsPerDay),
            followUpsPerDay: numOrNull(f.followUpsPerDay),
            outreachPerDay: numOrNull(f.outreachPerDay),
          },
          followUp: {
            firstAfterDays: Number(f.firstAfter) || 0,
            minDaysBetween: Number(f.between) || 0,
            maxFollowUps: Number(f.maxFollowUps) || 0,
          },
          notes: f.notes.trim() || null,
        },
      },
      {
        onSuccess: (r) =>
          toast(
            r.status === 'unchanged' ? 'Nothing changed' : `Saved as policy version ${r.version}`,
            'success',
          ),
        onError: onErr,
      },
    );
  };
  const chip = (key: 'workModes' | 'employmentTypes', v: string) => (
    <button
      key={v}
      type="button"
      onClick={() => toggle(key, v)}
      aria-pressed={f[key].includes(v)}
      className={cn(
        'rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground',
        f[key].includes(v) && 'border-ring/60 bg-secondary text-foreground',
      )}
    >
      {v.replace(/_/g, ' ')}
    </button>
  );
  return (
    <form onSubmit={submit} className="flex flex-col gap-4 px-4 py-4" data-testid="prefs-form">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Role families" hint="Comma separated; empty = any">
          <Input
            value={f.roleFamilies}
            onChange={(e) => set({ roleFamilies: e.target.value })}
            data-testid="prefs-roles"
          />
        </Field>
        <Field label="Seniority">
          <Input value={f.seniority} onChange={(e) => set({ seniority: e.target.value })} />
        </Field>
        <Field label="Locations I can work from / in">
          <Input
            value={f.locations}
            onChange={(e) => set({ locations: e.target.value })}
            data-testid="prefs-locations"
          />
        </Field>
        <Field label="Excluded employers">
          <Input value={f.excluded} onChange={(e) => set({ excluded: e.target.value })} />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">Work modes (none = any)</span>
          <div className="flex gap-1.5">
            {['remote', 'hybrid', 'onsite'].map((v) => chip('workModes', v))}
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">Employment types (none = any)</span>
          <div className="flex flex-wrap gap-1.5">
            {['full_time', 'part_time', 'contract', 'internship', 'freelance'].map((v) =>
              chip('employmentTypes', v),
            )}
          </div>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Field label="Minimum pay">
          <Input type="number" value={f.compMin} onChange={(e) => set({ compMin: e.target.value })} />
        </Field>
        <Field label="Currency">
          <Input
            value={f.compCurrency}
            maxLength={3}
            onChange={(e) => set({ compCurrency: e.target.value.toUpperCase() })}
          />
        </Field>
        <Field label="Per">
          <NativeSelect
            className="h-9"
            value={f.compPeriod}
            onChange={(e) => set({ compPeriod: e.target.value as never })}
          >
            <option value="year">year</option>
            <option value="month">month</option>
            <option value="hour">hour</option>
          </NativeSelect>
        </Field>
        <Field label="Means">
          <NativeSelect
            className="h-9"
            value={f.compBasis}
            onChange={(e) => set({ compBasis: e.target.value as never })}
          >
            <option value="fixed">fixed salary</option>
            <option value="total">total comp</option>
          </NativeSelect>
        </Field>
        <Field label="Pay undisclosed">
          <NativeSelect
            className="h-9"
            value={f.undisclosed}
            onChange={(e) => set({ undisclosed: e.target.value as never })}
          >
            <option value="needs_you">ask me</option>
            <option value="skip">skip the job</option>
            <option value="allow">allow</option>
          </NativeSelect>
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Field label="Location unclear">
          <NativeSelect
            className="h-9"
            value={f.unknownLocation}
            onChange={(e) => set({ unknownLocation: e.target.value as never })}
          >
            <option value="needs_you">ask me</option>
            <option value="skip">skip the job</option>
            <option value="allow">allow</option>
          </NativeSelect>
        </Field>
        <Field label="Hour overlap (min h)">
          <Input type="number" value={f.overlap} onChange={(e) => set({ overlap: e.target.value })} />
        </Field>
        <Field label="Applications / day">
          <Input type="number" value={f.appsPerDay} onChange={(e) => set({ appsPerDay: e.target.value })} />
        </Field>
        <Field label="Follow-ups / day">
          <Input
            type="number"
            value={f.followUpsPerDay}
            onChange={(e) => set({ followUpsPerDay: e.target.value })}
          />
        </Field>
        <Field label="Outreach / day">
          <Input
            type="number"
            value={f.outreachPerDay}
            onChange={(e) => set({ outreachPerDay: e.target.value })}
          />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Field label="First follow-up after (days)">
          <Input type="number" value={f.firstAfter} onChange={(e) => set({ firstAfter: e.target.value })} />
        </Field>
        <Field label="Days between follow-ups">
          <Input type="number" value={f.between} onChange={(e) => set({ between: e.target.value })} />
        </Field>
        <Field label="Max follow-ups">
          <Input
            type="number"
            value={f.maxFollowUps}
            onChange={(e) => set({ maxFollowUps: e.target.value })}
          />
        </Field>
      </div>
      <Field label="Notes">
        <Textarea rows={2} value={f.notes} onChange={(e) => set({ notes: e.target.value })} />
      </Field>
      <div className="flex items-center justify-between">
        <span className="text-xs text-faint-foreground">
          Your edits apply at once. When an AI asks to widen these, you approve it under Jobs → Needs you.
        </span>
        <Button type="submit" disabled={save.isPending} data-testid="prefs-save">
          Save preferences
        </Button>
      </div>
    </form>
  );
}

const CATEGORY_LABEL: Record<Category, { title: string; hint: string }> = {
  search_save: { title: 'Search and save jobs', hint: 'Discover and organise opportunities.' },
  tailor_draft: { title: 'Tailor résumés and draft answers', hint: 'Prepare materials from verified facts.' },
  submit: { title: 'Submit applications', hint: 'Which roles and conditions it may submit under.' },
  reply: { title: 'Reply to recruiters', hint: 'Replies in existing conversations.' },
  follow_up: { title: 'Send follow-ups', hint: 'Timing, maximum number, stop conditions.' },
  outreach: { title: 'Send new outreach', hint: 'Contacting people who have not contacted you.' },
};
const CONDITIONS: { key: string; label: string; for?: Category[] }[] = [
  { key: 'requireLocationEligible', label: 'Location eligibility confirmed' },
  { key: 'requireRemoteExplicit', label: 'Posting explicitly remote' },
  { key: 'requireCompensationMet', label: 'Compensation meets my minimum' },
  { key: 'requireVerifiedFacts', label: 'Verified facts only' },
  { key: 'commitmentsNeedOwner', label: 'Commitments need me', for: ['reply', 'follow_up', 'outreach'] },
  { key: 'stopOnReply', label: 'Stop after a reply', for: ['follow_up'] },
];

function PermissionCard({ category, perm }: { category: Category; perm: Perms[Category] }) {
  const save = useCommandMutation('set_job_action_permission');
  const [limit, setLimit] = useState(perm.dailyLimit?.toString() ?? '');
  const [roles, setRoles] = useState(csv(perm.conditions.roleFamilies));
  const [kinds, setKinds] = useState(csv(perm.conditions.allowedReplyKinds));
  const apply = (permission: Record<string, unknown>) =>
    save.mutate(
      { category, permission },
      {
        onSuccess: (r) =>
          r.status !== 'unchanged' && toast(`Saved as policy version ${r.version}`, 'success'),
        onError: onErr,
      },
    );
  const label = CATEGORY_LABEL[category];
  const conds = perm.conditions as unknown as Record<string, boolean>;
  return (
    <div
      className="flex flex-col gap-3 border-b border-border/50 px-4 py-3 last:border-b-0"
      data-testid="permission"
      data-category={category}
      data-enabled={perm.enabled}
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-medium">{label.title}</p>
          <p className="text-xs text-muted-foreground">{label.hint}</p>
        </div>
        <Switch
          checked={perm.enabled}
          aria-label={label.title}
          data-testid={`permission-toggle-${category}`}
          onCheckedChange={(enabled) => apply({ enabled })}
        />
      </div>
      {perm.enabled ? (
        <div className="flex flex-col gap-3 pl-0.5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[8rem_1fr_1fr]">
            <Field label="Daily limit">
              <Input
                type="number"
                value={limit}
                placeholder="none"
                onChange={(e) => setLimit(e.target.value)}
                onBlur={() =>
                  limit !== (perm.dailyLimit?.toString() ?? '') && apply({ dailyLimit: numOrNull(limit) })
                }
                className="h-8"
              />
            </Field>
            <Field label="Only these role families">
              <Input
                value={roles}
                placeholder="any allowed by preferences"
                onChange={(e) => setRoles(e.target.value)}
                onBlur={() =>
                  roles !== csv(perm.conditions.roleFamilies) &&
                  apply({ conditions: { roleFamilies: list(roles) } })
                }
                className="h-8"
              />
            </Field>
            {category === 'reply' ? (
              <Field label="Reply kinds">
                <Input
                  value={kinds}
                  placeholder="e.g. scheduling, documents"
                  onChange={(e) => setKinds(e.target.value)}
                  onBlur={() =>
                    kinds !== csv(perm.conditions.allowedReplyKinds) &&
                    apply({ conditions: { allowedReplyKinds: list(kinds) } })
                  }
                  className="h-8"
                />
              </Field>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {CONDITIONS.filter((c) => !c.for || c.for.includes(category)).map((c) => (
              <label key={c.key} className="flex items-center gap-2 text-xs text-muted-foreground">
                <Switch
                  checked={!!conds[c.key]}
                  onCheckedChange={(v) => apply({ conditions: { [c.key]: v } })}
                  className="scale-90"
                />
                {c.label}
              </label>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function PolicyHistory({ current }: { current: number }) {
  const tz = useTimezone();
  const versions = useJobPolicyVersions();
  const [open, setOpen] = useState<number | null>(null);
  const a = useJobPolicy(open ?? 0);
  const b = useJobPolicy(current);
  const lines =
    open !== null && a.data && b.data
      ? diffJson(
          { preferences: a.data.preferences, permissions: a.data.permissions },
          { preferences: b.data.preferences, permissions: b.data.permissions },
        )
      : [];
  return (
    <Section title="Policy version history" count={versions.data?.length ?? 0} testId="policy-history">
      {versions.data?.length ? (
        versions.data.map((v) => (
          <div
            key={v.version}
            className="flex flex-col border-b border-border/50 last:border-b-0"
            data-testid="policy-version"
          >
            <button
              type="button"
              onClick={() => setOpen(open === v.version ? null : v.version)}
              className="flex items-center gap-3 px-4 py-2 text-left hover:bg-surface-2/60"
            >
              <Badge tone={v.version === current ? 'ai' : 'neutral'}>v{v.version}</Badge>
              <span className="min-w-0 flex-1 truncate text-[13px]">{v.changeSummary}</span>
              {v.approvalId ? (
                <span className="flex items-center gap-1 text-[11px] text-ai">
                  <ShieldCheck className="size-3" /> approved
                </span>
              ) : null}
              <span className="text-[11px] text-faint-foreground">
                {v.actor} · {dateTimeLabel(v.createdAt, tz)}
              </span>
            </button>
            {open === v.version && v.version !== current ? (
              <ul className="mx-4 mb-2 flex flex-col gap-0.5 rounded-lg border bg-surface-2/40 px-3 py-2 font-mono text-[11.5px]">
                <li className="text-muted-foreground">
                  v{v.version} → current v{current}
                </li>
                {lines.map((l, i) => (
                  <li key={i}>
                    <span className="text-warning">{l.path}</span>
                    <span className="text-muted-foreground">
                      : {l.before ?? '—'} → {l.after ?? '—'}
                    </span>
                  </li>
                ))}
                {!lines.length ? <li className="text-faint-foreground">Same as current.</li> : null}
              </ul>
            ) : null}
          </div>
        ))
      ) : (
        <Empty>Version 0: defaults (only searching and tailoring are on).</Empty>
      )}
    </Section>
  );
}

/** Search preferences + action permissions (brief §4) + their history. Owner edits apply directly. */
export function Rules({ show }: { show: 'preferences' | 'permissions' }) {
  const q = useJobPolicy();
  if (!q.data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const p = q.data;
  if (show === 'preferences')
    return (
      <Section
        title="Search preferences"
        testId="job-preferences"
        action={<Badge tone="ai">policy v{p.version}</Badge>}
      >
        <PreferencesForm key={p.version} prefs={p.preferences} />
      </Section>
    );
  return (
    <div className="flex flex-col gap-4">
      <Section
        title="Action permissions"
        testId="job-permissions"
        action={<Badge tone="ai">policy v{p.version}</Badge>}
      >
        {(Object.keys(CATEGORY_LABEL) as Category[]).map((c) => (
          <PermissionCard key={`${c}-${p.version}`} category={c} perm={p.permissions[c]} />
        ))}
      </Section>
      <PolicyHistory current={p.version} />
    </div>
  );
}
