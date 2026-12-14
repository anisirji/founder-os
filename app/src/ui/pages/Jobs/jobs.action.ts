import { Briefcase, ShieldCheck } from 'lucide-react';
import { defineAction } from '../../palette/define';

export default [
  defineAction({
    id: 'jobs.today',
    title: 'Jobs Today',
    section: 'Jobs',
    icon: Briefcase,
    keywords: ['job search', 'needs you', 'replies', 'continue'],
    order: 1,
    run: (ctx) => ctx.navigate('/jobs'),
  }),
  defineAction({
    id: 'jobs.profile',
    title: 'Job profile & rules',
    section: 'Jobs',
    icon: ShieldCheck,
    keywords: ['permissions', 'preferences', 'answers', 'setup', 'codex', 'chatgpt'],
    run: (ctx) => ctx.navigate('/jobs?view=profile'),
  }),
];
