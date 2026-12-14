import type { ServerResponse } from 'node:http';
import { encodeWire } from './wire';

/**
 * Live events for web clients (`GET /api/events`, Server-Sent Events). Every renderer event the desktop windows get
 * over IPC (db:changed, secrets:changed, jobs:updated, mcp:remote …) is broadcast as one `message` with
 * `{ name, payload }`. A comment line every 25 s keeps Cloudflare (100 s idle limit) and proxies from closing it.
 */
const HEARTBEAT_MS = 25_000;

interface Client {
  res: ServerResponse;
  sessionId: string;
}

export class EventStreams {
  private readonly clients = new Set<Client>();
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly stillValid: (sessionId: string) => boolean = () => true) {}

  get size(): number {
    return this.clients.size;
  }

  open(res: ServerResponse, sessionId: string, headers: Record<string, string>): void {
    res.writeHead(200, {
      ...headers,
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    res.write(`event: ready\ndata: {}\n\n`);
    const c: Client = { res, sessionId };
    this.clients.add(c);
    res.on('close', () => this.clients.delete(c));
    this.timer ??= setInterval(() => this.heartbeat(), HEARTBEAT_MS);
    this.timer.unref?.();
  }

  broadcast(name: string, payload: unknown): void {
    if (!this.clients.size) return;
    let data: string;
    try {
      data = JSON.stringify(encodeWire({ name, payload }));
    } catch {
      return;
    }
    for (const c of this.clients) c.res.write(`data: ${data}\n\n`);
  }

  /** End the streams of one session (logout / revoke) or every stream. */
  close(sessionId?: string): void {
    for (const c of this.clients) {
      if (sessionId && c.sessionId !== sessionId) continue;
      c.res.end();
      this.clients.delete(c);
    }
  }

  private heartbeat(): void {
    for (const c of this.clients) {
      if (!this.stillValid(c.sessionId)) {
        c.res.write('event: signed_out\ndata: {}\n\n');
        c.res.end();
        this.clients.delete(c);
      } else c.res.write(': ping\n\n');
    }
    if (!this.clients.size && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  stop(): void {
    this.close();
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
