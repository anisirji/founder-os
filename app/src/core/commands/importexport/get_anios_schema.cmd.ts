import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { getConnectPorts } from '../../importexport/runtimePort';
import { jsonSchemaText } from '../../importexport';

/** The published `.anios.json` v1.0 JSON Schema (Settings → Import/Export → Copy schema; `copy` puts it on the clipboard). */
const command = defineCommand({
  name: 'get_anios_schema',
  description: 'Return the .anios.json JSON Schema text so any AI can generate valid import files.',
  input: z.object({ copy: z.boolean().default(false) }),
  output: z.object({ text: z.string(), copied: z.boolean() }),
  mutates: false,
  exposeToAi: true,
  run(_ctx, input) {
    const text = jsonSchemaText();
    const copy = input.copy ? getConnectPorts().copyText : undefined;
    copy?.(text);
    return { text, copied: !!copy };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_anios_schema: typeof command;
  }
}
