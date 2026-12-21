import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TtlCache } from "../../src/utils/cache.js";

describe("utils/cache TtlCache", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-21T12:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("expires entries after their TTL", () => {
    const c = new TtlCache();
    c.set("a", 1, 1000);
    expect(c.get("a")).toBe(1);
    vi.advanceTimersByTime(999);
    expect(c.get("a")).toBe(1);
    vi.advanceTimersByTime(1);
    expect(c.get("a")).toBeUndefined();
    // Kept (until replaced or evicted) so it can be served stale when the upstream fails.
    expect(c.peekStale("a")).toBe(1);
  });

  it("evicts least recently used entries beyond maxEntries", () => {
    const c = new TtlCache(2);
    c.set("a", 1, 10_000);
    c.set("b", 2, 10_000);
    c.get("a"); // a is now most recent
    c.set("c", 3, 10_000);
    expect(c.get("b")).toBeUndefined();
    expect(c.get("a")).toBe(1);
    expect(c.get("c")).toBe(3);
  });

  it("evicts by total size", () => {
    const c = new TtlCache(100, 10);
    c.set("a", "x", 10_000, 6);
    c.set("b", "y", 10_000, 6);
    expect(c.get("a")).toBeUndefined();
    expect(c.get("b")).toBe("y");
    // Replacing a key does not double-count its size.
    c.set("b", "z", 10_000, 6);
    c.set("c", "w", 10_000, 4);
    expect(c.get("b")).toBe("z");
    expect(c.get("c")).toBe("w");
  });

  it("caches null (negative results) as a hit", () => {
    const c = new TtlCache();
    c.set("missing", null, 1000);
    expect(c.get("missing")).toBeNull();
  });

  it("invalidates by prefix", () => {
    const c = new TtlCache();
    c.set("day:1", 1, 10_000);
    c.set("day:2", 2, 10_000);
    c.set("other", 3, 10_000);
    c.invalidatePrefix("day:");
    expect(c.size).toBe(1);
    expect(c.get("other")).toBe(3);
  });

  it("wrap coalesces concurrent calls and caches the result", async () => {
    const c = new TtlCache();
    let calls = 0;
    let release!: (v: number) => void;
    const fn = () => {
      calls++;
      return new Promise<number>((r) => (release = r));
    };
    const p1 = c.wrap("k", 1000, fn);
    const p2 = c.wrap("k", 1000, fn);
    release(42);
    expect(await p1).toBe(42);
    expect(await p2).toBe(42);
    expect(await c.wrap("k", 1000, fn)).toBe(42);
    expect(calls).toBe(1);
  });

  it("wrap does not cache failures", async () => {
    const c = new TtlCache();
    await expect(c.wrap("k", 1000, () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    expect(await c.wrap("k", 1000, async () => 7)).toBe(7);
  });

  it("peekStale returns a value that has expired but has not been read since", () => {
    const c = new TtlCache();
    c.set("k", "old", 1000);
    vi.advanceTimersByTime(5000);
    expect(c.peekStale("k")).toBe("old");
  });

  // GATEWAY BUG: wrap() calls get() first, and get() deletes the expired entry, so the
  // stale value is gone before peekStale() runs: staleOnError never serves stale data
  // (affects lifetime species and new-species lists during upstream outages).
  it("wrap with staleOnError serves the expired value when the refresh fails", async () => {
    const c = new TtlCache();
    await c.wrap("k", 1000, async () => "fresh");
    vi.advanceTimersByTime(5000);
    const v = await c.wrap("k", 1000, () => Promise.reject(new Error("upstream down")), { staleOnError: true });
    expect(v).toBe("fresh");
  });
});
