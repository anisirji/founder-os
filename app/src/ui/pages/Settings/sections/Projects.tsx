import type { SectionMeta } from '../../../lib/collect';
import { cn } from '../../../lib/utils';
import { Input } from '../../../components/ui/input';
import { toast } from '../../../components/toast';
import { useProjects } from '../../../hooks/projects';
import { usePreference, useSetPreference } from '../../../hooks/preferences';
import { runByName } from '../../../hooks/reports';
import { SettingRow } from '../SettingRow';

/** Projects & areas: area (career/business), focus status (DECISIONS §16) and the career share target (§23). */
export const section: SectionMeta = {
  id: 'projects',
  title: 'Projects & areas',
  order: 300,
  group: 'planning',
};

async function updateProject(
  command: 'update_project' | 'set_project_status',
  input: Record<string, unknown>,
) {
  // project commands belong to the goals/tasks domain; called by name (PHASE2 contract).
  const res = await runByName(command, input);
  if (!res.ok)
    toast(
      res.error.code === 'unknown_command' ? 'Editing projects is not available yet.' : res.error.message,
      'error',
    );
}

const STATUSES = ['active', 'queued', 'frozen'] as const;

export default function ProjectsSection() {
  const { data, isLoading } = useProjects();
  const target = usePreference('allocation.career_target') ?? 0.6;
  const set = useSetPreference();
  if (isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const active =
    data?.filter(
      (p) => (p as { status?: string }).status !== 'queued' && (p as { status?: string }).status !== 'frozen',
    ).length ?? 0;
  return (
    <div className="flex flex-col gap-2" data-testid="settings-section-projects">
      <ul className="grid grid-cols-1 gap-2 md:grid-cols-2" data-testid="settings-projects">
        {data?.map((p) => {
          const status = (p as { status?: (typeof STATUSES)[number] }).status ?? 'active';
          return (
            <li
              key={p.id}
              className="flex items-center gap-3 rounded-lg border bg-card px-4 py-3 text-sm"
              data-id={p.id}
            >
              <span className="size-3 rounded-full" style={{ backgroundColor: p.color }} />
              <span className="flex-1">{p.name}</span>
              <select
                aria-label={`${p.name} area`}
                value={p.area}
                onChange={(e) => void updateProject('update_project', { id: p.id, area: e.target.value })}
                className="rounded border bg-surface px-1.5 py-0.5 text-xs capitalize"
              >
                <option value="career">career</option>
                <option value="business">business</option>
              </select>
              <select
                aria-label={`${p.name} status`}
                value={status}
                onChange={(e) =>
                  void updateProject('set_project_status', { id: p.id, status: e.target.value })
                }
                className={cn(
                  'rounded border bg-surface px-1.5 py-0.5 text-xs',
                  status !== 'active' && 'text-muted-foreground',
                )}
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </li>
          );
        })}
      </ul>
      {active > 3 ? (
        <p className="text-xs text-warning">
          {active} active projects. The plan works best with at most 3 active missions; queue or freeze the
          rest.
        </p>
      ) : null}
      <SettingRow
        label="Career target"
        hint="Share of recorded work that should be career (the rest is business)."
      >
        <span className="flex items-center gap-1 text-sm">
          <Input
            type="number"
            min={0}
            max={100}
            step={5}
            className="w-20"
            data-testid="settings-career-target"
            value={Math.round(target * 100)}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v) && v >= 0 && v <= 100)
                set.mutate({ key: 'allocation.career_target', value: v / 100 });
            }}
          />
          %
        </span>
      </SettingRow>
    </div>
  );
}
