import { useEffect } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Briefcase, CalendarRange, Inbox, Settings, Sparkles, Target } from 'lucide-react';
import { cn } from '@ui/lib/utils';
import { onEvent } from '../lib/ani';
import { AiPanel } from '../panels/AiPanel';
import { Palette } from '../palette/Palette';
import { Toaster } from '../components/toast';
import { QuickAddHost } from '../pages/Goals/quickAdd/QuickAddTask';
import { WebOverlays } from '../web/WebOverlays';
import { DemoBanner } from '../demo/DemoBanner';
import { navBadgeHook } from './navBadges';
import { useGlobalShortcuts } from './shortcuts';
import { useUi } from './store';

const NAV = [
  { to: '/', label: 'Home', page: 'Home', Icon: Sparkles },
  { to: '/inbox', label: 'Inbox', page: 'Inbox', Icon: Inbox },
  { to: '/timeline', label: 'Timeline', page: 'Timeline', Icon: CalendarRange },
  { to: '/goals', label: 'Goals', page: 'Goals', Icon: Target },
  { to: '/jobs', label: 'Jobs', page: 'Jobs', Icon: Briefcase },
] as const;

/** Phone-width bottom bar (web version, DECISIONS §34); the desktop window never gets this narrow. */
function BottomNavItem({ to, label, page, Icon }: (typeof NAV)[number]) {
  const badge = navBadgeHook(page)();
  return (
    <NavLink
      to={to}
      end={to === '/'}
      data-testid={`bottom-nav-${page.toLowerCase()}`}
      className={({ isActive }) =>
        cn(
          'relative flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 pt-2 pb-1.5 text-[11px] font-medium text-muted-foreground transition-colors',
          isActive && 'text-foreground',
        )
      }
    >
      {({ isActive }) => (
        <>
          <span
            className={cn(
              'flex h-7 w-12 items-center justify-center rounded-full transition-colors',
              isActive && 'bg-secondary',
            )}
          >
            <Icon className={cn('size-5', page === 'Home' && 'text-ai')} aria-hidden />
          </span>
          {label}
          {badge ? (
            <span className="absolute top-1 left-1/2 ml-2.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-semibold text-primary-foreground">
              {badge}
            </span>
          ) : null}
        </>
      )}
    </NavLink>
  );
}

function NavItem({ to, label, page }: (typeof NAV)[number]) {
  const badge = navBadgeHook(page)();
  return (
    <NavLink
      to={to}
      end={to === '/'}
      data-testid={`nav-${page.toLowerCase()}`}
      className={({ isActive }) =>
        cn(
          'no-drag flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground',
          isActive && 'bg-secondary text-foreground',
        )
      }
    >
      {page === 'Home' ? <Sparkles className="size-3.5 text-ai" aria-hidden /> : null}
      {label}
      {badge ? (
        <span
          className="rounded-full bg-primary/20 px-1.5 text-[11px] font-medium text-primary"
          data-testid={`nav-${page.toLowerCase()}-count`}
          data-value={badge}
        >
          {badge}
        </span>
      ) : null}
    </NavLink>
  );
}

export function Shell() {
  useGlobalShortcuts();
  const navigate = useNavigate();
  const aiOpen = useUi((s) => s.aiPanelOpen);
  const toggleAi = useUi((s) => s.toggleAiPanel);
  // Home is the chat itself; the ⌘J panel (same conversation) is for the other pages.
  const onHome = useLocation().pathname === '/';
  const panelOpen = aiOpen && !onHome;

  useEffect(() => onEvent('ui:navigate', (e) => navigate(e.path)), [navigate]);

  return (
    <div className="flex h-full flex-col">
      <DemoBanner />
      <header className="drag-region flex h-12 shrink-0 items-center gap-1 border-b pl-20 pr-3 web:pl-3 web:pt-[env(safe-area-inset-top)] web:h-[calc(3rem+env(safe-area-inset-top))]">
        <span className="hidden text-[15px] font-semibold tracking-tight max-sm:inline">Founder OS</span>
        <nav className="flex items-center gap-1 max-sm:hidden" aria-label="Main">
          {NAV.map((n) => (
            <NavItem key={n.to} {...n} />
          ))}
        </nav>
        <div className="flex-1" />
        <NavLink
          to="/settings"
          aria-label="Settings"
          data-testid="nav-settings"
          className={({ isActive }) =>
            cn(
              'no-drag rounded-md p-2 text-muted-foreground hover:text-foreground max-sm:p-2.5',
              isActive && 'bg-secondary text-foreground',
            )
          }
        >
          <Settings className="size-4" />
        </NavLink>
        {onHome ? null : (
          <button
            type="button"
            onClick={toggleAi}
            data-testid="ai-toggle"
            aria-pressed={aiOpen}
            className={cn(
              'no-drag flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm text-muted-foreground hover:text-foreground max-sm:h-10 max-sm:px-3',
              aiOpen && 'bg-secondary text-foreground',
            )}
          >
            <Sparkles className="size-4 text-ai" /> AI{' '}
            <kbd className="text-[11px] opacity-60 max-sm:hidden">⌘J</kbd>
          </button>
        )}
      </header>
      <div className="relative flex min-h-0 flex-1">
        <main className="min-w-0 flex-1 overflow-y-auto">
          <Outlet />
        </main>
        {/* Below md the panel covers the page area (between the top bar and the bottom tab bar). */}
        {panelOpen ? (
          <aside
            className="w-[400px] shrink-0 border-l bg-surface max-md:absolute max-md:inset-0 max-md:z-40 max-md:w-full max-md:border-l-0"
            data-testid="ai-panel"
          >
            <AiPanel />
          </aside>
        ) : null}
      </div>
      <nav
        className="hidden shrink-0 border-t bg-surface pb-[env(safe-area-inset-bottom)] max-sm:flex"
        aria-label="Main"
        data-testid="bottom-nav"
      >
        {NAV.map((n) => (
          <BottomNavItem key={n.to} {...n} />
        ))}
      </nav>
      <Palette />
      <QuickAddHost />
      <WebOverlays />
      <Toaster />
    </div>
  );
}
