import { z } from 'zod';
import { defineCommand } from '../../bus/types';

const SETTINGS_SECTIONS = [
  'working-hours',
  'checkin-cadence',
  'projects',
  'ai',
  'google-calendar',
  'mcp',
  'import-export',
  'backups',
  'hotkeys',
  'appearance',
  'startup',
] as const;
const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

/**
 * Client-side UI tool (DECISIONS §24): the model asks the app to open a page. Nothing is written; the Home
 * chat / AI panel performs the navigation when the turn comes back and shows an "Open" card.
 */
const command = defineCommand({
  name: 'navigate',
  description:
    'Open a page in the app for the user: home, inbox (optionally one item), timeline (day/week/month at a date), review (day/week starting at a date), goals (a goal, or the parked/leads view), jobs (Jobs Today, the applications list, one application, or Profile & Rules) or a Settings section.',
  input: z.object({
    page: z.enum(['home', 'inbox', 'timeline', 'review', 'goals', 'jobs', 'settings']),
    goalId: z.string().optional().describe('goals: open this goal'),
    goalsView: z.enum(['goals', 'parked', 'jobs', 'leads']).optional().describe('goals: which list'),
    inboxItemId: z.string().optional().describe('inbox: open this item'),
    jobsView: z
      .enum(['today', 'applications', 'profile'])
      .optional()
      .describe('jobs: Jobs Today, Applications or Profile & Rules'),
    applicationId: z.string().optional().describe('jobs: open this application (everything that happened)'),
    timelineView: z.enum(['day', 'week', 'month']).optional().describe('timeline: view'),
    date: localDate.optional().describe('timeline / review: local date (YYYY-MM-DD)'),
    period: z.enum(['day', 'week']).optional().describe('review: day or week'),
    section: z.enum(SETTINGS_SECTIONS).optional().describe('settings: section to scroll to'),
  }),
  output: z.object({ path: z.string(), label: z.string() }),
  mutates: false,
  exposeToAi: true,
  exposeToMcp: false,
  run(_ctx, i) {
    const qs = (o: Record<string, string | undefined>) => {
      const p = new URLSearchParams();
      for (const [k, v] of Object.entries(o)) if (v) p.set(k, v);
      const s = p.toString();
      return s ? `?${s}` : '';
    };
    switch (i.page) {
      case 'home':
        return { path: '/', label: 'Open Home' };
      case 'inbox':
        return {
          path: `/inbox${qs({ item: i.inboxItemId })}`,
          label: i.inboxItemId ? 'Open Inbox item' : 'Open Inbox',
        };
      case 'timeline':
        return {
          path: `/timeline${qs({ view: i.timelineView ?? (i.date ? 'day' : undefined), date: i.date })}`,
          label: `Open Timeline${i.date ? ` · ${i.date}` : ''}`,
        };
      case 'review':
        return {
          path: `/timeline/review${qs({ period: i.period ?? 'week', start: i.date })}`,
          label: `Open ${i.period === 'day' ? 'daily' : 'weekly'} review`,
        };
      case 'jobs':
        if (i.applicationId)
          return { path: `/jobs${qs({ app: i.applicationId })}`, label: 'Open application' };
        return {
          path: `/jobs${qs({ view: i.jobsView && i.jobsView !== 'today' ? i.jobsView : undefined })}`,
          label:
            i.jobsView === 'applications'
              ? 'Open applications'
              : i.jobsView === 'profile'
                ? 'Open Profile & Rules'
                : 'Open Jobs Today',
        };
      case 'goals':
        if (i.goalsView === 'jobs') return { path: '/jobs?view=applications', label: 'Open applications' };
        return {
          path: `/goals${qs({ view: i.goalsView, goal: i.goalId })}`,
          label: i.goalId
            ? 'Open goal'
            : `Open ${i.goalsView && i.goalsView !== 'goals' ? i.goalsView : 'Goals'}`,
        };
      case 'settings':
        return {
          path: `/settings${qs({ section: i.section })}`,
          label: `Open Settings${i.section ? ` → ${i.section}` : ''}`,
        };
    }
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    navigate: typeof command;
  }
}
