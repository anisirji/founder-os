/** Fixed-window rate limiter keyed by bucket + client key (IP or token). In memory; resets on restart. */
export interface RateRule {
  limit: number;
  windowMs: number;
}

export class RateLimiter {
  private readonly hits = new Map<string, { start: number; count: number }>();
  constructor(
    private readonly rules: Record<string, RateRule>,
    private readonly now: () => number = Date.now,
  ) {}

  /** Returns 0 when allowed, otherwise the seconds to wait (for Retry-After). */
  take(bucket: string, key: string): number {
    const rule = this.rules[bucket];
    if (!rule) return 0;
    const t = this.now();
    const id = `${bucket}\u0000${key}`;
    let h = this.hits.get(id);
    if (!h || t - h.start >= rule.windowMs) {
      h = { start: t, count: 0 };
      this.hits.set(id, h);
    }
    h.count += 1;
    if (this.hits.size > 10_000) this.sweep(t);
    if (h.count <= rule.limit) return 0;
    return Math.max(1, Math.ceil((h.start + rule.windowMs - t) / 1000));
  }

  private sweep(t: number): void {
    for (const [k, h] of this.hits) {
      const bucket = k.slice(0, k.indexOf('\u0000'));
      if (t - h.start >= (this.rules[bucket]?.windowMs ?? 0)) this.hits.delete(k);
    }
  }
}

export const DEFAULT_REMOTE_RATE_RULES: Record<string, RateRule> = {
  /** every request, per client IP */
  ip: { limit: 240, windowMs: 60_000 },
  /** MCP calls per access token */
  mcp: { limit: 120, windowMs: 60_000 },
  /** dynamic client registration per IP */
  register: { limit: 10, windowMs: 3600_000 },
  /** authorize starts per IP (each one notifies the owner) */
  authorize: { limit: 10, windowMs: 600_000 },
  /** token + revoke per IP */
  token: { limit: 60, windowMs: 60_000 },
};
