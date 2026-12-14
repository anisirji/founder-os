/**
 * founder-os-mcp — stdio MCP shim for Founder OS. Bundled to dist/founder-os-mcp.cjs.
 *
 * Env / args:
 *   ANI_OS_MCP_URL         (or --url)         default http://127.0.0.1:${ANI_OS_MCP_PORT ?? 7457}/mcp
 *   ANI_OS_MCP_TOKEN                          the bearer token, or
 *   ANI_OS_MCP_TOKEN_FILE  (or --token-file)  a file holding it (re-read on every request)
 * Each ANI_OS_MCP_* variable can also be spelled FOUNDER_OS_MCP_* (same meaning; the ANI_OS_ name wins if both
 * are set). The ANI_OS_ names stay the documented ones so existing client configs keep working.
 */
import { readTokenFileSync } from '../token.js';
import { runShim } from './proxy.js';

function arg(name: string): string | undefined {
  const argv = process.argv.slice(2);
  const i = argv.indexOf(name);
  if (i >= 0) return argv[i + 1];
  const eq = argv.find((a) => a.startsWith(`${name}=`));
  return eq?.slice(name.length + 1);
}

/** ANI_OS_MCP_<name>, or its FOUNDER_OS_MCP_<name> alias. */
function env(name: string): string | undefined {
  return process.env[`ANI_OS_MCP_${name}`] ?? process.env[`FOUNDER_OS_MCP_${name}`];
}

function fail(message: string): never {
  process.stderr.write(`[founder-os-mcp] ${message}\n`);
  process.exit(2);
}

async function main(): Promise<void> {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    process.stderr.write(
      'founder-os-mcp: stdio MCP bridge to the Founder OS app.\n' +
        'Set ANI_OS_MCP_TOKEN or ANI_OS_MCP_TOKEN_FILE (--token-file), and optionally ANI_OS_MCP_URL (--url).\n',
    );
    process.exit(0);
  }
  const port = env('PORT') ?? '7457';
  const url = arg('--url') ?? env('URL') ?? `http://127.0.0.1:${port}/mcp`;
  const tokenFile = arg('--token-file') ?? env('TOKEN_FILE');
  const inlineToken = env('TOKEN')?.trim();

  let getToken: () => string;
  if (inlineToken) {
    getToken = () => inlineToken;
  } else if (tokenFile) {
    try {
      readTokenFileSync(tokenFile);
    } catch (err) {
      fail(`cannot read token file ${tokenFile}: ${(err as Error).message}`);
    }
    getToken = () => readTokenFileSync(tokenFile);
  } else {
    fail(
      'no token: set ANI_OS_MCP_TOKEN or ANI_OS_MCP_TOKEN_FILE (copy the config from Founder OS → Settings → MCP).',
    );
  }

  let handle;
  try {
    handle = await runShim({ url, getToken });
  } catch (err) {
    fail((err as Error).message);
  }
  await handle.closed;
  process.exit(0);
}

void main();
