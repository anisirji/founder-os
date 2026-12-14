import { z } from 'zod';
import { definePreference } from '../preferences/define';

const hostnameRe = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;

/**
 * Web version (DECISIONS §34–35). Off by default. When on, the remote listener (the one the Cloudflare tunnel
 * forwards to, `mcp.remote`) also serves the React UI at `/`, the command API at `/api/*` and passkey sign-in at
 * `/auth/*`. `localPort` (null = off) additionally serves it on 127.0.0.1 for a browser on this Mac.
 *
 * `access`: Cloudflare Access (lock 1). When both team domain and AUD are set, every UI/API/auth request through the
 * tunnel must carry a valid `Cf-Access-Jwt-Assertion` for `ownerEmail`.
 */
export const webPref = definePreference({
  key: 'web',
  description: 'Web version of Founder OS (served through the remote tunnel; off by default).',
  schema: z.object({
    enabled: z.boolean(),
    /** public hostname of the web UI (= the passkey RP ID), e.g. os.example.com; null = the tunnel's hostname */
    hostname: z.string().regex(hostnameRe, 'A hostname like os.example.com').nullable(),
    /** extra 127.0.0.1 listener for a browser on this Mac (null = off) */
    localPort: z.number().int().min(1024).max(65535).nullable(),
    /** the owner's email (Cloudflare Access identity) */
    ownerEmail: z.string().email().nullable(),
    access: z.object({
      /** Zero Trust team domain, e.g. "myteam" or "myteam.cloudflareaccess.com" */
      teamDomain: z.string().max(200).nullable(),
      /** Access application audience (AUD) tag */
      aud: z.string().max(200).nullable(),
    }),
  }),
  default: {
    enabled: false,
    hostname: null,
    localPort: null,
    ownerEmail: null,
    access: { teamDomain: null, aud: null },
  },
});

export type WebPref = z.output<typeof webPref.schema>;

declare module '@shared/preferences' {
  interface PreferenceMap {
    web: z.output<typeof webPref.schema>;
  }
}
