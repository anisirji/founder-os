import { useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { cn } from '@ui/lib/utils';
import { collectSections } from '../../lib/collect';
import { PageFrame } from '../../components/PagePlaceholder';
import { DEFAULT_GROUP, SETTINGS_GROUPS } from './groups';

/**
 * Settings: tabs (./groups.ts) of sections from ./sections/*.tsx files (auto-collected, sorted by `section.order`,
 * placed by `section.group`). Add a section by adding a file — never edit this page.
 * `?tab=<group>` opens a tab; `?section=<id>` opens the section's tab and scrolls to it (goTo.ts).
 */
const sections = collectSections(import.meta.glob('./sections/*.tsx', { eager: true }));
const groupOf = (s: { group?: string }) =>
  SETTINGS_GROUPS.some((g) => g.id === s.group) ? s.group! : DEFAULT_GROUP;

export default function SettingsPage() {
  const [params, setParams] = useSearchParams();
  const groups = useMemo(() => SETTINGS_GROUPS.filter((g) => sections.some((s) => groupOf(s) === g.id)), []);
  const target = params.get('section');
  const fromSection = target ? sections.find((s) => s.id === target) : undefined;
  const asked = fromSection ? groupOf(fromSection) : params.get('tab');
  const active = groups.find((g) => g.id === asked) ?? groups[0]!;
  const visible = sections.filter((s) => groupOf(s) === active.id);

  useEffect(() => {
    if (!target) return;
    const t = setTimeout(
      () => document.getElementById(`settings-${target}`)?.scrollIntoView({ behavior: 'smooth' }),
      60,
    );
    return () => clearTimeout(t);
  }, [target]);

  const open = (id: string) => setParams({ tab: id }, { replace: true });

  return (
    <PageFrame title="Settings">
      <div className="flex flex-col gap-6 md:flex-row md:items-start md:gap-10">
        <nav
          aria-label="Settings sections"
          role="tablist"
          className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 md:sticky md:top-4 md:mx-0 md:w-48 md:shrink-0 md:flex-col md:overflow-visible md:px-0"
        >
          {groups.map((g) => {
            const Icon = g.icon;
            const on = g.id === active.id;
            return (
              <button
                key={g.id}
                type="button"
                role="tab"
                aria-selected={on}
                aria-controls="settings-panel"
                onClick={() => open(g.id)}
                data-testid={`settings-tab-${g.id}`}
                className={cn(
                  'flex shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors',
                  on
                    ? 'bg-accent font-medium text-foreground'
                    : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                )}
              >
                <Icon className="size-4 shrink-0" />
                {g.label}
              </button>
            );
          })}
        </nav>

        <div
          id="settings-panel"
          role="tabpanel"
          aria-labelledby={`settings-group-${active.id}-title`}
          className="flex min-w-0 flex-1 flex-col gap-8"
        >
          <header className="flex flex-col gap-1 border-b pb-4">
            <h2 id={`settings-group-${active.id}-title`} className="text-base font-semibold">
              {active.label}
            </h2>
            <p className="text-sm text-muted-foreground">{active.description}</p>
          </header>
          {visible.map(({ id, title, Component }) => (
            <section
              key={id}
              id={`settings-${id}`}
              aria-labelledby={`settings-${id}-title`}
              className="flex scroll-mt-4 flex-col gap-3"
            >
              <h3
                id={`settings-${id}-title`}
                className={visible.length > 1 ? 'text-sm font-medium' : 'sr-only'}
              >
                {title}
              </h3>
              <Component />
            </section>
          ))}
        </div>
      </div>
    </PageFrame>
  );
}
