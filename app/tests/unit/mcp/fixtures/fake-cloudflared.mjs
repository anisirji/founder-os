/**
 * Fake cloudflared for tests: NEVER connects anywhere. It prints the log lines the real binary prints, serves
 * /ready on the --metrics port, and records its argv + whether TUNNEL_TOKEN was set.
 *
 * Env: FAKE_CF_MODE=ok|fail|hang · FAKE_CF_LOG=<file> (JSON lines) · FAKE_CF_READY_FILE=<file> ("down" → /ready 503)
 *      FAKE_CF_CRASH_ONCE_FILE=<file> + FAKE_CF_CRASH_AFTER_MS=<ms> (first run only: exit 3 after that delay)
 */
import { createServer } from 'node:http';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const mode = process.env.FAKE_CF_MODE ?? 'ok';
const ts = () => new Date().toISOString();
const err = (s) => process.stderr.write(`${ts()} ${s}\n`);

if (process.env.FAKE_CF_LOG) {
  appendFileSync(
    process.env.FAKE_CF_LOG,
    JSON.stringify({ args, token: process.env.TUNNEL_TOKEN ?? null, pid: process.pid }) + '\n',
  );
}

const metrics = args[args.indexOf('--metrics') + 1] ?? '127.0.0.1:0';
const readyFile = process.env.FAKE_CF_READY_FILE;
const srv = createServer((req, res) => {
  const down = readyFile && existsSync(readyFile) && readFileSync(readyFile, 'utf8').trim() === 'down';
  res.writeHead(req.url === '/ready' ? (down ? 503 : 200) : 404);
  res.end();
}).listen(Number(metrics.split(':')[1]), '127.0.0.1');

if (mode === 'fail') {
  err('ERR failed to request quick Tunnel: 429 Too Many Requests');
  process.exit(1);
}

const id = Math.random().toString(36).slice(2, 8);
err('INF Thank you for trying Cloudflare Tunnel.');
if (args.includes('--url')) {
  err('INF +--------------------------------------------------------------------------------------------+');
  err('INF |  Your quick Tunnel has been created! Visit it at (it may take some time to be reachable):  |');
  err(`INF |  https://fake-${id}-tunnel.trycloudflare.com                                             |`);
  err('INF +--------------------------------------------------------------------------------------------+');
}
if (mode !== 'hang') {
  setTimeout(
    () =>
      err(
        'INF Registered tunnel connection connIndex=0 connection=abc event=0 ip=198.41.200.13 location=bom01 protocol=quic',
      ),
    30,
  );
}

const once = process.env.FAKE_CF_CRASH_ONCE_FILE;
if (once && !existsSync(once)) {
  writeFileSync(once, '1');
  setTimeout(
    () => {
      err('ERR Connection terminated error="simulated crash"');
      process.exit(3);
    },
    Number(process.env.FAKE_CF_CRASH_AFTER_MS ?? 200),
  );
}

process.on('SIGTERM', () => {
  srv.close();
  process.exit(0);
});
setInterval(() => {}, 1000);
