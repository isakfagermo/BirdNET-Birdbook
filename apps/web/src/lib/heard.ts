import type { TFunction } from "i18next";
import type { Locale } from "@companion/shared";
import { addDays, formatDate, formatRelative, stationDateKey } from "./format";

/** "Heard today" / "Heard yesterday" / "Heard 3 days ago" in station time. */
export function heardLabel(iso: string | undefined, locale: Locale, t: TFunction, now = Date.now()): string {
  if (!iso) return t("common:never");
  const today = stationDateKey(new Date(now));
  const day = stationDateKey(new Date(iso));
  if (day === today) return t("common:heardToday");
  if (day === addDays(today, -1)) return t("common:heardYesterday");
  const ageDays = (now - new Date(iso).getTime()) / 86400000;
  if (ageDays < 60) return t("common:heardAgo", { ago: formatRelative(iso, locale, now) });
  return t("common:heardOn", { date: formatDate(iso, locale) });
}
