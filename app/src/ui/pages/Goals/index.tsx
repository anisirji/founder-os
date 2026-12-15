import { useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { ArrowUpRight, Plus } from 'lucide-react';
import { PageFrame } from '../../components/PagePlaceholder';
import { Button } from '../../components/ui/button';
import { useGoals } from '../../hooks/goals';
import { useParkedTasks } from '../../hooks/tasks';
import { GoalFormDialog } from './dialogs/GoalFormDialog';
import { LogProgressDialog } from './dialogs/LogProgressDialog';
import { GoalDetailView } from './views/GoalDetailView';
import { GoalsView, type GoalSummary } from './views/GoalsView';
import { LeadTracker } from './views/LeadTracker';
import { ParkedView } from './views/ParkedView';
import { Segmented } from './ui';
import { useQuickAdd } from './quickAdd/store';

type View = 'goals' | 'parked' | 'leads';
const VIEWS: View[] = ['goals', 'parked', 'leads'];

/**
 * Goals (SPEC §12.5 + DECISIONS §16/§20). URL state: `?view=goals|parked|leads`, `&goal=<id>` for the
 * detail view, `&new=1` opens the create form of the current view (palette actions link here).
 * Job applications moved to the Jobs tab (DECISIONS §28); `?view=jobs` redirects there. Application goal
 * indicators keep feeding from the same rows.
 */
export default function GoalsPage() {
  const [params, setParams] = useSearchParams();
  const view: View = VIEWS.includes(params.get('view') as View) ? (params.get('view') as View) : 'goals';
  const goalId = params.get('goal');
  const [formOpen, setFormOpen] = useState(false);
  const [editGoal, setEditGoal] = useState<GoalSummary | null>(null);
  const [logFor, setLogFor] = useState<GoalSummary | null>(null);
  const { data: goals } = useGoals({ status: 'all' });
  const { data: parked } = useParkedTasks();
  const openQuickAdd = useQuickAdd((s) => s.show);

  // `?new=1` (palette actions) opens the current view's create form.
  const wantsNew = params.get('new') === '1';
  const formIsOpen = formOpen || wantsNew;
  const setFormIsOpen = (open: boolean) => {
    setFormOpen(open);
    if (!open && wantsNew) {
      const next = new URLSearchParams(params);
      next.delete('new');
      setParams(next, { replace: true });
    }
  };

  if (params.get('view') === 'jobs')
    return <Navigate to={`/jobs?view=applications${wantsNew ? '&new=1' : ''}`} replace />;

  const go = (next: { view?: View; goal?: string | null }) => {
    const p = new URLSearchParams();
    const v = next.view ?? view;
    if (v !== 'goals') p.set('view', v);
    if (next.goal) p.set('goal', next.goal);
    setParams(p);
  };

  const action =
    view === 'goals' && goalId ? undefined : view === 'goals' ? (
      <Button data-testid="goal-new" onClick={() => setFormOpen(true)}>
        <Plus /> New goal
      </Button>
    ) : view === 'leads' ? (
      <Button data-testid="lead-new" onClick={() => setFormOpen(true)}>
        <Plus /> Add lead
      </Button>
    ) : (
      <Button data-testid="quick-add-open" onClick={() => openQuickAdd()}>
        <Plus /> New task <span className="text-[11px] opacity-70 max-sm:hidden">⌘N</span>
      </Button>
    );

  return (
    <PageFrame title="Goals" action={action}>
      <div className="flex flex-wrap items-center gap-3">
        <div className="max-sm:w-full">
          <Segmented
            label="Goals views"
            fill
            value={view}
            onChange={(v) => {
              setFormOpen(false);
              go({ view: v });
            }}
            testId="goals-view"
            options={[
              { value: 'goals', label: 'Goals' },
              { value: 'parked', label: 'Not now', count: parked?.length },
              { value: 'leads', label: 'Leads' },
            ]}
          />
        </div>
        <Link
          to="/jobs?view=applications"
          data-testid="goals-jobs-link"
          className="flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"
        >
          Job applications → Jobs <ArrowUpRight className="size-3.5" />
        </Link>
      </div>
      {view === 'goals' ? (
        goalId ? (
          <GoalDetailView
            id={goalId}
            onBack={() => go({ goal: null })}
            onLogProgress={setLogFor}
            onEdit={setEditGoal}
          />
        ) : (
          <GoalsView
            onOpen={(id) => go({ goal: id })}
            onNew={() => setFormOpen(true)}
            onLogProgress={(id) => setLogFor(goals?.find((g) => g.id === id) ?? null)}
          />
        )
      ) : null}
      {view === 'parked' ? <ParkedView /> : null}
      {view === 'leads' ? <LeadTracker formOpen={formIsOpen} setFormOpen={setFormIsOpen} /> : null}
      {view === 'goals' ? (
        <GoalFormDialog
          open={formIsOpen || !!editGoal}
          goal={editGoal}
          onClose={() => {
            setFormIsOpen(false);
            setEditGoal(null);
          }}
        />
      ) : null}
      <LogProgressDialog goal={logFor} onClose={() => setLogFor(null)} />
    </PageFrame>
  );
}
