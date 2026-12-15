/**
 * In-memory RateLimiter for unit tests. Uses the same fixed, epoch-aligned
 * windows as the hit_rate_limit SQL function, with a clock the test controls.
 */
import type { RateBucket, RateLimiter, RateRule } from '../../server/game/rateLimit';

/** Counts hits per account and bucket in a Map; `now` is in milliseconds. */
export class MemoryRateLimiter implements RateLimiter {
  /** Current time in ms; tests move it forward to cross window boundaries. */
  now = 0;
  private readonly rows = new Map<string, { windowStart: number; hits: number }>();

  /** Records a hit and reports whether the account is still within `rule`. */
  async hit(userId: string, bucket: RateBucket, rule: RateRule): Promise<boolean> {
    const windowMs = rule.windowSeconds * 1000;
    const windowStart = Math.floor(this.now / windowMs) * windowMs;
    const key = `${userId}/${bucket}`;
    const row = this.rows.get(key);
    const hits = row && row.windowStart === windowStart ? row.hits + 1 : 1;
    this.rows.set(key, { windowStart, hits });
    return hits <= rule.limit;
  }

  /** Hits counted so far in the account's current row for `bucket` (0 if none). */
  hits(userId: string, bucket: RateBucket): number {
    return this.rows.get(`${userId}/${bucket}`)?.hits ?? 0;
  }
}
