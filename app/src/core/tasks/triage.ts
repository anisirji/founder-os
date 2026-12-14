/**
 * "New task arrives" decision hint (DECISIONS §16, origin conversation):
 *
 *   deadline or interview      → prioritise  (do it today / next)
 *   supports income or an active mission → schedule (give it a slot this week)
 *   anything else              → park ("Not now" list, reviewed on Saturday)
 *
 * Pure and deterministic; the quick-add dialog shows it as a hint, the user decides.
 */

export type TriageDecision = 'prioritise' | 'schedule' | 'park';

export interface TriageInput {
  title: string;
  dueAt?: string | null;
  projectId?: string | null;
  goalId?: string | null;
}

export interface TriageProject {
  id: string;
  name: string;
  area: 'career' | 'business';
  status: 'active' | 'queued' | 'frozen';
  archived?: boolean;
}

export interface TriageGoal {
  id: string;
  projectId: string | null;
  status: 'active' | 'done' | 'paused' | 'dropped';
}

export interface TriageContext {
  now: Date;
  projects: readonly TriageProject[];
  goals: readonly TriageGoal[];
  /** a due date within this many hours counts as a deadline (default 72) */
  deadlineHorizonHours?: number;
}

export interface TriageResult {
  decision: TriageDecision;
  reason: string;
}

const INTERVIEW = /\b(interview|recruiter|hr round|screening|offer|deadline|due|urgent|asap|client call)\b/i;
const INCOME =
  /\b(invoice|payment|paid|pay|revenue|sale|sales|client|lead|leads|enrol\w*|admission|workshop|apply|application|applications|job|jobs|salary|pricing|proposal|deal)\b/i;

export function triageTask(input: TriageInput, ctx: TriageContext): TriageResult {
  const horizon = (ctx.deadlineHorizonHours ?? 72) * 3_600_000;
  const due = input.dueAt ? Date.parse(input.dueAt) : NaN;
  if (Number.isFinite(due) && due - ctx.now.getTime() <= horizon) {
    return {
      decision: 'prioritise',
      reason:
        due <= ctx.now.getTime()
          ? 'It is overdue: do it next.'
          : 'It has a deadline within 3 days: put it first.',
    };
  }
  if (INTERVIEW.test(input.title)) {
    return { decision: 'prioritise', reason: 'Interviews and deadlines come first.' };
  }

  const goal = input.goalId ? ctx.goals.find((g) => g.id === input.goalId) : undefined;
  const projectId = input.projectId ?? goal?.projectId ?? null;
  const project = projectId ? ctx.projects.find((p) => p.id === projectId) : undefined;
  const activeProject = project && !project.archived && project.status === 'active' ? project : undefined;

  if (goal && goal.status === 'active' && (!project || activeProject)) {
    return { decision: 'schedule', reason: 'It moves an active goal: give it a slot this week.' };
  }
  if (activeProject) {
    return {
      decision: 'schedule',
      reason: `${activeProject.name} is an active mission: schedule it.`,
    };
  }
  if (INCOME.test(input.title) && (!project || project.status === 'active')) {
    return { decision: 'schedule', reason: 'It supports income: schedule it.' };
  }
  if (project && project.status !== 'active') {
    return {
      decision: 'park',
      reason: `${project.name} is ${project.status}: park it on the "Not now" list.`,
    };
  }
  return {
    decision: 'park',
    reason: 'No deadline, income or active mission: park it and review it on Saturday.',
  };
}
