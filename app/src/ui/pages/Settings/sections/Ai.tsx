import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import type { SectionMeta } from '../../../lib/collect';
import { Button } from '@ui/components/ui/button';
import { Input } from '@ui/components/ui/input';
import { Switch } from '@ui/components/ui/switch';
import { toast } from '../../../components/toast';
import { useAiUsage } from '../../../hooks/ai';
import { usePreference, useSetPreference } from '../../../hooks/preferences';
import { useSecretStatus, useSetSecret } from '../../../hooks/secrets';
import { useCommandMutation } from '../../../lib/query';
import type { AniError } from '../../../lib/ani';
import { Segmented, SettingRow } from '../SettingRow';

export const section: SectionMeta = { id: 'ai', title: 'AI', order: 400, group: 'ai' };

const PROVIDERS = [
  { value: 'anthropic', label: 'Claude (Anthropic)' },
  { value: 'openai', label: 'OpenAI' },
] as const;
type Provider = (typeof PROVIDERS)[number]['value'];
const SECRET: Record<Provider, string> = { anthropic: 'anthropic.api_key', openai: 'openai.api_key' };

const fail = (e: unknown) => toast((e as AniError).message ?? 'Could not save', 'error');
const money = (n: number) => `$${n < 1 ? n.toFixed(3) : n.toFixed(2)}`;

/** Settings → AI: provider (used for everything), both keys, model ids, daily auto cap, usage and cost. */
export default function AiSection() {
  const provider = usePreference('ai.provider') ?? 'anthropic';
  const models = usePreference('ai.models');
  const cap = usePreference('ai.daily_auto_cap');
  const autoProcess = usePreference('inbox.auto_process') ?? true;
  const setPref = useSetPreference();
  const status = useSecretStatus([SECRET.anthropic, SECRET.openai]);
  const reentry = (p: Provider) => status.data?.needs_reentry?.[SECRET[p]] === true;
  // A key that no longer decrypts (saved before the rename) counts as missing until it is pasted again.
  const has = (p: Provider) => status.data?.secrets[SECRET[p]] === true && !reentry(p);
  const setSecret = useSetSecret();
  const deleteSecret = useCommandMutation('delete_secret');
  const usage = useAiUsage();

  const [keys, setKeys] = useState<Record<Provider, string>>({ anthropic: '', openai: '' });
  // drafts: null = show the stored value
  const [mainDraft, setMain] = useState<string | null>(null);
  const [transcribeDraft, setTranscribe] = useState<string | null>(null);
  const [capDraft, setCapText] = useState<string | null>(null);
  const main = mainDraft ?? models?.[provider].main ?? '';
  const transcribe = transcribeDraft ?? models?.openai.transcribe ?? '';
  const capText = capDraft ?? (cap !== undefined ? String(cap) : '');

  const saveKeys = async () => {
    const entries = (Object.entries(keys) as [Provider, string][]).filter(([, v]) => v.trim());
    if (!entries.length) return;
    try {
      for (const [p, v] of entries) await setSecret.mutateAsync({ name: SECRET[p], value: v.trim() });
      setKeys({ anthropic: '', openai: '' });
      toast('Saved in the Keychain', 'success');
    } catch (e) {
      fail(e);
    }
  };

  const saveModels = () => {
    if (!models) return;
    const next = {
      anthropic: {
        main: provider === 'anthropic' ? main.trim() || models.anthropic.main : models.anthropic.main,
      },
      openai: {
        main: provider === 'openai' ? main.trim() || models.openai.main : models.openai.main,
        transcribe: transcribe.trim() || models.openai.transcribe,
      },
    };
    if (JSON.stringify(next) !== JSON.stringify(models))
      setPref.mutate({ key: 'ai.models', value: next }, { onError: fail });
    setMain(null);
    setTranscribe(null);
  };

  const saveCap = () => {
    const n = Number(capText);
    setCapText(null);
    if (capText === '' || !Number.isInteger(n) || n < 0) return;
    if (n !== cap) setPref.mutate({ key: 'ai.daily_auto_cap', value: n }, { onError: fail });
  };

  const u = usage.data;
  return (
    <div className="flex flex-col gap-2" data-testid="settings-section-ai">
      <SettingRow
        label="Provider"
        hint="Used for everything: chat, inbox, screenshots, planning and reviews."
        control="full"
      >
        <Segmented
          label="AI provider"
          testId="settings-ai-provider"
          dataValue={provider}
          value={provider}
          options={PROVIDERS}
          onChange={(v) => setPref.mutate({ key: 'ai.provider', value: v }, { onError: fail })}
        />
      </SettingRow>

      <div className="flex flex-col gap-3 rounded-lg border bg-card px-4 py-3">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
          <KeyRound className="size-4 text-muted-foreground" aria-hidden /> API keys
          <span className="w-full text-xs text-muted-foreground @lg:w-auto">
            Stored encrypted in the macOS Keychain; never shown again.
          </span>
        </div>
        {PROVIDERS.map((o) => (
          // narrow panels: label (and "Needs re-entry") on one line, the key field and Remove under it
          <div key={o.value} className="flex flex-wrap items-center gap-x-2 gap-y-1.5 @lg:flex-nowrap">
            <div className="flex w-full items-center justify-between gap-2 @lg:contents">
              <label
                className="text-xs text-muted-foreground @lg:w-40 @lg:shrink-0"
                htmlFor={`ai-key-${o.value}`}
              >
                {o.label}
              </label>
              {reentry(o.value) ? (
                <span
                  className="shrink-0 text-xs text-warning @lg:order-1"
                  data-testid={`settings-ai-key-reentry-${o.value}`}
                >
                  Needs re-entry
                </span>
              ) : null}
            </div>
            <Input
              className="h-10 min-w-0 flex-1 @lg:h-9"
              id={`ai-key-${o.value}`}
              type="password"
              autoComplete="off"
              spellCheck={false}
              data-testid={`settings-ai-key-${o.value}`}
              data-has-key={has(o.value) ? 'true' : 'false'}
              data-needs-reentry={reentry(o.value) ? 'true' : 'false'}
              aria-invalid={reentry(o.value) || undefined}
              placeholder={
                reentry(o.value)
                  ? 'Needs re-entry — paste the key again'
                  : has(o.value)
                    ? '•••••••• saved — paste to replace'
                    : 'Paste key'
              }
              value={keys[o.value]}
              onChange={(e) => setKeys((k) => ({ ...k, [o.value]: e.target.value }))}
              onKeyDown={(e) => e.key === 'Enter' && void saveKeys()}
            />
            {has(o.value) || reentry(o.value) ? (
              <Button
                size="sm"
                variant="ghost"
                className="h-10 @lg:order-2 @lg:h-8"
                data-testid={`settings-ai-key-clear-${o.value}`}
                onClick={() => deleteSecret.mutate({ name: SECRET[o.value] }, { onError: fail })}
              >
                Remove
              </Button>
            ) : null}
          </div>
        ))}
        <div className="flex flex-col gap-3 @lg:flex-row @lg:items-center @lg:justify-between @lg:gap-2">
          {!has('openai') ? (
            <p className="text-xs text-warning" data-testid="settings-ai-transcribe-notice">
              Transcription needs an OpenAI key, even when the provider is Claude. Voice notes wait as “Needs
              key” until one is added.
            </p>
          ) : (
            <span className="hidden @lg:block" />
          )}
          <Button
            size="sm"
            className="h-10 @lg:h-8"
            data-testid="settings-ai-key-save"
            disabled={!keys.anthropic.trim() && !keys.openai.trim()}
            onClick={() => void saveKeys()}
          >
            Save keys
          </Button>
        </div>
      </div>

      <SettingRow
        label="Model"
        hint={`Model id for ${provider === 'anthropic' ? 'Claude' : 'OpenAI'} (all tasks).`}
        control="full"
      >
        <Input
          className="h-10 w-full @lg:h-9 @lg:w-56"
          data-testid="settings-ai-model-main"
          value={main}
          onChange={(e) => setMain(e.target.value)}
          onBlur={saveModels}
          aria-label="Main model id"
        />
      </SettingRow>
      <SettingRow label="Transcription model" hint="Always OpenAI." control="full">
        <Input
          className="h-10 w-full @lg:h-9 @lg:w-56"
          data-testid="settings-ai-model-transcribe"
          value={transcribe}
          onChange={(e) => setTranscribe(e.target.value)}
          onBlur={saveModels}
          aria-label="Transcription model id"
        />
      </SettingRow>
      <SettingRow label="Process the Inbox automatically" hint="New captures are processed right away.">
        <Switch
          checked={autoProcess}
          aria-label="Process the Inbox automatically"
          onCheckedChange={(v) => setPref.mutate({ key: 'inbox.auto_process', value: v }, { onError: fail })}
        />
      </SettingRow>
      <SettingRow
        label="Daily automatic requests"
        hint="After this many, automatic processing pauses until midnight. Manual requests still work."
        control="full"
      >
        <Input
          className="h-10 w-full @lg:h-9 @lg:w-24 @lg:text-right"
          inputMode="numeric"
          data-testid="settings-ai-cap"
          data-value={cap ?? ''}
          value={capText}
          onChange={(e) => setCapText(e.target.value.replace(/\D/g, ''))}
          onBlur={saveCap}
          aria-label="Daily automatic request cap"
        />
      </SettingRow>
      <SettingRow label="Usage" hint="Estimated from the provider's list prices.">
        <div className="flex flex-col gap-0.5 text-xs tabular-nums @lg:items-end">
          <span
            data-testid="settings-ai-usage-today"
            data-value={u?.today.calls ?? 0}
            data-cost={u?.today.costUsd ?? 0}
          >
            Today: {u?.today.calls ?? 0} calls · {(u?.today.inputTokens ?? 0) + (u?.today.outputTokens ?? 0)}{' '}
            tokens · {money(u?.today.costUsd ?? 0)}
            {u?.today.costIncomplete ? '+' : ''} · {u?.today.autoRequests ?? 0}/{u?.cap ?? cap ?? 50}{' '}
            automatic
          </span>
          <span
            data-testid="settings-ai-usage-month"
            data-value={u?.month.calls ?? 0}
            data-cost={u?.month.costUsd ?? 0}
          >
            This month: {u?.month.calls ?? 0} calls ·{' '}
            {(u?.month.inputTokens ?? 0) + (u?.month.outputTokens ?? 0)} tokens ·{' '}
            {money(u?.month.costUsd ?? 0)}
            {u?.month.costIncomplete ? '+' : ''}
          </span>
        </div>
      </SettingRow>
    </div>
  );
}
