import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import type { Locale } from "@companion/shared";
import { SUPPORTED_LOCALES } from "@companion/shared/constants";

import enCommon from "@/locales/en/common.json";
import enDashboard from "@/locales/en/dashboard.json";
import enBirds from "@/locales/en/birds.json";
import enRecordings from "@/locales/en/recordings.json";
import enStatistics from "@/locales/en/statistics.json";
import enLive from "@/locales/en/live.json";
import enErrors from "@/locales/en/errors.json";
import nbCommon from "@/locales/nb/common.json";
import nbDashboard from "@/locales/nb/dashboard.json";
import nbBirds from "@/locales/nb/birds.json";
import nbRecordings from "@/locales/nb/recordings.json";
import nbStatistics from "@/locales/nb/statistics.json";
import nbLive from "@/locales/nb/live.json";
import nbErrors from "@/locales/nb/errors.json";

export const resources = {
  en: {
    common: enCommon,
    dashboard: enDashboard,
    birds: enBirds,
    recordings: enRecordings,
    statistics: enStatistics,
    live: enLive,
    errors: enErrors,
  },
  nb: {
    common: nbCommon,
    dashboard: nbDashboard,
    birds: nbBirds,
    recordings: nbRecordings,
    statistics: nbStatistics,
    live: nbLive,
    errors: nbErrors,
  },
} as const;

export const LANGUAGE_STORAGE_KEY = "companion.language";

/** BCP-47 tags used for Intl formatting. */
export const INTL_LOCALE: Record<Locale, string> = { en: "en-GB", nb: "nb-NO" };

export function normaliseLocale(value: string | undefined | null): Locale | undefined {
  if (!value) return undefined;
  const v = value.toLowerCase();
  // Norwegian variants (no, nb, nn) use the Bokmål interface.
  if (v.startsWith("nb") || v.startsWith("no") || v.startsWith("nn")) return "nb";
  if (v.startsWith("en")) return "en";
  return undefined;
}

function readSaved(): Locale | undefined {
  try {
    return normaliseLocale(localStorage.getItem(LANGUAGE_STORAGE_KEY));
  } catch {
    return undefined;
  }
}

/**
 * Initial language: the device's saved choice, else the operator's configured
 * default; if the operator left the default unset, the browser language is used
 * when supported, falling back to English.
 */
export function detectInitialLocale(defaultLocale: Locale, detectBrowser: boolean): Locale {
  const saved = readSaved();
  if (saved) return saved;
  if (detectBrowser && typeof navigator !== "undefined") {
    const langs = navigator.languages?.length ? navigator.languages : [navigator.language];
    for (const l of langs) {
      const n = normaliseLocale(l);
      if (n) return n;
    }
  }
  return defaultLocale;
}

export function initI18n(lng: Locale): typeof i18n {
  if (!i18n.isInitialized) {
    void i18n.use(initReactI18next).init({
      resources,
      lng,
      supportedLngs: [...SUPPORTED_LOCALES],
      fallbackLng: "en",
      defaultNS: "common",
      ns: Object.keys(resources.en),
      interpolation: { escapeValue: false },
      returnNull: false,
      initAsync: false,
    });
  }
  document.documentElement.lang = lng;
  return i18n;
}

export function setLanguage(lng: Locale) {
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, lng);
  } catch {
    /* private mode: preference only lasts this session */
  }
  document.documentElement.lang = lng;
  void i18n.changeLanguage(lng);
}

export default i18n;
