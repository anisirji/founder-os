import type { ServiceDef } from '../services';
import { syncSearchIndex } from './searchIndex';

/** Keeps the FTS index warm: full build at launch, then incremental after each committed change. */
// Plain object with a type-only import: importing defineService here would be circular with services.ts' glob.
export default {
  id: 'search-index',
  order: 80,
  start({ rt }) {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const run = () => {
      timer = null;
      try {
        syncSearchIndex(rt.db);
      } catch (err) {
        console.error('[search-index] sync failed', err);
      }
    };
    run();
    const off = rt.events.on('db:changed', () => {
      if (!timer) timer = setTimeout(run, 500);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  },
} satisfies ServiceDef;
