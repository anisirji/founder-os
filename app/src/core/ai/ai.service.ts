import { defineService } from '../defineService';
import { initAi, resetAi } from './runtime';
import { aiTestMockFromEnv } from './testMock';

/** Starts the AI service singleton (provider, context builder, usage logging) for commands and workers. */
const service = defineService({
  id: 'ai',
  order: 5,
  start({ rt }) {
    const mock = aiTestMockFromEnv();
    initAi({
      db: rt.db,
      bus: rt.bus,
      ...(mock ? { deps: { fetch: mock.fetch, maxRetries: 0 }, fakeKeys: true } : {}),
    });
    // Optional one-line feedback after every answered check-in (DECISIONS §17; auto request → respects the
    // cap, never blocks the answer). The event belongs to the tracking domain, hence the untyped subscribe.
    const on = rt.events.on as unknown as (e: string, cb: (p: unknown) => void) => () => void;
    const off = on('checkin:answered', (p) => {
      const checkinId = (p as { checkinId?: unknown } | null)?.checkinId;
      if (typeof checkinId === 'string')
        void rt.bus.runRaw('checkin_feedback', { checkinId }, { actor: 'system' }).catch(() => {});
    });
    return () => {
      off();
      resetAi();
    };
  },
});

export default service;
