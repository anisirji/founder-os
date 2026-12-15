import { cn } from '../../../lib/utils';
import { useJobSetupSteps, useProfileQuestions } from '../../../hooks/jobs';
import { Accounts } from './Accounts';
import { Answers } from './Answers';
import { ProfileEditor } from './ProfileEditor';
import { Rules } from './Rules';
import { SetupSteps } from './SetupSteps';

export const PROFILE_TABS = [
  { id: 'profile', label: 'Verified profile' },
  { id: 'answers', label: 'Questions & answers' },
  { id: 'preferences', label: 'Search preferences' },
  { id: 'permissions', label: 'Permissions' },
  { id: 'accounts', label: 'Accounts' },
  { id: 'setup', label: 'Setup steps' },
] as const;
export type ProfileTab = (typeof PROFILE_TABS)[number]['id'];

/** Profile & Rules (brief §7): verified facts, answer bank, preferences, permissions, connections, setup. */
export function ProfileRules({ tab, onTab }: { tab: ProfileTab; onTab: (t: ProfileTab) => void }) {
  const questions = useProfileQuestions();
  const setup = useJobSetupSteps();
  const badge = (id: ProfileTab) =>
    id === 'answers'
      ? questions.data?.length || null
      : id === 'setup' && setup.data
        ? `${setup.data.done}/${setup.data.total}`
        : null;
  return (
    <div
      className="grid grid-cols-1 gap-4 sm:grid-cols-[12rem_minmax(0,1fr)] sm:gap-6"
      data-testid="jobs-profile"
    >
      {/* Phones: the section list wraps as chips above the content instead of a side column. */}
      <nav className="flex flex-wrap gap-1.5 sm:flex-col sm:gap-0.5" aria-label="Profile & Rules">
        {PROFILE_TABS.map((t) => {
          const b = badge(t.id);
          return (
            <button
              key={t.id}
              type="button"
              data-testid={`profile-tab-${t.id}`}
              aria-current={tab === t.id ? 'page' : undefined}
              onClick={() => onTab(t.id)}
              className={cn(
                'flex items-center justify-between rounded-md px-2.5 py-1.5 text-left text-[13px] text-muted-foreground hover:bg-surface-2 hover:text-foreground',
                'max-sm:gap-1.5 max-sm:rounded-full max-sm:border max-sm:bg-surface max-sm:px-3 max-sm:py-1.5',
                tab === t.id && 'bg-secondary text-foreground max-sm:border-ring/50 max-sm:bg-secondary',
              )}
            >
              {t.label}
              {b ? <span className="tabular text-[11px] text-faint-foreground">{b}</span> : null}
            </button>
          );
        })}
      </nav>
      <div className="min-w-0">
        {tab === 'profile' ? <ProfileEditor /> : null}
        {tab === 'answers' ? <Answers /> : null}
        {tab === 'preferences' ? <Rules show="preferences" /> : null}
        {tab === 'permissions' ? <Rules show="permissions" /> : null}
        {tab === 'accounts' ? <Accounts /> : null}
        {tab === 'setup' ? <SetupSteps /> : null}
      </div>
    </div>
  );
}
