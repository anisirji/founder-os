import { useCommandQuery } from '../lib/query';

/** One chat thread (refetches on any DB change: card states follow undo/apply elsewhere). */
export function useChatThread(id: string | null) {
  return useCommandQuery('chat_get_thread', { id: id ?? '' }, { enabled: !!id, staleTime: 0 });
}

export function useChatThreads(query?: string) {
  return useCommandQuery('chat_list_threads', query ? { query, limit: 50 } : { limit: 50 }, {
    entities: ['ai_threads', 'ai_messages'],
  });
}
