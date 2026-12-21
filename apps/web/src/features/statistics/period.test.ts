import { describe, expect, it } from "vitest";
import { daySpan, isDateKey, paramsFromRange, rangeFromParams, relativeChange, validateCustomRange, weekdayMon0 } from "./period";

const TODAY = "2026-12-21";

describe("period helpers", () => {
  it("validates calendar dates", () => {
    expect(isDateKey("2026-02-28")).toBe(true);
    expect(isDateKey("2026-02-30")).toBe(false);
    expect(isDateKey("26-02-01")).toBe(false);
    expect(isDateKey(null)).toBe(false);
  });

  it("counts inclusive days", () => {
    expect(daySpan("2026-12-21", "2026-12-21")).toBe(1);
    expect(daySpan("2026-12-15", "2026-12-21")).toBe(7);
  });

  it("validates custom ranges", () => {
    expect(validateCustomRange("2026-12-01", "2026-12-10", TODAY)).toBeNull();
    expect(validateCustomRange("2026-12-10", "2026-12-01", TODAY)).toBe("order");
    expect(validateCustomRange("2026-12-22", "2026-12-23", TODAY)).toBe("future");
    expect(validateCustomRange("2010-01-01", "2026-12-01", TODAY)).toBe("tooLong");
    expect(validateCustomRange("", "2026-12-01", TODAY)).toBe("invalid");
  });

  it("reads and writes URL params, falling back to 7 days", () => {
    expect(rangeFromParams(new URLSearchParams(""), TODAY)).toEqual({ period: "7d" });
    expect(rangeFromParams(new URLSearchParams("period=bogus"), TODAY)).toEqual({ period: "7d" });
    expect(rangeFromParams(new URLSearchParams("period=30d"), TODAY)).toEqual({ period: "30d" });
    expect(rangeFromParams(new URLSearchParams("period=custom&from=2026-12-01"), TODAY)).toEqual({ period: "7d" });
    expect(rangeFromParams(new URLSearchParams("period=custom&from=2026-12-01&to=2026-12-31"), TODAY)).toEqual({
      period: "custom",
      from: "2026-12-01",
      to: TODAY,
    });
    expect(paramsFromRange({ period: "7d" }).toString()).toBe("");
    expect(paramsFromRange({ period: "custom", from: "2026-12-01", to: "2026-12-05" }).toString()).toBe(
      "period=custom&from=2026-12-01&to=2026-12-05",
    );
  });

  it("computes weekday and relative change", () => {
    expect(weekdayMon0("2026-12-21")).toBe(0); // Monday
    expect(weekdayMon0("2026-12-20")).toBe(6); // Sunday
    expect(relativeChange(112, 100)).toBeCloseTo(0.12);
    expect(relativeChange(5, 0)).toBeNull();
  });
});
