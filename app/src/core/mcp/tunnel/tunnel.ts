/**
 * Cloudflare tunnel process manager (DECISIONS §32 remote access).
 *
 * - quick: `cloudflared tunnel --url http://127.0.0.1:<port>` → random https://<words>.trycloudflare.com (no
 *   account; the URL changes every time the process starts; no SSE, which is fine: the MCP answers with JSON).
 * - named: `cloudflared tunnel run` with the tunnel token in the TUNNEL_TOKEN env (never argv, so `ps` cannot
 *   show it) for a tunnel created in the Cloudflare dashboard whose public hostname points at the remote port.
 *
 * Reliability: the process is restarted with exponential backoff when it exits; after sleep/resume the manager
 * probes cloudflared's `/ready` metrics endpoint and restarts only if the tunnel does not come back by itself
 * (a quick-tunnel restart means a new URL, so restarts are avoided when the connection recovers).
 */
import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { createServer } from 'node:net';

export type TunnelMode = 'quick' | 'named';
export type TunnelState = 'stopped' | 'starting' | 'online' | 'reconnecting' | 'error';

export interface TunnelStatus {
  state: TunnelState;
  mode: TunnelMode;
  url: string | null;
  error: string | null;
  restarts: number;
  onlineSince: string | null;
  pid: number | null;
}

export interface TunnelBinary {
  command: string;
  /** Arguments before cloudflared's own (tests: the fake script path). */
  prefixArgs?: string[];
}

export type SpawnFn = (command: string, args: string[], options: SpawnOptions) => ChildProcess;

export interface TunnelOptions {
  binary: TunnelBinary;
  mode: TunnelMode;
  /** 127.0.0.1 port the tunnel forwards to (the remote MCP listener). */
  localPort: number;
  /** named: the public hostname configured for the tunnel in Cloudflare. */
  hostname?: string | null;
  /** named: the tunnel token (from safeStorage). */
  token?: string | null;
  /** optional cloudflared --config file (used to ignore a user's ~/.cloudflared/config.yml in quick mode) */
  configPath?: string | null;
  spawn?: SpawnFn;
  /** cloudflared metrics port (default: a free port). */
  metricsPort?: number;
  /** Ready probe (default: GET http://127.0.0.1:<metrics>/ready → 200). */
  probeReady?: (metricsPort: number) => Promise<boolean>;
  onStatus?: (s: TunnelStatus) => void;
  onLog?: (line: string) => void;
  backoff?: { initialMs: number; maxMs: number };
  /** Give up on one start attempt after this long without a connection. */
  startTimeoutMs?: number;
  /** Resume: probes before restarting, and the delay between them. */
  resumeProbe?: { attempts: number; intervalMs: number };
}

const QUICK_URL = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;
const REGISTERED = /Registered tunnel connection|Connection [0-9a-f-]+ registered/i;

/** Extract a quick-tunnel URL from a cloudflared log line (stderr). */
export function parseQuickTunnelUrl(line: string): string | null {
  const m = QUICK_URL.exec(line);
  if (!m) return null;
  // The API host itself is not a tunnel URL.
  if (/^https:\/\/api\.trycloudflare\.com/i.test(m[0])) return null;
  return m[0].toLowerCase();
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const a = srv.address();
      const port = typeof a === 'object' && a ? a.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

export async function defaultProbeReady(metricsPort: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${metricsPort}/ready`, { signal: AbortSignal.timeout(3000) });
    return res.ok;
  } catch {
    return false;
  }
}

export function cloudflaredArgs(o: {
  mode: TunnelMode;
  localPort: number;
  metricsPort: number;
  configPath?: string | null;
}): string[] {
  const common = [
    'tunnel',
    ...(o.configPath ? ['--config', o.configPath] : []),
    '--no-autoupdate',
    '--metrics',
    `127.0.0.1:${o.metricsPort}`,
  ];
  if (o.mode === 'quick') return [...common, '--url', `http://127.0.0.1:${o.localPort}`];
  // Named tunnel; the token comes from TUNNEL_TOKEN. `--url` is the origin for a locally managed tunnel
  // (created with `cloudflared tunnel create`); a dashboard-managed tunnel's remote ingress takes precedence.
  return [...common, '--url', `http://127.0.0.1:${o.localPort}`, 'run'];
}

export class TunnelManager {
  private child: ChildProcess | null = null;
  private st: TunnelStatus;
  private wanted = false;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private startTimer: ReturnType<typeof setTimeout> | null = null;
  private delay: number;
  private metricsPort = 0;
  private stableTimer: ReturnType<typeof setTimeout> | null = null;
  private lastLines: string[] = [];
  private resumeCheck: Promise<void> | null = null;
  private readonly spawn: SpawnFn;

  constructor(private readonly o: TunnelOptions) {
    this.spawn = o.spawn ?? (nodeSpawn as SpawnFn);
    this.delay = o.backoff?.initialMs ?? 2000;
    this.st = {
      state: 'stopped',
      mode: o.mode,
      url: null,
      error: null,
      restarts: 0,
      onlineSince: null,
      pid: null,
    };
  }

  status(): TunnelStatus {
    return { ...this.st };
  }

  private set(patch: Partial<TunnelStatus>): void {
    this.st = { ...this.st, ...patch };
    this.o.onStatus?.(this.status());
  }

  async start(): Promise<void> {
    if (this.wanted) return;
    if (this.o.mode === 'named') {
      if (!this.o.token) return this.set({ state: 'error', error: 'Paste the tunnel token first.' });
      if (!this.o.hostname) return this.set({ state: 'error', error: 'Enter the public hostname first.' });
    }
    this.wanted = true;
    await this.launch();
  }

  private async launch(): Promise<void> {
    if (!this.wanted) return;
    this.clearTimers();
    this.metricsPort = this.o.metricsPort ?? (await freePort());
    if (!this.wanted) return;
    const args = [
      ...(this.o.binary.prefixArgs ?? []),
      ...cloudflaredArgs({
        mode: this.o.mode,
        localPort: this.o.localPort,
        metricsPort: this.metricsPort,
        configPath: this.o.configPath ?? null,
      }),
    ];
    const env: NodeJS.ProcessEnv = { ...process.env, NO_AUTOUPDATE: 'true' };
    delete env.TUNNEL_TOKEN;
    if (this.o.mode === 'named' && this.o.token) env.TUNNEL_TOKEN = this.o.token;
    this.lastLines = [];
    this.set({
      state: this.st.restarts > 0 ? 'reconnecting' : 'starting',
      url: this.o.mode === 'named' ? `https://${this.o.hostname}` : null,
      error: null,
      onlineSince: null,
    });
    let child: ChildProcess;
    try {
      child = this.spawn(this.o.binary.command, args, { stdio: ['ignore', 'pipe', 'pipe'], env });
    } catch (e) {
      return this.failed(`Could not start cloudflared: ${(e as Error).message}`);
    }
    this.child = child;
    this.set({ pid: child.pid ?? null });
    let quickUrl: string | null = null;
    let registered = false;
    const onLine = (line: string) => {
      if (!line.trim()) return;
      this.o.onLog?.(line);
      this.lastLines.push(line);
      if (this.lastLines.length > 20) this.lastLines.shift();
      if (this.child !== child) return;
      if (this.o.mode === 'quick' && !quickUrl) {
        const u = parseQuickTunnelUrl(line);
        if (u) {
          quickUrl = u;
          this.set({ url: u });
        }
      }
      if (REGISTERED.test(line)) registered = true;
      if (registered && (this.o.mode === 'named' || quickUrl) && this.st.state !== 'online') this.online();
    };
    lineReader(child.stderr, onLine);
    lineReader(child.stdout, onLine);
    child.once('error', (e) => {
      if (this.child === child) this.exited(`cloudflared failed: ${e.message}`);
    });
    child.once('exit', (code, signal) => {
      if (this.child === child) this.exited(`cloudflared exited (${signal ?? `code ${code}`})`);
    });
    this.startTimer = setTimeout(() => {
      if (this.child === child && this.st.state !== 'online') {
        this.lastLines.push('timed out waiting for the tunnel to connect');
        child.kill('SIGTERM');
      }
    }, this.o.startTimeoutMs ?? 45_000);
  }

  private online(): void {
    if (this.startTimer) clearTimeout(this.startTimer);
    this.startTimer = null;
    this.set({ state: 'online', error: null, onlineSince: new Date().toISOString() });
    // Healthy for a minute → reset the backoff.
    this.stableTimer = setTimeout(() => (this.delay = this.o.backoff?.initialMs ?? 2000), 60_000);
  }

  private exited(reason: string): void {
    this.child = null;
    if (!this.wanted) return this.set({ state: 'stopped', pid: null, url: null, onlineSince: null });
    const detail = this.lastLines.filter((l) => /ERR|error|failed|timed out/i.test(l)).slice(-1)[0];
    this.failed(detail ? `${reason}: ${stripLogPrefix(detail)}` : reason);
  }

  private failed(message: string): void {
    this.clearTimers();
    this.child = null;
    if (!this.wanted) return;
    const wait = this.delay;
    this.delay = Math.min(this.delay * 2, this.o.backoff?.maxMs ?? 60_000);
    this.set({
      state: 'error',
      error: `${message}. Retrying in ${Math.round(wait / 1000)} s.`,
      pid: null,
      url: this.o.mode === 'named' ? this.st.url : null,
      onlineSince: null,
    });
    this.restartTimer = setTimeout(() => {
      this.set({ restarts: this.st.restarts + 1 });
      void this.launch();
    }, wait);
  }

  /** Restart now (new process; a quick tunnel gets a new URL). */
  async restart(): Promise<void> {
    if (!this.wanted) return;
    const old = this.child;
    this.child = null;
    if (old) await killChild(old);
    this.set({ restarts: this.st.restarts + 1 });
    await this.launch();
  }

  /** After sleep/resume: keep a tunnel that recovers by itself; restart one that does not. */
  onResume(): Promise<void> {
    if (!this.wanted) return Promise.resolve();
    this.resumeCheck ??= (async () => {
      try {
        if (!this.child) {
          if (this.restartTimer) clearTimeout(this.restartTimer);
          this.restartTimer = null;
          await this.launch();
          return;
        }
        const probe = this.o.probeReady ?? defaultProbeReady;
        const { attempts, intervalMs } = this.o.resumeProbe ?? { attempts: 4, intervalMs: 5000 };
        for (let i = 0; i < attempts; i++) {
          if (!this.wanted || !this.child) return;
          if (await probe(this.metricsPort)) {
            if (this.st.state !== 'online') this.online();
            return;
          }
          this.set({ state: 'reconnecting' });
          await sleep(intervalMs);
        }
        if (this.wanted) await this.restart();
      } finally {
        this.resumeCheck = null;
      }
    })();
    return this.resumeCheck;
  }

  async stop(): Promise<void> {
    this.wanted = false;
    this.clearTimers();
    const c = this.child;
    this.child = null;
    if (c) await killChild(c);
    this.set({ state: 'stopped', url: null, error: null, pid: null, onlineSince: null });
  }

  private clearTimers(): void {
    for (const t of [this.restartTimer, this.startTimer, this.stableTimer]) if (t) clearTimeout(t);
    this.restartTimer = this.startTimer = this.stableTimer = null;
  }
}

function stripLogPrefix(line: string): string {
  return line.replace(/^\S+Z\s+(ERR|WRN|INF)\s+/, '').slice(0, 200);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function lineReader(stream: NodeJS.ReadableStream | null, onLine: (line: string) => void): void {
  if (!stream) return;
  let buf = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk: string) => {
    buf += chunk;
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      onLine(buf.slice(0, i));
      buf = buf.slice(i + 1);
    }
    if (buf.length > 64 * 1024) buf = buf.slice(-4096);
  });
  stream.on('end', () => {
    if (buf) onLine(buf);
  });
}

/** SIGTERM, then SIGKILL after 3 s. Resolves when the process is gone. */
export function killChild(child: ChildProcess, graceMs = 3000): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(() => child.kill('SIGKILL'), graceMs);
    child.once('exit', () => {
      clearTimeout(t);
      resolve();
    });
    child.kill('SIGTERM');
  });
}
