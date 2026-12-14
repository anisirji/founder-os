import type { ServiceDef } from '../services';

/** Seeds / refreshes the bundled setup guide into the setup checklist at startup (see setupSeed.ts). */
// Plain object with a type-only import: importing defineService here would be circular with services.ts' glob.
export default {
  id: 'job-setup-seed',
  order: 20,
  start({ rt }) {
    void rt.bus.run('sync_job_setup_steps', {}, { actor: 'system' }).then((res) => {
      if (!res.ok) console.error('[job-setup-seed]', res.error.message);
    });
  },
} satisfies ServiceDef;
