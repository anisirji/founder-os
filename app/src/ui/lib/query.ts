import {
  QueryClient,
  useMutation,
  useQuery,
  type UseMutationOptions,
  type UseQueryOptions,
} from '@tanstack/react-query';
import type { CommandInput, CommandName, CommandOutput } from '@shared/commands';
import { type AniError, onEvent, run } from './ani';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 60_000, retry: false, refetchOnWindowFocus: false },
    mutations: { retry: false },
  },
});

/** Query key for a command call. All command queries start with 'cmd'. */
export const commandKey = <K extends CommandName>(name: K, input?: CommandInput<K>) =>
  ['cmd', name, input ?? {}] as const;

export interface CommandQueryOptions<K extends CommandName, T> extends Omit<
  UseQueryOptions<CommandOutput<K>, AniError, T>,
  'queryKey' | 'queryFn' | 'meta'
> {
  /**
   * Tables this query reads (e.g. ['tasks', 'projects']). The query refetches when a `db:changed`
   * event touches one of them. Omit to refetch on ANY db change (simple, slightly wasteful).
   * Use 'secrets' for queries that depend on stored secrets.
   */
  entities?: string[];
}

/** Read-only command as a TanStack query, auto-invalidated by db:changed. */
export function useCommandQuery<K extends CommandName, T = CommandOutput<K>>(
  name: K,
  input: CommandInput<K>,
  opts: CommandQueryOptions<K, T> = {},
) {
  const { entities, ...rest } = opts;
  return useQuery<CommandOutput<K>, AniError, T>({
    queryKey: commandKey(name, input),
    queryFn: () => run(name, input),
    meta: { entities },
    ...rest,
  });
}

/** Mutating command as a TanStack mutation. Invalidation happens automatically through db:changed. */
export function useCommandMutation<K extends CommandName>(
  name: K,
  opts: Omit<UseMutationOptions<CommandOutput<K>, AniError, CommandInput<K>>, 'mutationFn'> = {},
) {
  return useMutation<CommandOutput<K>, AniError, CommandInput<K>>({
    mutationFn: (input) => run(name, input),
    ...opts,
  });
}

function invalidateEntities(qc: QueryClient, touched: string[]) {
  void qc.invalidateQueries({
    predicate: (q) => {
      if (q.queryKey[0] !== 'cmd') return false;
      const entities = (q.meta as { entities?: string[] } | undefined)?.entities;
      return !entities || entities.some((e) => touched.includes(e));
    },
  });
}

/** Wire main-process events to cache invalidation. Call once at startup. */
export function bindInvalidation(qc: QueryClient): () => void {
  const offs = [
    onEvent('db:changed', (e) => invalidateEntities(qc, e.entities)),
    onEvent('secrets:changed', () => invalidateEntities(qc, ['secrets'])),
  ];
  return () => offs.forEach((off) => off());
}
