import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { useJobBriefing } from '../../hooks/jobs';
import { ApplicationDetail } from './detail/ApplicationDetail';
import { OpportunityPanel } from './detail/OpportunityPanel';
import { NewApplicationDialog } from './dialogs/NewApplicationDialog';
import { PROFILE_TABS, ProfileRules, type ProfileTab } from './profile/ProfileRules';
import { Segmented } from './ui';
import { ApplicationsView } from './views/ApplicationsView';
import { TodayView } from './views/TodayView';

type View = 'today' | 'applications' | 'profile';
const VIEWS: View[] = ['today', 'applications', 'profile'];

/**
 * Jobs (DECISIONS §28): Jobs Today · Applications (list/board) · Application detail · Profile & Rules.
 * URL state: `?view=today|applications|profile`, `&app=<applicationId>` (detail), `&opp=<opportunityId>`,
 * `&tab=<profile tab>`, `&new=1` (new application form; palette action).
 */
export default function JobsPage() {
  const [params, setParams] = useSearchParams();
  const app = params.get('app');
  const opp = params.get('opp');
  const raw = params.get('view') as View | null;
  const view: View = app || opp ? 'applications' : raw && VIEWS.includes(raw) ? raw : 'today';
  const tabRaw = params.get('tab') as ProfileTab | null;
  const tab: ProfileTab = PROFILE_TABS.some((t) => t.id === tabRaw) ? tabRaw! : 'profile';
  const [formOpen, setFormOpen] = useState(false);
  const wantsNew = params.get('new') === '1';
  const briefing = useJobBriefing();
  const needsYou = briefing.data?.needsYou.length ?? 0;

  const go = (next: { view?: View; app?: string | null; opp?: string | null; tab?: ProfileTab }) => {
    const p = new URLSearchParams();
    const v = next.view ?? view;
    if (v !== 'today') p.set('view', v);
    if (next.app) p.set('app', next.app);
    if (next.opp) p.set('opp', next.opp);
    if (v === 'profile' && (next.tab ?? tab) !== 'profile') p.set('tab', next.tab ?? tab);
    setParams(p);
  };
  const openApp = (id: string) => go({ view: 'applications', app: id });
  const closeForm = () => {
    setFormOpen(false);
    if (wantsNew) {
      const p = new URLSearchParams(params);
      p.delete('new');
      setParams(p, { replace: true });
    }
  };

  return (
    <div
      className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-5 sm:gap-5 sm:px-8 sm:py-7"
      data-testid="jobs-page"
      data-view={view}
    >
      {/* Phone: title + compact add button on one row, the views as a full-width segmented control below. */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <h1 className="text-xl font-semibold tracking-tight" data-testid="page-title">
          Jobs
        </h1>
        <div className="max-sm:order-last max-sm:w-full">
          <Segmented
            label="Jobs views"
            value={view}
            onChange={(v) => go({ view: v })}
            testId="jobs-view"
            fill
            options={[
              { value: 'today', label: 'Today', count: needsYou || undefined },
              { value: 'applications', label: 'Applications' },
              { value: 'profile', label: 'Profile & Rules' },
            ]}
          />
        </div>
        <div className="flex-1" />
        <Button data-testid="job-new" onClick={() => setFormOpen(true)} className="max-sm:h-9 max-sm:px-3">
          <Plus /> <span className="max-sm:hidden">Add application</span>
          <span className="sm:hidden">Add</span>
        </Button>
      </div>
      {view === 'today' ? <TodayView onOpen={openApp} /> : null}
      {view === 'applications' ? (
        app ? (
          <ApplicationDetail id={app} onBack={() => go({ view: 'applications' })} />
        ) : opp ? (
          <OpportunityPanel id={opp} onBack={() => go({ view: 'applications' })} onOpenApp={openApp} />
        ) : (
          <ApplicationsView onOpen={openApp} />
        )
      ) : null}
      {view === 'profile' ? <ProfileRules tab={tab} onTab={(t) => go({ view: 'profile', tab: t })} /> : null}
      <NewApplicationDialog
        open={formOpen || wantsNew}
        onClose={closeForm}
        onCreated={(id) => {
          closeForm();
          openApp(id);
        }}
      />
    </div>
  );
}
