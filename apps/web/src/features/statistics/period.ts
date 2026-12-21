import type { StatsPeriod } from "@companion/shared";
import type { StatsRange } from "@/api/queries";

/** Order of the period chips. */
export const PERIODS: readonly StatsPeriod[] = ["today", "yesterday", "7d", "30d", "month", "year", "all", "custom"];
export const DEFAULT_PERIOD: StatsPeriod = "7d";
/** Mirrors the gateway limit (MAX_RANGE_DAYS) so the user gets feedback before a 400. */
export const MAX_CUSTOM_DAYS = 3660;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real calendar date in YYYY-MM-DD form (rejects 2026-02-30). */
export function isDateKey(v: string | null | undefined): v is string {
  if (!v || !DATE_RE.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** Inclusive number of days between two YYYY-MM-DD keys. */
export function daySpan(from: string, to: string): number {
  const a = Date.parse(`${from}T12:00:00Z`);
  const b = Date.parse(`${to}T12:00:00Z`);
  return Math.round((b - a) / 86_400_000) + 1;
}

export type CustomRangeError = "invalid" | "order" | "future" | "tooLong";

export function validateCustomRange(from: string, to: string, today: string): CustomRangeError | null {
  if (!isDateKey(from) || !isDateKey(to)) return "invalid";
  if (from > to) return "order";
  if (from > today) return "future";
  if (daySpan(from, to > today ? today : to) > MAX_CUSTOM_DAYS) return "tooLong";
  return null;
}

/**
 * Read the selected period from URL search params. Anything unexpected falls
 * back to the default so a hand-edited URL can never break the page.
 */
export function rangeFromParams(params: URLSearchParams, today: string): StatsRange {
  const raw = params.get("period");
  const period = (PERIODS as readonly string[]).includes(raw ?? "") ? (raw as StatsPeriod) : DEFAULT_PERIOD;
  if (period !== "custom") return { period };
  const from = params.get("from");
  const to = params.get("to");
  if (!isDateKey(from) || !isDateKey(to) || validateCustomRange(from, to, today)) return { period: DEFAULT_PERIOD };
  return { period, from, to: to > today ? today : to };
}

export function paramsFromRange(r: StatsRange): URLSearchParams {
  const p = new URLSearchParams();
  if (r.period !== DEFAULT_PERIOD) p.set("period", r.period);
  if (r.period === "custom" && r.from && r.to) {
    p.set("from", r.from);
    p.set("to", r.to);
  }
  return p;
}

/** Monday = 0 … Sunday = 6 for a YYYY-MM-DD key. */
export function weekdayMon0(key: string): number {
  const day = new Date(`${key}T12:00:00Z`).getUTCDay();
  return (day + 6) % 7;
}

/**
 * Relative change between two counts, or null when it cannot be expressed as
 * a percentage (previous period had nothing).
 */
export function relativeChange(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return (current - previous) / previous;
}
