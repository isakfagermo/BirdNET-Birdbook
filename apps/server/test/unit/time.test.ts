import { describe, expect, it } from "vitest";
import {
  addDays,
  dateKey,
  daySpan,
  isoWithOffset,
  isValidDateKey,
  minuteOfDay,
  normaliseInstant,
  todayKey,
  tzOffsetMinutes,
  weekdayMon0,
  zonedParts,
  zonedToIso,
} from "../../src/utils/time.js";

const TZ = "Europe/Oslo";

describe("utils/time (Europe/Oslo)", () => {
  it("offsets in winter and summer", () => {
    expect(tzOffsetMinutes(new Date("2026-01-15T12:00:00Z"), TZ)).toBe(60);
    expect(tzOffsetMinutes(new Date("2026-07-15T12:00:00Z"), TZ)).toBe(120);
    expect(tzOffsetMinutes(new Date("2026-07-15T12:00:00.999Z"), TZ)).toBe(120);
  });

  it("formats instants with the station offset", () => {
    expect(isoWithOffset(new Date("2026-12-20T11:42:05Z"), TZ)).toBe("2026-12-20T12:42:05+01:00");
    expect(isoWithOffset(new Date("2026-06-20T11:42:05Z"), TZ)).toBe("2026-06-20T13:42:05+02:00");
    expect(isoWithOffset(new Date("2026-06-20T11:42:05Z"), "UTC")).toBe("2026-06-20T11:42:05+00:00");
  });

  it("spring-forward: offset changes exactly at 01:00 UTC on 2026-03-29", () => {
    expect(isoWithOffset(new Date("2026-03-29T00:59:59Z"), TZ)).toBe("2026-03-29T01:59:59+01:00");
    expect(isoWithOffset(new Date("2026-03-29T01:00:00Z"), TZ)).toBe("2026-03-29T03:00:00+02:00");
  });

  it("spring-forward gap: 02:30 does not exist and is shifted forward", () => {
    expect(zonedToIso("2026-03-29", "02:30:00", TZ)).toBe("2026-03-29T03:30:00+02:00");
    // Neighbours are unaffected.
    expect(zonedToIso("2026-03-29", "01:59:59", TZ)).toBe("2026-03-29T01:59:59+01:00");
    expect(zonedToIso("2026-03-29", "03:00:00", TZ)).toBe("2026-03-29T03:00:00+02:00");
  });

  it("fall-back: the repeated hour is formatted with both offsets", () => {
    expect(isoWithOffset(new Date("2026-10-25T00:30:00Z"), TZ)).toBe("2026-10-25T02:30:00+02:00");
    expect(isoWithOffset(new Date("2026-10-25T01:30:00Z"), TZ)).toBe("2026-10-25T02:30:00+01:00");
    expect(zonedToIso("2026-10-25", "01:59:59", TZ)).toBe("2026-10-25T01:59:59+02:00");
    expect(zonedToIso("2026-10-25", "03:00:00", TZ)).toBe("2026-10-25T03:00:00+01:00");
  });

  it("fall-back ambiguity: 02:30 resolves to a valid instant", () => {
    const iso = zonedToIso("2026-10-25", "02:30:00", TZ);
    expect(["2026-10-25T02:30:00+02:00", "2026-10-25T02:30:00+01:00"]).toContain(iso);
  });

  it("fall-back ambiguity: 02:30 resolves to the later, standard-time occurrence as documented", () => {
    expect(zonedToIso("2026-10-25", "02:30:00", TZ)).toBe("2026-10-25T02:30:00+01:00");
  });

  it("midnight rollover and year boundary", () => {
    expect(dateKey(new Date("2026-12-31T22:59:59Z"), TZ)).toBe("2026-12-31");
    expect(dateKey(new Date("2026-12-31T23:00:00Z"), TZ)).toBe("2027-01-01");
    expect(todayKey(TZ, new Date("2026-06-30T22:00:00Z"))).toBe("2026-07-01");
    expect(isoWithOffset(new Date("2026-12-31T23:00:00Z"), TZ)).toBe("2027-01-01T00:00:00+01:00");
    expect(zonedParts(new Date("2026-12-31T23:00:00Z"), TZ).hour).toBe(0);
    expect(minuteOfDay(TZ, new Date("2026-12-31T23:00:00Z"))).toBe(0);
    expect(minuteOfDay(TZ, new Date("2026-12-31T22:59:00Z"))).toBe(23 * 60 + 59);
    expect(zonedToIso("2027-01-01", "00:00:00", TZ)).toBe("2027-01-01T00:00:00+01:00");
    expect(zonedToIso("2026-12-31", "23:59:59", TZ)).toBe("2026-12-31T23:59:59+01:00");
  });

  it("calendar arithmetic", () => {
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-03-29", 1)).toBe("2026-03-30");
    expect(addDays("2026-01-01", -1)).toBe("2025-12-31");
    expect(daySpan("2026-03-28", "2026-03-30")).toBe(3);
    expect(daySpan("2026-10-24", "2026-10-26")).toBe(3);
    expect(daySpan("2026-01-01", "2026-01-01")).toBe(1);
    expect(weekdayMon0("2026-12-21")).toBe(0); // Monday
    expect(weekdayMon0("2026-12-27")).toBe(6); // Sunday
  });

  it("validates date keys strictly", () => {
    for (const ok of ["2026-02-28", "2028-02-29", "2000-01-01", "2100-12-31"]) expect(isValidDateKey(ok), ok).toBe(true);
    for (const bad of ["2026-02-29", "2026-02-31", "2026-13-01", "2026-00-10", "2026-1-01", "26-01-01", "1999-12-31", "2101-01-01", "2026-01-01T00:00", " 2026-01-01", ""]) {
      expect(isValidDateKey(bad), bad).toBe(false);
    }
  });

  it("normalises upstream RFC3339 timestamps", () => {
    expect(normaliseInstant("2026-12-21T08:14:03+01:00", TZ)).toBe("2026-12-21T08:14:03+01:00");
    expect(normaliseInstant("2026-12-21T07:14:03Z", TZ)).toBe("2026-12-21T08:14:03+01:00");
    expect(normaliseInstant("2026-12-21T08:14:05.123456789+01:00", TZ)).toBe("2026-12-21T08:14:05+01:00");
    expect(normaliseInstant("0001-01-01T00:00:00Z", TZ)).toBeUndefined();
    expect(normaliseInstant("not a date", TZ)).toBeUndefined();
    expect(normaliseInstant("", TZ)).toBeUndefined();
    expect(normaliseInstant(undefined, TZ)).toBeUndefined();
  });
});
