import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { CommandOutput } from '@shared/commands';
import type { PreferenceMap } from '@shared/preferences';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { toast } from '../../components/toast';
import { usePreference, useSetPreference } from '../../hooks/preferences';
import { useProjects } from '../../hooks/projects';
import { runByName } from '../../hooks/reports';
import { run } from '../../lib/ani';
import { cn } from '../../lib/utils';

const STEPS = ['key', 'hours', 'projects', 'goal', 'notifications'] as const;
type Step = (typeof STEPS)[number];
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
type Hours = PreferenceMap['work.hours'];

function Frame({
  step,
  title,
  hint,
  children,
  footer,
}: {
  step: Step;
  title: string;
  hint: string;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <div className="flex h-full items-center justify-center overflow-y-auto p-8">
      <div
        data-testid="onboarding"
        data-step={step}
        className="flex w-full max-w-xl flex-col gap-5 rounded-2xl border bg-card p-8 shadow-card"
      >
        <div className="flex gap-1.5" aria-hidden>
          {STEPS.map((s) => (
            <span
              key={s}
              className={cn(
                'h-1 flex-1 rounded-full bg-surface-3',
                STEPS.indexOf(s) <= STEPS.indexOf(step) && 'bg-primary',
              )}
            />
          ))}
        </div>
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{hint}</p>
        </div>
        {children}
        <div className="flex justify-end gap-2">{footer}</div>
      </div>
    </div>
  );
}

/** First run in under 2 minutes (SPEC §12.8 as amended by DECISIONS §14, §21, §23). */
export default function Onboarding() {
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>('key');
  const next = () => setStep(STEPS[STEPS.indexOf(step) + 1] ?? 'notifications');
  const setPref = useSetPreference();

  // --- key
  const provider = usePreference('ai.provider') ?? 'anthropic';
  const [keys, setKeys] = useState({ anthropic: '', openai: '' });
  const prefName = usePreference('profile.name');
  const [name, setName] = useState<string | null>(null);
  // --- hours
  const prefHours = usePreference('work.hours');
  const [hours, setHours] = useState<{ days: Record<string, boolean>; start: string; end: string } | null>(
    null,
  );
  const h =
    hours ??
    (prefHours
      ? {
          days: Object.fromEntries(DAYS.map((d) => [d, !!prefHours[d]])),
          start: prefHours.mon?.start ?? '09:00',
          end: prefHours.mon?.end ?? '20:00',
        }
      : null);
  // --- projects / goal
  const projects = useProjects().data ?? [];
  const [seed, setSeed] = useState<CommandOutput<'seed_import'> | null>(null);
  const [seeded, setSeeded] = useState(false);
  const [goal, setGoal] = useState('');
  const [busy, setBusy] = useState(false);

  const fail = (e: unknown) => toast((e as Error).message, 'error');

  async function saveKeys() {
    try {
      const n = (name ?? prefName ?? '').trim();
      if (name !== null && n !== (prefName ?? ''))
        await run('set_preference', { key: 'profile.name', value: n });
      for (const p of ['anthropic', 'openai'] as const)
        if (keys[p].trim()) await run('set_secret', { name: `${p}.api_key`, value: keys[p].trim() });
      next();
    } catch (e) {
      fail(e);
    }
  }

  function saveHours() {
    if (!h) return next();
    const value = Object.fromEntries(
      DAYS.map((d) => [d, h.days[d] ? { start: h.start, end: h.end } : null]),
    ) as Hours;
    setPref.mutate({ key: 'work.hours', value }, { onSuccess: next, onError: fail });
  }

  async function previewSeed() {
    try {
      setSeed(await run('seed_import', {}));
    } catch (e) {
      fail(e);
    }
  }

  async function applySeed() {
    setBusy(true);
    try {
      await run('seed_import', { confirm: true });
      setSeeded(true);
      toast('Your plan is in. ⌘Z undoes it.', 'success');
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function saveGoal() {
    if (goal.trim()) {
      const res = await runByName('create_goal', { title: goal.trim(), kind: 'binary' });
      if (!res.ok) return fail(new Error(res.error.message));
    }
    next();
  }

  function finish() {
    setPref.mutate(
      { key: 'firstrun.completed', value: true },
      { onSuccess: () => navigate('/'), onError: fail },
    );
  }

  if (step === 'key')
    return (
      <Frame
        step="key"
        title="Choose your AI"
        hint="One provider does chat, planning, inbox and reviews. Voice notes always use OpenAI. You can skip this and add keys later in Settings."
        footer={
          <>
            <Button variant="ghost" data-testid="onboarding-skip" onClick={next}>
              Skip
            </Button>
            <Button data-testid="onboarding-next" onClick={() => void saveKeys()}>
              Next
            </Button>
          </>
        }
      >
        <label className="flex flex-col gap-1 text-sm">
          What should Founder OS call you?
          <Input
            data-testid="onboarding-name-input"
            value={name ?? prefName ?? ''}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            placeholder="Your first name (optional)"
          />
        </label>
        <div role="radiogroup" data-testid="onboarding-provider" data-value={provider} className="flex gap-2">
          {(['anthropic', 'openai'] as const).map((p) => (
            <button
              key={p}
              role="radio"
              aria-checked={provider === p}
              onClick={() => setPref.mutate({ key: 'ai.provider', value: p })}
              className={cn(
                'flex-1 rounded-lg border px-3 py-2 text-sm',
                provider === p ? 'border-primary bg-secondary' : 'text-muted-foreground',
              )}
            >
              {p === 'anthropic' ? 'Claude (Anthropic)' : 'OpenAI'}
            </button>
          ))}
        </div>
        <label className="flex flex-col gap-1 text-sm">
          {provider === 'anthropic' ? 'Anthropic API key' : 'OpenAI API key'}
          <Input
            type="password"
            data-testid="onboarding-key-input"
            value={keys[provider]}
            onChange={(e) => setKeys({ ...keys, [provider]: e.target.value })}
            placeholder={provider === 'anthropic' ? 'sk-ant-…' : 'sk-…'}
          />
        </label>
        {provider === 'anthropic' ? (
          <label className="flex flex-col gap-1 text-sm">
            OpenAI key for voice notes (optional)
            <Input
              type="password"
              value={keys.openai}
              onChange={(e) => setKeys({ ...keys, openai: e.target.value })}
              placeholder="sk-…"
            />
          </label>
        ) : null}
        <p className="text-xs text-muted-foreground">
          Keys are stored in the macOS Keychain and never leave this Mac except to call the provider.
        </p>
      </Frame>
    );

  if (step === 'hours')
    return (
      <Frame
        step="hours"
        title="When do you work?"
        hint="Check-ins and planning stay inside these hours. You can set each day separately in Settings."
        footer={
          <Button data-testid="onboarding-next" onClick={saveHours}>
            Next
          </Button>
        }
      >
        {h ? (
          <>
            <div className="flex flex-wrap gap-2">
              {DAYS.map((d) => (
                <label
                  key={d}
                  className="flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-sm capitalize"
                >
                  <input
                    type="checkbox"
                    data-testid={`onboarding-hours-day-${d}`}
                    checked={!!h.days[d]}
                    onChange={(e) => setHours({ ...h, days: { ...h.days, [d]: e.target.checked } })}
                  />
                  {d}
                </label>
              ))}
            </div>
            <div className="flex items-center gap-3 text-sm">
              <Input
                type="time"
                className="w-32"
                data-testid="onboarding-hours-start"
                value={h.start}
                onChange={(e) => setHours({ ...h, start: e.target.value })}
              />
              <span className="text-muted-foreground">to</span>
              <Input
                type="time"
                className="w-32"
                data-testid="onboarding-hours-end"
                value={h.end}
                onChange={(e) => setHours({ ...h, end: e.target.value })}
              />
            </div>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Loading…</p>
        )}
      </Frame>
    );

  if (step === 'projects')
    return (
      <Frame
        step="projects"
        title="Your projects"
        hint="Career counts toward your career share; the rest is business. Colours carry meaning everywhere in Founder OS."
        footer={
          <Button data-testid="onboarding-next" onClick={next}>
            Looks right
          </Button>
        }
      >
        <ul className="flex flex-col gap-2">
          {projects.map((p) => (
            <li
              key={p.id}
              data-testid="onboarding-project-row"
              data-area={p.area}
              className="flex items-center gap-3 rounded-lg border px-3 py-2 text-sm"
            >
              <span className="size-3 rounded-full" style={{ backgroundColor: p.color }} />
              <span className="flex-1">{p.name}</span>
              <span className="text-xs capitalize text-muted-foreground">{p.area}</span>
            </li>
          ))}
        </ul>
      </Frame>
    );

  if (step === 'goal')
    return (
      <Frame
        step="goal"
        title="Start with a plan"
        hint="Import a starting plan (goals, this week's blocks, day templates and a parking lot): your own seed folder if you made one, otherwise an example week you can edit or undo. Or add one goal. Both are optional."
        footer={
          <>
            <Button variant="ghost" data-testid="onboarding-skip" onClick={next}>
              Skip
            </Button>
            <Button data-testid="onboarding-next" onClick={() => void saveGoal()}>
              Next
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-2 rounded-lg border p-3 text-sm" data-testid="onboarding-seed">
          {seeded ? (
            <p data-testid="onboarding-seed-done">Imported. Find it on Home, Timeline and Goals.</p>
          ) : seed ? (
            <>
              <p className="text-xs text-muted-foreground" data-testid="onboarding-seed-source">
                {seed.source === 'owner'
                  ? 'From your seed folder.'
                  : 'Example plan for “Alex” (fictional), moved to this week. ⌘Z removes it.'}
              </p>
              <p className="font-medium" data-testid="onboarding-seed-summary">
                {seed.plan.status === 'already_imported'
                  ? 'Plan already imported.'
                  : seed.plan.preview?.summary}
              </p>
              <ul className="list-disc pl-5 text-xs text-muted-foreground">
                <li>
                  {seed.templates.days} day templates + weekly project map (planned career share{' '}
                  {Math.round(seed.templates.career_share * 100)}%)
                </li>
                <li>{seed.parked.items.length} parked “Not now” items</li>
                <li>
                  Project statuses:{' '}
                  {seed.statuses
                    .filter((s) => s.status !== 'active')
                    .map((s) => `${s.project} ${s.status}`)
                    .join(', ') || 'all active'}
                </li>
              </ul>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  data-testid="onboarding-seed-apply"
                  disabled={busy}
                  onClick={() => void applySeed()}
                >
                  {busy ? 'Importing…' : seed.source === 'owner' ? 'Import my plan' : 'Import the example'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setSeed(null)}>
                  Not now
                </Button>
              </div>
            </>
          ) : (
            <Button
              size="sm"
              variant="secondary"
              className="self-start"
              data-testid="onboarding-seed-preview"
              onClick={() => void previewSeed()}
            >
              Preview the starting plan
            </Button>
          )}
        </div>
        <label className="flex flex-col gap-1 text-sm">
          Or add your first goal
          <Input
            data-testid="onboarding-goal-input"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="e.g. Land a backend role by March"
          />
        </label>
      </Frame>
    );

  return (
    <Frame
      step="notifications"
      title="Allow notifications"
      hint="Founder OS asks what you are doing once an hour during working hours, with a small window you can answer in two seconds."
      footer={
        <Button data-testid="onboarding-done" onClick={finish}>
          Done
        </Button>
      }
    >
      <Button
        variant="secondary"
        className="self-start"
        data-testid="onboarding-allow-notifications"
        onClick={() => void run('send_test_notification', {}).catch(fail)}
      >
        Send a test notification
      </Button>
      <p className="text-xs text-muted-foreground">
        If macOS asks, choose Allow. You can change this in System Settings → Notifications.
      </p>
    </Frame>
  );
}
