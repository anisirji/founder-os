import { useRef, useState } from 'react';
import type { CommandOutput } from '@shared/commands';
import type { SectionMeta } from '../../../lib/collect';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { toast } from '../../../components/toast';
import { run } from '../../../lib/ani';
import { SettingRow } from '../SettingRow';

export const section: SectionMeta = {
  id: 'import-export',
  title: 'Import / Export',
  order: 700,
  group: 'data',
};

type Preview = CommandOutput<'preview_import'>;

/** SPEC §8: pick an .anios.json (or ZIP) → preview → Apply (one undo); export full or by range; copy the schema. */
export default function ImportExportSection() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<{ bytes: Uint8Array<ArrayBuffer>; name: string } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<{ batch: string; summary: string } | null>(null);
  const [range, setRange] = useState({ from: '', to: '' });
  const [format, setFormat] = useState<'json' | 'zip'>('json');
  const [exported, setExported] = useState<string | null>(null);

  async function onPick(file: File | undefined) {
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    setPicked({ bytes, name: file.name });
    try {
      setPreview(await run('preview_import', { bytes, fileName: file.name }));
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function apply() {
    if (!picked) return;
    setBusy(true);
    try {
      const r = await run('import_anios', { bytes: picked.bytes, fileName: picked.name, confirm: true });
      setPreview(null);
      setPicked(null);
      if (r.applied && r.batch_id) setUndo({ batch: r.batch_id, summary: r.summary ?? 'Imported' });
      toast(r.applied ? 'Imported' : 'Already imported, nothing changed', r.applied ? 'success' : 'info');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function doUndo() {
    if (!undo) return;
    try {
      await run('undo', { batchId: undo.batch });
      toast('Import undone', 'info');
      setUndo(null);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  async function doExport() {
    try {
      const r = await run('export_anios', {
        format,
        ...(range.from && range.to ? { from: range.from, to: range.to } : {}),
      });
      setExported(r.path);
      toast(r.warnings.length ? `Exported with ${r.warnings.length} warning(s)` : 'Exported', 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  const p = preview?.preview;
  return (
    <div className="flex flex-col gap-2" data-testid="settings-section-import">
      <SettingRow
        label="Import"
        hint="A Founder OS export (.anios.json) from ChatGPT, Claude or a script, or a Founder OS ZIP bundle."
      >
        <input
          ref={fileRef}
          type="file"
          accept=".json,.zip,application/json,application/zip"
          data-testid="settings-import-file"
          className="max-w-full text-xs text-muted-foreground file:mr-2 file:h-10 file:rounded-md file:border file:border-border file:bg-secondary file:px-3 file:text-xs file:text-foreground @lg:max-w-56 @lg:file:h-8"
          onChange={(e) => void onPick(e.target.files?.[0])}
        />
      </SettingRow>

      {preview ? (
        <div
          className="flex flex-col gap-2 rounded-lg border bg-card px-4 py-3 text-sm"
          data-testid="import-preview"
        >
          {preview.status === 'invalid' ? (
            <div role="alert" className="text-danger">
              Nothing was imported. {preview.errors.length} problem(s):
              <ul className="mt-1 list-disc pl-5 text-xs">
                {preview.errors.slice(0, 8).map((e) => (
                  <li key={e.path + e.code}>
                    <code>{e.path}</code>: {e.message}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <>
              <p
                data-testid="import-preview-summary"
                data-tasks={p?.counts.create_task ?? 0}
                data-goals={p?.counts.create_goal ?? 0}
                data-blocks={p?.counts.create_block ?? 0}
                data-checkins={p?.counts.record_checkin ?? 0}
                data-projects={p?.counts.create_project ?? 0}
                className="font-medium"
              >
                {p?.summary}
              </p>
              {preview.status === 'already_imported' ? (
                <p data-testid="import-notice" data-kind="already-imported" className="text-muted-foreground">
                  This file ({p?.import_id}) was already imported. Nothing will change.
                </p>
              ) : null}
              {p?.new_projects.length ? (
                <p className="text-xs text-warning">New business projects: {p.new_projects.join(', ')}</p>
              ) : null}
              {preview.warnings.map((w) => (
                <p key={w.path + w.code} className="text-xs text-warning">
                  {w.message}
                </p>
              ))}
            </>
          )}
          <div className="flex gap-2">
            {preview.status === 'ready' ? (
              <Button
                size="sm"
                className="h-10 @lg:h-8"
                data-testid="import-apply"
                disabled={busy}
                onClick={() => void apply()}
              >
                {busy ? 'Importing…' : 'Apply'}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              className="h-10 @lg:h-8"
              data-testid="import-cancel"
              onClick={() => setPreview(null)}
            >
              {preview.status === 'ready' ? 'Cancel' : 'Close'}
            </Button>
          </div>
        </div>
      ) : null}

      {undo ? (
        <div
          data-testid="toast"
          data-kind="undo"
          className="flex items-center justify-between gap-3 rounded-lg border bg-card px-4 py-2 text-sm"
        >
          <span>{undo.summary.replace(/^Will /, 'Did ')}</span>
          <Button size="sm" variant="ghost" data-testid="toast-undo" onClick={() => void doUndo()}>
            Undo
          </Button>
        </div>
      ) : null}

      <SettingRow
        label="Export"
        hint="Saves a Founder OS export (.anios.json). Leave the dates empty for everything. ZIP includes attachments."
        control="full"
      >
        {/* narrow panels: From | To, then format | Export */}
        <div className="grid grid-cols-2 gap-2 @lg:flex @lg:items-center">
          <Input
            type="date"
            className="h-10 @lg:h-9 @lg:w-36"
            aria-label="From"
            value={range.from}
            onChange={(e) => setRange({ ...range, from: e.target.value })}
          />
          <Input
            type="date"
            className="h-10 @lg:h-9 @lg:w-36"
            aria-label="To"
            value={range.to}
            onChange={(e) => setRange({ ...range, to: e.target.value })}
          />
          <select
            aria-label="Format"
            value={format}
            onChange={(e) => setFormat(e.target.value as 'json' | 'zip')}
            className="h-10 min-w-0 rounded-md border bg-surface px-2 text-xs @lg:h-9"
          >
            <option value="json">Founder OS export (.anios.json)</option>
            <option value="zip">ZIP</option>
          </select>
          <Button
            size="sm"
            variant="secondary"
            className="h-10 @lg:h-8"
            data-testid="settings-export"
            onClick={() => void doExport()}
          >
            Export
          </Button>
        </div>
      </SettingRow>
      {exported ? (
        <p className="px-1 text-xs break-all text-muted-foreground">
          Saved to <code>{exported}</code>{' '}
          <button
            type="button"
            className="underline"
            onClick={() => void run('reveal_in_finder', { path: exported })}
          >
            Show in Finder
          </button>
        </p>
      ) : null}

      <SettingRow
        label="File format"
        hint="Give this JSON Schema to any AI so it writes files Founder OS can import."
      >
        <Button
          size="sm"
          variant="secondary"
          className="h-10 @lg:h-8"
          data-testid="settings-copy-schema"
          onClick={() =>
            void run('get_anios_schema', { copy: true })
              .then((r) =>
                r.copied ? toast('Schema copied', 'success') : navigator.clipboard.writeText(r.text),
              )
              .catch((e: Error) => toast(e.message, 'error'))
          }
        >
          Copy schema
        </Button>
      </SettingRow>
    </div>
  );
}
