import { describe, expect, it } from "vitest";
import { filtersToParams, parseFilters } from "./filters";

describe("recording filters", () => {
  it("parses valid params", () => {
    const f = parseFilters(new URLSearchParams("date=2026-05-01&species=turdus-merula,parus-major&min=0.8&sort=oldest"));
    expect(f).toEqual({ date: "2026-05-01", from: undefined, to: undefined, species: ["turdus-merula", "parus-major"], minConfidence: 0.8, sort: "oldest" });
  });

  it("drops malformed values", () => {
    const f = parseFilters(new URLSearchParams("date=yesterday&species=<script>,turdus-merula&min=7&sort=evil"));
    expect(f.date).toBeUndefined();
    expect(f.species).toEqual(["turdus-merula"]);
    expect(f.minConfidence).toBe(0);
    expect(f.sort).toBe("newest");
  });

  it("swaps reversed ranges and round-trips", () => {
    const f = parseFilters(new URLSearchParams("from=2026-05-10&to=2026-05-01"));
    expect([f.from, f.to]).toEqual(["2026-05-01", "2026-05-10"]);
    expect(filtersToParams(f).toString()).toBe("from=2026-05-01&to=2026-05-10");
  });
});
