/**
 * Station-timezone helpers. All "calendar" concepts (today, a date range,
 * hour of day) are interpreted in the station's IANA timezone.
 */

const dtfCache = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(tz: string) {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    dtfCache.set(tz, f);
  }
  return f;
}

export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function zonedParts(date: Date, tz: string): ZonedParts {
  const parts = partsFormatter(tz).formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? "0");
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour") % 24,
    minute: get("minute"),
    second: get("second"),
  };
}

const pad = (n: number, w = 2) => n.toString().padStart(w, "0");

/** YYYY-MM-DD of an instant in the station timezone. */
export function dateKey(date: Date, tz: string): string {
  const p = zonedParts(date, tz);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

export function todayKey(tz: string, now = new Date()): string {
  return dateKey(now, tz);
}

/** Offset in minutes of tz at the given instant (e.g. +60 for Oslo in winter). */
export function tzOffsetMinutes(date: Date, tz: string): number {
  const p = zonedParts(date, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

/**
 * Convert a station-local wall-clock time to an ISO-8601 string with offset.
 * Handles DST: ambiguous times (the repeated autumn hour) resolve to the later,
 * standard-time occurrence; non-existent
 * times (spring-forward gap) are shifted forward.
 */
export function zonedToIso(dateKeyStr: string, hms: string, tz: string): string {
  const [y, mo, d] = dateKeyStr.split("-").map(Number) as [number, number, number];
  const [h, mi, s] = (hms || "00:00:00").split(":").map((x) => Number(x) || 0) as [number, number, number];
  const naiveUtc = Date.UTC(y, mo - 1, d, h, mi, s ?? 0);
  // Two-pass offset resolution.
  let offset = tzOffsetMinutes(new Date(naiveUtc), tz);
  let instant = naiveUtc - offset * 60000;
  const offset2 = tzOffsetMinutes(new Date(instant), tz);
  if (offset2 !== offset) {
    offset = offset2;
    instant = naiveUtc - offset * 60000;
  }
  return isoWithOffset(new Date(instant), tz);
}

/** Format an instant as ISO-8601 with the station's offset, e.g. 2026-12-20T12:42:05+01:00 */
export function isoWithOffset(date: Date, tz: string): string {
  const p = zonedParts(date, tz);
  const off = tzOffsetMinutes(date, tz);
  const sign = off >= 0 ? "+" : "-";
  const abs = Math.abs(off);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/** Add n calendar days to a YYYY-MM-DD key. */
export function addDays(key: string, n: number): string {
  const [y, m, d] = key.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d + n, 12));
  return dt.toISOString().slice(0, 10);
}

/** Inclusive day count between two keys. */
export function daySpan(from: string, to: string): number {
  const a = Date.parse(`${from}T12:00:00Z`);
  const b = Date.parse(`${to}T12:00:00Z`);
  return Math.round((b - a) / 86400000) + 1;
}

/** 0 = Monday … 6 = Sunday for a YYYY-MM-DD key. */
export function weekdayMon0(key: string): number {
  const [y, m, d] = key.split("-").map(Number) as [number, number, number];
  const js = new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay(); // 0=Sun
  return (js + 6) % 7;
}

export function isValidDateKey(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d && y >= 2000 && y <= 2100;
}

/** Minutes since station-local midnight for "now". */
export function minuteOfDay(tz: string, now = new Date()): number {
  const p = zonedParts(now, tz);
  return p.hour * 60 + p.minute;
}

/** Normalise an upstream RFC3339 timestamp to ISO with station offset; undefined for zero/invalid times. */
export function normaliseInstant(value: string | undefined | null, tz: string): string | undefined {
  if (!value) return undefined;
  if (value.startsWith("0001-01-01")) return undefined;
  const t = Date.parse(value);
  if (!Number.isFinite(t)) return undefined;
  return isoWithOffset(new Date(t), tz);
}
