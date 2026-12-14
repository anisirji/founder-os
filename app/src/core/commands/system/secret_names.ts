import { z } from 'zod';

/** Secret names: lowercase dotted, e.g. "anthropic.api_key", "openai.api_key", "google.client_secret". */
export const secretName = z
  .string()
  .regex(/^[a-z0-9][a-z0-9._-]{0,63}$/, 'Secret names are lowercase letters, digits, dot, dash, underscore');
