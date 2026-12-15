import { useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { cn } from '@ui/lib/utils';
import { collectSections } from '../../lib/collect';
import { PageFrame } from '../../components/PagePlaceholder';
import { DEFAULT_GROUP, SETTINGS_GROUPS } from './groups';

/**
 * Settings: tabs (./groups.ts) of sections from ./sections/*.tsx files (auto-collected, sorted by `section.order`,
 * placed by `section.group`). Add a section by adding a file — never edit this page.
 * `?tab=<group>` opens a tab; `?section=<id>` opens the section's tab and scrolls to it (goTo.ts).
 * Layout follows the width the page actually gets (container queries, so the AI panel counts): tabs in a
 * sidebar from 48rem, otherwise a horizontally scrolling bar running to the screen edges (phones).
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

  // Horizontal tab bar: keep the active tab in view (e.g. opened on Data, which starts off-screen on a phone).
  const navRef = useRef<HTMLElement>(null);
  const firstScroll = useRef(true);
  useEffect(() => {
    const nav = navRef.current;
    const tab = nav?.querySelector<HTMLElement>('[aria-selected=true]');
    const smooth = !firstScroll.current;
    firstScroll.current = false;
    if (!nav || !tab || nav.scrollWidth <= nav.clientWidth) return;
    const left = tab.offsetLeft - (nav.clientWidth - tab.offsetWidth) / 2;
    nav.scrollTo({ left, behavior: smooth ? 'smooth' : 'auto' });
  }, [active.id]);

  const open = (id: string) => setParams({ tab: id }, { replace: true });

  return (
    <PageFrame title="Settings">
      <div className="@container">
        <div className="flex flex-col gap-6 @3xl:flex-row @3xl:items-start @3xl:gap-10">
          {/* negative margins match PageFrame's padding (px-4 sm:px-8): the bar scrolls under the screen edge (touch) or wraps (mouse) */}
          <nav
            ref={navRef}
            aria-label="Settings sections"
            role="tablist"
            className="relative -mx-4 flex gap-1 overflow-x-auto overscroll-x-contain px-4 sm:-mx-8 sm:px-8 [scrollbar-width:none] pointer-fine:flex-wrap [&::-webkit-scrollbar]:hidden @3xl:sticky @3xl:top-4 @3xl:mx-0 @3xl:w-48 @3xl:shrink-0 @3xl:flex-col @3xl:overflow-visible @3xl:px-0"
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
                    'flex shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-3 py-2.5 text-left text-sm transition-colors @3xl:py-2',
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
            className="@container flex min-w-0 flex-1 flex-col gap-8"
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
      </div>
    </PageFrame>
  );
}
