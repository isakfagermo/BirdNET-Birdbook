import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { Locale } from "@companion/shared";
import { useLocale } from "@/hooks/useLocale";
import { formatCalendarDate, formatNumber, hourLabel } from "@/lib/format";
import { INTL_LOCALE } from "@/lib/i18n";
import { weekdayMon0 } from "./period";

function utcNoon(key: string): Date {
  return new Date(`${key}T12:00:00Z`);
}

/** "15–21 Dec 2026" / "15.–21. des. 2026"; a single day gets its weekday. */
export function formatDateRange(from: string, to: string, locale: Locale): string {
  if (from === to) {
    return formatCalendarDate(from, locale, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  }
  const f = new Intl.DateTimeFormat(INTL_LOCALE[locale], { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
  return f.formatRange(utcNoon(from), utcNoon(to));
}

/** "06:00–07:00" */
export function hourRange(h: number): string {
  return `${hourLabel(h)}:00–${hourLabel((h + 1) % 24)}:00`;
}

/** Shared, memoised formatters for the statistics page. */
export function useStatsFormat() {
  const { t } = useTranslation("statistics");
  const locale = useLocale();
  return useMemo(() => {
    const weekdays = t("weekdays", { returnObjects: true }) as unknown;
    const weekdayNames = Array.isArray(weekdays) && weekdays.length === 7 ? (weekdays as string[]) : ["1", "2", "3", "4", "5", "6", "7"];
    const longDays = t("weekdaysLong", { returnObjects: true }) as unknown;
    const weekdayLongNames = Array.isArray(longDays) && longDays.length === 7 ? (longDays as string[]) : weekdayNames;
    const compact = new Intl.NumberFormat(INTL_LOCALE[locale], { notation: "compact", maximumFractionDigits: 1 });
    return {
      locale,
      weekdayNames,
      weekdayLongNames,
      number: (n: number) => formatNumber(n, locale),
      /** Axis ticks: full under 10 000, compact above. */
      axisNumber: (n: number) => (Math.abs(n) >= 10_000 ? compact.format(n) : formatNumber(n, locale)),
      detections: (n: number) => t("common:detections", { count: n }),
      shortDate: (key: string) => formatCalendarDate(key, locale, { day: "numeric", month: "short" }),
      fullDate: (key: string) =>
        formatCalendarDate(key, locale, { weekday: "short", day: "numeric", month: "short", year: "numeric" }),
      dayWithYear: (key: string) => formatCalendarDate(key, locale, { day: "numeric", month: "short", year: "numeric" }),
      weekdayShort: (key: string) => weekdayNames[weekdayMon0(key)] ?? key,
      monthShort: (ym: string, withYear: boolean) =>
        formatCalendarDate(`${ym}-01`, locale, withYear ? { month: "short", year: "2-digit" } : { month: "short" }),
      monthLong: (ym: string) => formatCalendarDate(`${ym}-01`, locale, { month: "long", year: "numeric" }),
      range: (from: string, to: string) => formatDateRange(from, to, locale),
    };
  }, [t, locale]);
}

export type StatsFormat = ReturnType<typeof useStatsFormat>;
