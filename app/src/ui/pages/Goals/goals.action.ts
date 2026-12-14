import { Briefcase, ListPlus, PauseCircle, Plus, Target, Users } from 'lucide-react';
import { defineAction } from '../../palette/define';
import { useQuickAdd } from './quickAdd/store';

export default [
  defineAction({
    id: 'tasks.quick_add',
    title: 'New task…',
    section: 'Tasks',
    icon: ListPlus,
    shortcut: '⌘N',
    keywords: ['add', 'create', 'todo'],
    order: 1,
    run: () => useQuickAdd.getState().show(),
  }),
  defineAction({
    id: 'tasks.not_now',
    title: 'Open the "Not now" list',
    section: 'Tasks',
    icon: PauseCircle,
    keywords: ['parked', 'parking lot', 'later'],
    order: 2,
    run: (c) => c.navigate('/goals?view=parked'),
  }),
  defineAction({
    id: 'goals.new',
    title: 'New goal…',
    section: 'Goals',
    icon: Target,
    keywords: ['add', 'create'],
    order: 1,
    run: (c) => c.navigate('/goals?new=1'),
  }),
  defineAction({
    id: 'trackers.jobs',
    title: 'Open job applications',
    section: 'Jobs',
    icon: Briefcase,
    keywords: ['applications', 'jobs', 'interviews', 'tracker'],
    order: 2,
    run: (c) => c.navigate('/jobs?view=applications'),
  }),
  defineAction({
    id: 'trackers.job_new',
    title: 'Log a job application…',
    section: 'Jobs',
    icon: Plus,
    keywords: ['applied', 'application', 'new'],
    order: 3,
    run: (c) => c.navigate('/jobs?view=applications&new=1'),
  }),
  defineAction({
    id: 'trackers.leads',
    title: 'Open lead tracker',
    section: 'Goals',
    icon: Users,
    keywords: ['leads', 'enrolments', 'students'],
    order: 4,
    run: (c) => c.navigate('/goals?view=leads'),
  }),
];
