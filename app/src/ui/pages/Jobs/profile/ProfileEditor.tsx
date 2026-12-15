import { useState } from 'react';
import { GitCompare, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../components/ui/dialog';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Input, Textarea } from '../../../components/ui/input';
import { toast } from '../../../components/toast';
import { useCommandMutation } from '../../../lib/query';
import { useJobProfile } from '../../../hooks/jobs';
import { diffJson } from '../model';
import { dateTimeLabel, Empty, errorMessage, Field, NativeSelect, Section, useTimezone } from '../ui';
import { fromForm, itemTitle, SECTION_FIELDS, SECTION_LABEL, toFormValue } from './fields';

type Item = Record<string, unknown> & { id?: string };
const LIST_SECTIONS = ['employment', 'education', 'skills', 'projects', 'achievements', 'links'] as const;

function ItemForm({ section, item, onClose }: { section: string; item: Item | null; onClose: () => void }) {
  const fields = SECTION_FIELDS[section]!;
  const [form, setForm] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.key, toFormValue(f.type, item?.[f.key])])),
  );
  const save = useCommandMutation('set_profile_fact');
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const value = fromForm(section, form);
        const input =
          section === 'contact'
            ? { contact: value }
            : { [section]: { ...value, ...(item?.id ? { id: item.id } : {}) } };
        save.mutate(input as never, {
          onSuccess: (r) => {
            toast(`Saved as profile version ${r.version}`, 'success');
            onClose();
          },
          onError: (err) => toast(errorMessage(err), 'error'),
        });
      }}
    >
      <DialogHeader>
        <DialogTitle>
          {item ? 'Edit' : 'Add'} {SECTION_LABEL[section]?.toLowerCase()}
        </DialogTitle>
      </DialogHeader>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {fields.map((f) => (
          <div key={f.key} className={f.type === 'textarea' || f.type === 'lines' ? 'sm:col-span-2' : ''}>
            <Field label={f.label + (f.required ? ' *' : '')}>
              {f.type === 'textarea' || f.type === 'lines' ? (
                <Textarea
                  rows={f.type === 'lines' ? 4 : 2}
                  value={form[f.key]}
                  onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                />
              ) : (
                <Input
                  type={f.type === 'number' ? 'number' : 'text'}
                  value={form[f.key]}
                  placeholder={f.placeholder ?? (f.type === 'date' ? 'YYYY-MM' : undefined)}
                  onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                  data-testid={`profile-field-${f.key}`}
                />
              )}
            </Field>
          </div>
        ))}
      </div>
      <p className="text-[11.5px] text-faint-foreground">
        Every save creates a new profile version; submissions keep the version they were made from.
      </p>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending} data-testid="profile-save">
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}

function VersionDiff({ current }: { current: number }) {
  const tz = useTimezone();
  const [other, setOther] = useState(Math.max(0, current - 1));
  const a = useJobProfile(other);
  const b = useJobProfile(current);
  const lines = a.data && b.data ? diffJson(a.data.facts, b.data.facts) : [];
  return (
    <div className="flex flex-col gap-2 px-4 py-3" data-testid="profile-diff">
      <div className="flex items-center gap-2 text-[13px]">
        <span className="text-muted-foreground">Compare version</span>
        <NativeSelect
          aria-label="Compare with version"
          value={String(other)}
          onChange={(e) => setOther(Number(e.target.value))}
          className="w-24"
        >
          {Array.from({ length: current }, (_, i) => current - 1 - i).map((v) => (
            <option key={v} value={v}>
              v{v}
            </option>
          ))}
        </NativeSelect>
        <span className="text-muted-foreground">with current v{current}</span>
      </div>
      {a.data ? (
        <p className="text-xs text-muted-foreground">
          v{other}: {a.data.changeSummary} · {a.data.actor}
          {a.data.createdAt ? ` · ${dateTimeLabel(a.data.createdAt, tz)}` : ''}
        </p>
      ) : null}
      {b.data ? (
        <p className="text-xs text-muted-foreground">
          v{current}: {b.data.changeSummary} · {b.data.actor}
          {b.data.createdAt ? ` · ${dateTimeLabel(b.data.createdAt, tz)}` : ''}
        </p>
      ) : null}
      {lines.length ? (
        <ul className="flex flex-col gap-1 rounded-lg border bg-surface-2/40 px-3 py-2 font-mono text-[11.5px]">
          {lines.map((l, i) => (
            <li key={i} data-testid="profile-diff-line" data-op={l.op}>
              <span
                className={
                  l.op === 'added' ? 'text-success' : l.op === 'removed' ? 'text-danger' : 'text-warning'
                }
              >
                {l.op === 'added' ? '+' : l.op === 'removed' ? '−' : '~'} {l.path}
              </span>
              {l.op === 'changed' ? (
                <span className="text-muted-foreground">
                  : {l.before} → {l.after}
                </span>
              ) : l.op === 'added' && l.after && !l.path.endsWith(`[${l.after}]`) ? (
                <span className="text-muted-foreground">: {l.after}</span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-faint-foreground">No differences.</p>
      )}
    </div>
  );
}

/** Verified profile editor (brief §3): sections, versions with diff. */
export function ProfileEditor() {
  const q = useJobProfile();
  const remove = useCommandMutation('remove_profile_fact');
  const [editing, setEditing] = useState<{ section: string; item: Item | null } | null>(null);
  const [showDiff, setShowDiff] = useState(false);
  if (!q.data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const facts = q.data.facts as unknown as Record<string, Item[]> & { contact: Item };
  const contact = facts.contact ?? {};
  return (
    <div className="flex flex-col gap-4" data-testid="profile-editor">
      <Section
        title="Verified profile"
        testId="profile-contact"
        action={
          <div className="flex items-center gap-2">
            <Badge tone="ai" data-testid="profile-version">
              v{q.data.version}
            </Badge>
            {q.data.version > 0 ? (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => setShowDiff(!showDiff)}
                data-testid="profile-diff-toggle"
              >
                <GitCompare /> Versions
              </Button>
            ) : null}
            <Button
              size="xs"
              variant="secondary"
              onClick={() => setEditing({ section: 'contact', item: contact })}
            >
              <Pencil /> Contact
            </Button>
          </div>
        }
      >
        {showDiff ? <VersionDiff current={q.data.version} /> : null}
        <div className="flex flex-col gap-0.5 px-4 py-3">
          <span className="text-[15px] font-semibold">{(contact.name as string) || 'Name not set'}</span>
          <span className="text-[13px] text-muted-foreground">
            {[contact.headline, contact.email, contact.phone, contact.location].filter(Boolean).join(' · ') ||
              'Add your contact details; agents use only what is here.'}
          </span>
        </div>
      </Section>
      {LIST_SECTIONS.map((section) => {
        const items = facts[section] ?? [];
        return (
          <Section
            key={section}
            title={SECTION_LABEL[section]!}
            count={items.length}
            testId={`profile-${section}`}
            action={
              <Button
                size="xs"
                variant="ghost"
                data-testid={`profile-add-${section}`}
                onClick={() => setEditing({ section, item: null })}
              >
                <Plus /> Add
              </Button>
            }
          >
            {items.length ? (
              items.map((it) => {
                const t = itemTitle(section, it);
                return (
                  <div
                    key={it.id}
                    className="group flex items-center gap-3 border-b border-border/50 px-4 py-2 last:border-b-0"
                    data-testid="profile-item"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium">{t.title}</span>
                      {t.sub ? (
                        <span className="block truncate text-xs text-muted-foreground">{t.sub}</span>
                      ) : null}
                    </span>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label="Edit"
                      onClick={() => setEditing({ section, item: it })}
                    >
                      <Pencil />
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label="Remove"
                      onClick={() =>
                        remove.mutate(
                          { section, id: it.id! },
                          {
                            onSuccess: (r) => toast(`Removed (profile v${r.version})`),
                            onError: (e) => toast(errorMessage(e), 'error'),
                          },
                        )
                      }
                    >
                      <Trash2 />
                    </Button>
                  </div>
                );
              })
            ) : (
              <Empty>Nothing yet.</Empty>
            )}
          </Section>
        );
      })}
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="sm:max-w-xl" data-testid="profile-form">
          {editing ? (
            <ItemForm
              key={`${editing.section}-${editing.item?.id ?? 'new'}`}
              section={editing.section}
              item={editing.item}
              onClose={() => setEditing(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
