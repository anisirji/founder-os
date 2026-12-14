import { commandKey, queryClient, useCommandQuery } from '../lib/query';

/**
 * AI usage today / this month (Settings → AI, AI panel footer). `ai_usage` is written outside the command
 * bus (no db:changed), so this refetches on mount, on an interval, and after AI calls (`refreshAiUsage`).
 */
export function useAiUsage() {
  return useCommandQuery(
    'get_ai_usage',
    {},
    { entities: ['preferences'], staleTime: 0, refetchOnMount: 'always', refetchInterval: 15_000 },
  );
}

export function refreshAiUsage(): void {
  void queryClient.invalidateQueries({ queryKey: commandKey('get_ai_usage', {}) });
}
