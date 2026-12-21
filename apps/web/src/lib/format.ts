import type { Locale, SpeciesNames } from "@companion/shared";
import { INTL_LOCALE } from "./i18n";

/**
 * All calendar-based formatting uses the STATION timezone, so a visitor abroad
 * still sees the station's "today".
 */
let stationTimeZone = "UTC";
export function setStationTimeZone(tz: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    stationTimeZone = tz;
  } catch {
    stationTimeZone = "UTC";
  }
}
export function getStationTimeZone() {
  return stationTimeZone;
}

const cache = new Map<string, Intl.DateTimeFormat>();
function dtf(locale: Locale, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = locale + JSON.stringify(opts) + stationTimeZone;
  let f = cache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(INTL_LOCALE[locale], { timeZone: stationTimeZone, ...opts });
    cache.set(key, f);
  }
  return f;
}

export function formatTime(iso: string, locale: Locale): string {
  return dtf(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}

export function formatTimeWithSeconds(iso: string, locale: Locale): string {
  return dtf(locale, { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(
    new Date(iso),
  );
}

/** "Sunday 20 December" / "søndag 20. desember" */
export function formatLongDate(isoOrDate: string | Date, locale: Locale): string {
  const d = typeof isoOrDate === "string" ? new Date(isoOrDate) : isoOrDate;
  const s = dtf(locale, { weekday: "long", day: "numeric", month: "long" }).format(d);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "20 Dec 2025" */
export function formatDate(iso: string, locale: Locale, withYear = true): string {
  return dtf(locale, { day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}) }).format(
    new Date(iso),
  );
}

export function formatDateTime(iso: string, locale: Locale): string {
  return dtf(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
}

/** Station-local calendar date (YYYY-MM-DD) of an instant. */
export function stationDateKey(d: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: stationTimeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Format a plain YYYY-MM-DD calendar date (no timezone conversion). */
export function formatCalendarDate(
  key: string,
  locale: Locale,
  opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" },
): string {
  const [y, m, d] = key.split("-").map(Number);
  const date = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1, 12));
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], { timeZone: "UTC", ...opts }).format(date);
}

export function addDays(key: string, n: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const date = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + n, 12));
  return date.toISOString().slice(0, 10);
}

export function formatNumber(n: number, locale: Locale): string {
  return new Intl.NumberFormat(INTL_LOCALE[locale]).format(n);
}

export function formatPercent(fraction: number, locale: Locale): string {
  return new Intl.NumberFormat(INTL_LOCALE[locale], { style: "percent", maximumFractionDigits: 0 }).format(
    fraction,
  );
}

/** "2 minutes ago", "for 2 minutter siden" */
export function formatRelative(iso: string, locale: Locale, now = Date.now()): string {
  const rtf = new Intl.RelativeTimeFormat(INTL_LOCALE[locale], { numeric: "auto" });
  const diffSec = Math.round((new Date(iso).getTime() - now) / 1000);
  const abs = Math.abs(diffSec);
  if (abs < 45) return rtf.format(0, "second");
  if (abs < 60 * 60) return rtf.format(Math.round(diffSec / 60), "minute");
  if (abs < 60 * 60 * 24) return rtf.format(Math.round(diffSec / 3600), "hour");
  if (abs < 60 * 60 * 24 * 30) return rtf.format(Math.round(diffSec / 86400), "day");
  if (abs < 60 * 60 * 24 * 365) return rtf.format(Math.round(diffSec / (86400 * 30)), "month");
  return rtf.format(Math.round(diffSec / (86400 * 365)), "year");
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function hourLabel(h: number): string {
  return h.toString().padStart(2, "0");
}

/** Localised common name with English fallback, then scientific name. */
export function speciesName(names: SpeciesNames | undefined, locale: Locale, scientificName = ""): string {
  if (!names) return scientificName;
  return names[locale] || names.en || scientificName;
}

/** Locale-aware comparison for sorting by name. */
export function compareNames(a: string, b: string, locale: Locale): number {
  return a.localeCompare(b, INTL_LOCALE[locale], { sensitivity: "base" });
}
