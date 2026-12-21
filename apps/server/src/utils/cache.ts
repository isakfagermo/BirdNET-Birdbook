/**
 * Small in-memory TTL cache with LRU eviction and in-flight request
 * coalescing ("singleflight"). Keys must be canonical strings built from
 * validated parameters only, never from raw request input.
 */
interface Entry<T> {
  value: T;
  expiresAt: number;
  size: number;
}

export class TtlCache {
  private map = new Map<string, Entry<unknown>>();
  private inflight = new Map<string, Promise<unknown>>();
  private totalSize = 0;

  constructor(
    private readonly maxEntries = 2000,
    private readonly maxSize = Number.POSITIVE_INFINITY,
  ) {}

  get<T>(key: string): T | undefined {
    const e = this.map.get(key);
    if (!e) return undefined;
    // Expired entries are kept (until replaced or evicted) so wrap() can serve them
    // stale when the upstream fails.
    if (e.expiresAt <= Date.now()) return undefined;
    // refresh LRU position
    this.map.delete(key);
    this.map.set(key, e);
    return e.value as T;
  }

  /** Returns the value even if expired (for stale-if-error). */
  peekStale<T>(key: string): T | undefined {
    return this.map.get(key)?.value as T | undefined;
  }

  set<T>(key: string, value: T, ttlMs: number, size = 1): void {
    this.delete(key);
    this.map.set(key, { value, expiresAt: Date.now() + ttlMs, size });
    this.totalSize += size;
    while (this.map.size > this.maxEntries || this.totalSize > this.maxSize) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.delete(oldest);
    }
  }

  delete(key: string): void {
    const e = this.map.get(key);
    if (e) {
      this.totalSize -= e.size;
      this.map.delete(key);
    }
  }

  /** Delete every key starting with prefix. */
  invalidatePrefix(prefix: string): void {
    for (const k of [...this.map.keys()]) if (k.startsWith(prefix)) this.delete(k);
  }

  /**
   * Get from cache or compute once. Concurrent callers share one computation.
   * On failure, a stale value (if any) is returned when `staleOnError` is set.
   */
  async wrap<T>(key: string, ttlMs: number, fn: () => Promise<T>, opts: { staleOnError?: boolean } = {}): Promise<T> {
    const hit = this.get<T>(key);
    if (hit !== undefined) return hit;
    const pending = this.inflight.get(key) as Promise<T> | undefined;
    if (pending) return pending;
    const p = (async () => {
      try {
        const v = await fn();
        this.set(key, v, ttlMs);
        return v;
      } catch (err) {
        if (opts.staleOnError) {
          const stale = this.peekStale<T>(key);
          if (stale !== undefined) return stale;
        }
        throw err;
      } finally {
        this.inflight.delete(key);
      }
    })();
    this.inflight.set(key, p);
    return p;
  }

  get size() {
    return this.map.size;
  }
}
