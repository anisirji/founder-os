import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { CommandResult } from '@shared/result';
import { useCommandMutation, useCommandQuery } from '../lib/query';
import { useProjects } from './projects';
import { toProjectRef } from '../lib/projectRefs';
import { usePreference } from './preferences';

/** Tables whose changes affect the timer, Today and check-in views. */
export const TRACKING_ENTITIES = [
  'sessions',
  'activity_intervals',
  'checkins',
  'plan_blocks',
  'tasks',
  'projects',
];

export function useCurrentSession() {
  return useCommandQuery('get_current_session', {}, { entities: TRACKING_ENTITIES, refetchInterval: 30_000 });
}

export function useToday() {
  return useCommandQuery('get_today', {}, { entities: TRACKING_ENTITIES, refetchInterval: 60_000 });
}

export const useStartSession = () => useCommandMutation('start_session');
export const usePauseSession = () => useCommandMutation('pause_session');
export const useResumeSession = () => useCommandMutation('resume_session');
export const useStopSession = () => useCommandMutation('stop_session');
export const useSwitchTask = () => useCommandMutation('switch_task');

/** Elapsed seconds that keep ticking locally between refetches (server value + local delta while running). */
export function useLiveElapsed(base: { elapsedSec: number; state: string } | null | undefined): number {
  const [tick, setTick] = useState<{ base: unknown; sec: number }>({ base: null, sec: 0 });
  useEffect(() => {
    if (!base || base.state !== 'running') return;
    const started = Date.now();
    const t = setInterval(() => setTick({ base, sec: Math.floor((Date.now() - started) / 1000) }), 1000);
    return () => clearInterval(t);
  }, [base]);
  if (!base) return 0;
  return base.elapsedSec + (base.state === 'running' && tick.base === base ? tick.sec : 0);
}

/**
 * Calls a command that may live on another domain's branch (A1 `get_next_action`, A2 `snooze_block`,
 * D `get_time_report`, C `interpret_checkin` …). Never throws; `unknown_command` means "not available yet".
 */
export function runOptional(name: string, input: unknown): Promise<CommandResult<unknown>> {
  return window.ani.run(name, input);
}

/** Read-only optional command as a query (null data when the command is missing or fails). */
export function useOptionalQuery<T>(
  name: string,
  input: unknown,
  opts: { entities?: string[]; enabled?: boolean; refetchInterval?: number } = {},
) {
  return useQuery<T | null>({
    queryKey: ['cmd', name, input ?? {}],
    queryFn: async () => {
      const res = await runOptional(name, input);
      return res.ok ? (res.data as T) : null;
    },
    meta: { entities: opts.entities },
    enabled: opts.enabled ?? true,
    ...(opts.refetchInterval ? { refetchInterval: opts.refetchInterval } : {}),
  });
}

export function useProjectRefs() {
  const q = useProjects();
  return useMemo(() => (q.data ?? []).map(toProjectRef), [q.data]);
}

/** "14:05" in the work.timezone preference. */
export function useTimeFormat(): (iso: string) => string {
  const tz = usePreference('work.timezone');
  return useMemo(() => {
    const fmt = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      ...(tz ? { timeZone: tz } : {}),
    });
    return (iso: string) => fmt.format(new Date(iso));
  }, [tz]);
}

export interface TaskOptionLite {
  id: string;
  title: string;
  projectId: string | null;
}

/** Open (todo + doing) tasks for the Switch picker via the tasks domain's `list_tasks`. */
export function useOpenTasks(enabled = true) {
  return useCommandQuery('list_tasks', { status: 'open' }, { entities: ['tasks'], enabled });
}

export function toTaskOptions(data: unknown): TaskOptionLite[] {
  const list = Array.isArray(data)
    ? data
    : data && typeof data === 'object' && Array.isArray((data as { tasks?: unknown }).tasks)
      ? (data as { tasks: unknown[] }).tasks
      : [];
  return list
    .filter((t): t is Record<string, unknown> => !!t && typeof t === 'object')
    .filter((t) => typeof t.id === 'string' && typeof t.title === 'string')
    .filter((t) => !t.status || t.status === 'todo' || t.status === 'doing')
    .map((t) => ({
      id: t.id as string,
      title: t.title as string,
      projectId:
        (t.projectId as string | null | undefined) ?? (t.project_id as string | null | undefined) ?? null,
    }));
}
