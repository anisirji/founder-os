import { DEFAULT_PROJECTS } from '@ui/lib/projects';
import type {
  ActivityRowVM,
  ChatMessageVM,
  CheckInVM,
  DayStatsVM,
  ExtractionVM,
  GoalMilestoneVM,
  GoalProgressEntryVM,
  GoalVM,
  InboxItemVM,
  NextItemVM,
  NowTaskVM,
  OutcomeVM,
  PaletteItem,
  PlanBlockVM,
  ProposalPreviewVM,
  RecordedSegmentVM,
  ScheduleProposalVM,
  TaskOption,
  WeeklyEffortVM,
} from '@ui/types';

export const projects = DEFAULT_PROJECTS;

/** Fixed "now" so screenshots are deterministic: Monday 14 Dec 2026, 11:20 local. */
export const TODAY = '2026-12-14';
export const NOW = `${TODAY}T11:20:00`;

const at = (day: string, hm: string) => `${day}T${hm}:00`;
const D = (offset: number) => {
  const d = new Date(2026, 11, 14 + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const nowTask: NowTaskVM = {
  taskId: 't1',
  title: 'Interview preparation',
  projectId: 'career',
  goalTitle: 'Job goal',
  doneWhen: '2 mock answers recorded',
  estimateMin: 60,
  elapsedSec: 35 * 60 + 12,
  state: 'running',
};

export const nextItem: NextItemVM = {
  id: 'b3',
  startLabel: '11:00',
  title: 'Recruiter follow-ups',
  projectId: 'career',
  durationMin: 30,
  reason: 'Two recruiters replied yesterday; answering today keeps both processes warm.',
};

export const checkIn: CheckInVM = {
  id: 'c1',
  dueLabel: '11:00',
  periodStart: at(TODAY, '10:00'),
  periodEnd: at(TODAY, '11:00'),
  planned: { title: 'Interview prep', projectId: 'career' },
  recordedMin: 35,
  untrackedMin: 25,
};

export const outcomes: OutcomeVM[] = [
  { id: 'o1', title: 'Fix Learning driver login', projectId: 'learning', done: false },
  { id: 'o2', title: 'Send 5 job applications', projectId: 'career', done: true },
  { id: 'o3', title: 'Ship Client work onboarding copy', projectId: 'client', done: false },
];

export const stats: DayStatsVM = { planMatch: 0.83, coverage: 0.75, careerShare: 0.62, untrackedMin: 25 };

export const tasks: TaskOption[] = [
  { id: 't1', title: 'Interview preparation', projectId: 'career' },
  { id: 't2', title: 'Recruiter follow-ups', projectId: 'career' },
  { id: 't3', title: 'Fix Learning driver login', projectId: 'learning' },
  { id: 't4', title: 'Onboarding copy', projectId: 'client' },
  { id: 't5', title: 'Lesson plan: week 3', projectId: 'side' },
  { id: 't6', title: 'Landing page hero', projectId: 'personal' },
];

/* ------------------------------------------------------------------ Timeline */

function weekPlan(): PlanBlockVM[] {
  const out: PlanBlockVM[] = [];
  for (let i = 0; i < 6; i++) {
    const d = D(i);
    out.push(
      {
        id: `p${i}-1`,
        title: 'Standup — Side project',
        projectId: 'side',
        start: at(d, '09:00'),
        end: at(d, '09:30'),
        kind: 'meeting',
        protected: true,
        calendarSource: 'google',
      },
      {
        id: `p${i}-2`,
        title: i === 0 ? 'Interview prep' : 'Applications',
        projectId: 'career',
        start: at(d, '10:00'),
        end: at(d, '11:00'),
        kind: i === 0 ? 'fixed' : 'flexible',
      },
      {
        id: `p${i}-3`,
        title: 'Recruiter follow-ups',
        projectId: 'career',
        start: at(d, '11:00'),
        end: at(d, '11:30'),
        kind: 'flexible',
      },
      {
        id: `p${i}-4`,
        title: 'Lunch',
        projectId: null,
        start: at(d, '13:00'),
        end: at(d, '13:45'),
        kind: 'break',
      },
      {
        id: `p${i}-5`,
        title: i % 2 ? 'Personal — landing' : 'Learning driver login',
        projectId: i % 2 ? 'personal' : 'learning',
        start: at(d, '14:00'),
        end: at(d, '15:30'),
        kind: 'flexible',
      },
      {
        id: `p${i}-6`,
        title: 'Client work sprint',
        projectId: 'client',
        start: at(d, '16:00'),
        end: at(d, '17:30'),
        kind: 'flexible',
      },
    );
  }
  return out;
}

export const planBlocks: PlanBlockVM[] = weekPlan();

export const recorded: RecordedSegmentVM[] = [
  // today (until 11:20)
  {
    id: 'r0-1',
    label: 'Standup',
    projectId: 'side',
    start: at(TODAY, '09:00'),
    end: at(TODAY, '09:35'),
    source: 'confirmed',
  },
  {
    id: 'r0-2',
    label: 'Email triage',
    projectId: 'personal',
    start: at(TODAY, '09:35'),
    end: at(TODAY, '10:00'),
    source: 'suggested',
  },
  {
    id: 'r0-3',
    label: 'Interview prep',
    projectId: 'career',
    start: at(TODAY, '10:00'),
    end: at(TODAY, '10:35'),
    source: 'timer',
  },
  {
    id: 'r0-4',
    label: 'Unknown',
    projectId: null,
    start: at(TODAY, '10:35'),
    end: at(TODAY, '11:00'),
    source: 'unknown',
  },
  {
    id: 'r0-5',
    label: 'Interview prep',
    projectId: 'career',
    start: at(TODAY, '11:00'),
    end: at(TODAY, '11:20'),
    source: 'timer',
  },
  // past days (previous week for month view)
  ...[-7, -6, -5, -4, -3, -2].flatMap((o) => {
    const d = D(o);
    return [
      {
        id: `r${o}-1`,
        label: 'Standup',
        projectId: 'side',
        start: at(d, '09:00'),
        end: at(d, '09:30'),
        source: 'confirmed' as const,
      },
      {
        id: `r${o}-2`,
        label: 'Applications',
        projectId: 'career',
        start: at(d, '10:00'),
        end: at(d, '11:40'),
        source: 'timer' as const,
      },
      {
        id: `r${o}-3`,
        label: 'Learning bug bash',
        projectId: 'learning',
        start: at(d, '14:10'),
        end: at(d, '15:30'),
        source: 'confirmed' as const,
      },
      {
        id: `r${o}-4`,
        label: 'Unknown',
        projectId: null,
        start: at(d, '15:30'),
        end: at(d, '16:00'),
        source: 'unknown' as const,
      },
      {
        id: `r${o}-5`,
        label: 'Client work sprint',
        projectId: 'client',
        start: at(d, '16:00'),
        end: at(d, '17:00'),
        source: o % 2 ? ('suggested' as const) : ('confirmed' as const),
      },
    ];
  }),
];

export const pastPlan: PlanBlockVM[] = [-7, -6, -5, -4, -3, -2].flatMap((o) => {
  const d = D(o);
  return [
    {
      id: `pp${o}-1`,
      title: 'Standup',
      projectId: 'side',
      start: at(d, '09:00'),
      end: at(d, '09:30'),
      kind: 'meeting' as const,
    },
    {
      id: `pp${o}-2`,
      title: 'Applications',
      projectId: 'career',
      start: at(d, '10:00'),
      end: at(d, '12:00'),
      kind: 'flexible' as const,
    },
    {
      id: `pp${o}-3`,
      title: 'Learning',
      projectId: 'learning',
      start: at(d, '14:00'),
      end: at(d, '15:30'),
      kind: 'flexible' as const,
    },
    {
      id: `pp${o}-4`,
      title: 'Client work',
      projectId: 'client',
      start: at(d, '16:00'),
      end: at(d, '17:30'),
      kind: 'flexible' as const,
    },
  ];
});

export const superseded: PlanBlockVM[] = [
  {
    id: 's1',
    title: 'Client work sprint',
    projectId: 'client',
    start: at(TODAY, '10:00'),
    end: at(TODAY, '11:30'),
    kind: 'flexible',
  },
  {
    id: 's2',
    title: 'Learning driver login',
    projectId: 'learning',
    start: at(TODAY, '12:00'),
    end: at(TODAY, '13:00'),
    kind: 'flexible',
  },
];

export const proposal: ScheduleProposalVM = {
  id: 'prop1',
  summary: 'Move Client work after the interview and add 45m prep',
  blocks: [
    {
      id: 'g1',
      title: 'Interview prep (extra)',
      projectId: 'career',
      start: at(TODAY, '12:00'),
      end: at(TODAY, '12:45'),
      kind: 'flexible',
      change: 'add',
    },
    {
      id: 'g2',
      title: 'Client work sprint',
      projectId: 'client',
      start: at(TODAY, '17:30'),
      end: at(TODAY, '19:00'),
      kind: 'flexible',
      change: 'move',
      replacesId: 'p0-6',
    },
    {
      id: 'g3',
      title: 'Learning driver login',
      projectId: 'learning',
      start: at(TODAY, '14:30'),
      end: at(TODAY, '16:00'),
      kind: 'flexible',
      change: 'move',
      replacesId: 'p0-5',
    },
  ],
};

/* ------------------------------------------------------------------ Inbox */

export const inboxItems: InboxItemVM[] = [
  {
    id: 'i1',
    kind: 'audio',
    preview: 'Voice dump — “okay so tomorrow I need to fix the Learning login thing…”',
    createdLabel: '9:12',
    status: 'ready',
    extractionCount: 4,
    durationSec: 74,
  },
  {
    id: 'i2',
    kind: 'image',
    preview: 'Screenshot 2026-12-14 at 08.55.png',
    createdLabel: '8:56',
    status: 'processing',
  },
  {
    id: 'i3',
    kind: 'text',
    preview: 'Call Priya re: Side project batch timings, maybe move to Sat 4pm',
    createdLabel: '8:40',
    status: 'new',
  },
  {
    id: 'i4',
    kind: 'audio',
    preview: 'Voice note 0:41',
    createdLabel: 'Yesterday',
    status: 'needs_key',
    error: 'Transcription needs an OpenAI key. Add one in Settings → AI, then retry.',
  },
  {
    id: 'i5',
    kind: 'file',
    preview: 'client-feedback.pdf',
    createdLabel: 'Yesterday',
    status: 'failed',
    error: 'The AI request timed out. Your file is safe.',
  },
  {
    id: 'i6',
    kind: 'text',
    preview: 'Personal: try warmer hero colours, no blue',
    createdLabel: 'Sat',
    status: 'done',
    extractionCount: 1,
  },
];

export const extractions: ExtractionVM[] = [
  {
    id: 'e1',
    type: 'task',
    title: 'Fix Learning driver login',
    projectId: 'learning',
    status: 'proposed',
    fields: [
      { label: 'Estimate', value: '90m' },
      { label: 'Due', value: 'Tue 15 Dec, 18:00' },
      { label: 'Done when', value: 'Drivers can log in with OTP' },
    ],
  },
  {
    id: 'e2',
    type: 'goal',
    title: 'Enrol 60 Side project students',
    projectId: 'side',
    status: 'proposed',
    fields: [
      { label: 'Target', value: '60 students' },
      { label: 'Deadline', value: '31 Mar 2027' },
    ],
  },
  {
    id: 'e3',
    type: 'event',
    title: 'Mock interview with Rahul',
    projectId: 'career',
    status: 'accepted',
    createdEntityLabel: 'Block · Wed 11:00',
    fields: [{ label: 'When', value: 'Wed 16 Dec, 11:00–12:00' }],
  },
  {
    id: 'e4',
    type: 'update',
    title: 'Client work: 12 new sign-ups',
    projectId: 'client',
    status: 'rejected',
    fields: [
      { label: 'Goal', value: 'Client work 500 users' },
      { label: 'Δ', value: '+12' },
    ],
  },
];

/* ------------------------------------------------------------------ Goals */

export const goals: GoalVM[] = [
  {
    id: 'g-job',
    title: 'Land a product role by March',
    projectId: 'career',
    kind: 'binary',
    status: 'active',
    outcomeDefinition: 'Signed offer letter',
    done: false,
    deadlineLabel: '31 Mar',
    indicators: [
      { id: 'ind1', name: 'Applications', thisWeek: 4, weeklyTarget: 10 },
      { id: 'ind2', name: 'Mock interviews', thisWeek: 2, weeklyTarget: 2 },
    ],
    effortMin: 9 * 60 + 20,
    weeklyCommitMin: 15 * 60,
    openTasks: [
      { id: 't1', title: 'Interview preparation', estimateMin: 60 },
      { id: 't2', title: 'Recruiter follow-ups', estimateMin: 30 },
      { id: 't7', title: 'Portfolio case study #2', estimateMin: 180 },
    ],
  },
  {
    id: 'g-side',
    title: 'Enrol 60 Side project students',
    projectId: 'side',
    kind: 'numeric',
    status: 'active',
    currentValue: 38,
    targetValue: 60,
    unit: 'students',
    deadlineLabel: '31 Mar',
    indicators: [],
    effortMin: 3 * 60 + 10,
    weeklyCommitMin: 4 * 60,
    openTasks: [{ id: 't8', title: 'Call Priya re: batch timings', estimateMin: 20 }],
  },
  {
    id: 'g-learning',
    title: 'Learning v2 live for drivers',
    projectId: 'learning',
    kind: 'binary',
    status: 'active',
    done: false,
    deadlineLabel: '15 Jan',
    indicators: [{ id: 'ind3', name: 'Blocking bugs closed', thisWeek: 3, weeklyTarget: 5 }],
    effortMin: 5 * 60 + 45,
    weeklyCommitMin: 5 * 60,
    openTasks: [{ id: 't3', title: 'Fix Learning driver login', estimateMin: 90 }],
  },
];

export const goalProgress: GoalProgressEntryVM[] = [
  {
    id: 'gp1',
    dateLabel: 'Fri 11 Dec',
    delta: 4,
    note: 'Weekend batch filled',
    evidenceLabel: 'Inbox · screenshot',
  },
  {
    id: 'gp2',
    dateLabel: 'Tue 8 Dec',
    delta: 6,
    note: 'School partnership',
    evidenceLabel: 'Task · Call principal',
  },
  { id: 'gp3', dateLabel: 'Mon 30 Nov', delta: 3 },
];
export const milestones: GoalMilestoneVM[] = [
  { id: 'm1', title: '20 students (pilot batch)', done: true, dueLabel: 'Nov' },
  { id: 'm2', title: '40 students', done: false, dueLabel: 'Jan' },
  { id: 'm3', title: '60 students', done: false, dueLabel: 'Mar' },
];
export const weeklyEffort: WeeklyEffortVM[] = [
  { weekLabel: '16 Nov', minutes: 120 },
  { weekLabel: '23 Nov', minutes: 260 },
  { weekLabel: '30 Nov', minutes: 210 },
  { weekLabel: '7 Dec', minutes: 300 },
  { weekLabel: '14 Dec', minutes: 190 },
];
export const relatedActivity: ActivityRowVM[] = [
  {
    id: 'ra1',
    whenLabel: 'Today 09:00',
    label: 'Standup',
    minutes: 35,
    source: 'confirmed',
    projectId: 'side',
  },
  {
    id: 'ra2',
    whenLabel: 'Fri 15:00',
    label: 'Parent call follow-ups',
    minutes: 50,
    source: 'timer',
    projectId: 'side',
  },
  {
    id: 'ra3',
    whenLabel: 'Thu 17:10',
    label: 'Brochure edits',
    minutes: 25,
    source: 'suggested',
    projectId: 'side',
  },
];

/* ------------------------------------------------------------------ Palette & AI */

export const paletteItems: PaletteItem[] = [
  {
    id: 'start-next',
    group: 'Suggested',
    label: 'Start “Recruiter follow-ups”',
    hint: 'Next at 11:00',
    icon: 'start',
  },
  { id: 'plan-tomorrow', group: 'Suggested', label: 'Plan tomorrow', icon: 'plan', keywords: ['schedule'] },
  { id: 'new-task', group: 'Actions', label: 'New task', shortcut: ['⌘', 'N'], icon: 'task' },
  {
    id: 'capture',
    group: 'Actions',
    label: 'Capture to inbox',
    shortcut: ['⌥', '⇧', 'Space'],
    icon: 'inbox',
  },
  { id: 'undo', group: 'Actions', label: 'Undo last change', shortcut: ['⌘', 'Z'], icon: 'undo' },
  { id: 'go-timeline', group: 'Go to', label: 'Timeline', icon: 'timeline' },
  { id: 'go-goals', group: 'Go to', label: 'Goals', icon: 'goal' },
  { id: 'go-settings', group: 'Go to', label: 'Settings', shortcut: ['⌘', ','], icon: 'settings' },
];

export const proposalPreview: ProposalPreviewVM = {
  id: 'pp1',
  title: 'Reorganise today',
  status: 'pending',
  changes: [
    {
      id: 'd1',
      op: 'move',
      title: 'Client work sprint',
      projectId: 'client',
      before: '16:00–17:30',
      after: '17:30–19:00',
    },
    { id: 'd2', op: 'add', title: 'Interview prep (extra)', projectId: 'career', after: '12:00–12:45' },
    {
      id: 'd3',
      op: 'move',
      title: 'Learning driver login',
      projectId: 'learning',
      before: '12:00–13:00',
      after: '14:00–15:30',
    },
    { id: 'd4', op: 'remove', title: 'Inbox zero', projectId: 'personal', before: '17:30–18:00' },
    {
      id: 'd5',
      op: 'update',
      title: 'Interview prep',
      projectId: 'career',
      before: '10:00–11:00',
      after: '10:00–11:00',
      locked: true,
    },
  ],
};

export const chat: ChatMessageVM[] = [
  { id: 'm1', role: 'user', text: 'Move Client work after my interview, give me 45 min prep.' },
  {
    id: 'm2',
    role: 'assistant',
    text: 'Your interview block at 10:00 is fixed, so I left it alone. Here is a plan that keeps 60/40 for the week:',
    proposal: proposalPreview,
  },
  { id: 'm3', role: 'user', text: 'Also add a task to call Priya about Side project batch timings, 20 min.' },
  {
    id: 'm4',
    role: 'assistant',
    text: 'Done. I added it to Side project and linked it to “Enrol 60 students”.',
    toolResults: [
      {
        id: 'tr1',
        label: 'Created task · Call Priya re: batch timings (20m)',
        status: 'done',
        undoable: true,
      },
      { id: 'tr2', label: 'Linked to goal · Enrol 60 Side project students', status: 'done', undoable: true },
    ],
    refs: [{ id: 'g-side', label: 'Goal: Enrol 60 students' }],
  },
];

/** A tiny synthetic WAV so the WaveSurfer player has something to decode offline. */
export function makeDemoWavUrl(seconds = 6): string {
  const rate = 8000;
  const n = rate * seconds;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const w = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, 'data');
  v.setUint32(40, n * 2, true);
  let seed = 7;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const env =
      Math.abs(Math.sin(t * 1.7)) *
      (0.35 + 0.65 * Math.abs(Math.sin(t * 5.3))) *
      (Math.sin(t * 0.9) > -0.6 ? 1 : 0.1);
    seed = (seed * 16807) % 2147483647;
    const noise = (seed / 2147483647 - 0.5) * 0.6;
    const s = (Math.sin(2 * Math.PI * 180 * t) * 0.5 + noise) * env;
    v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x5fff, true);
  }
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

/** SVG data URL standing in for a pasted screenshot. */
export const demoScreenshot =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400">
<rect width="640" height="400" fill="#1d1f24"/><rect x="0" y="0" width="640" height="36" fill="#26282e"/>
<circle cx="20" cy="18" r="6" fill="#ff5f57"/><circle cx="40" cy="18" r="6" fill="#febc2e"/><circle cx="60" cy="18" r="6" fill="#28c840"/>
<text x="32" y="80" fill="#e8e8ec" font-family="-apple-system,Helvetica" font-size="20" font-weight="600">WhatsApp — Priya (Side project)</text>
<rect x="32" y="104" width="400" height="56" rx="12" fill="#2f3138"/><text x="48" y="138" fill="#d6d6dc" font-family="-apple-system,Helvetica" font-size="15">Can we move the Sat batch to 4pm?</text>
<rect x="208" y="176" width="400" height="56" rx="12" fill="#3b5d4a"/><text x="224" y="210" fill="#eef" font-family="-apple-system,Helvetica" font-size="15">Yes, let me check and confirm by Tue</text>
<rect x="32" y="248" width="360" height="56" rx="12" fill="#2f3138"/><text x="48" y="282" fill="#d6d6dc" font-family="-apple-system,Helvetica" font-size="15">Also 6 new parents asked for demo</text>
</svg>`);
