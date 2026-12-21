import { useTranslation } from "react-i18next";
import type { Locale } from "@companion/shared";
import { normaliseLocale } from "@/lib/i18n";

export function useLocale(): Locale {
  const { i18n } = useTranslation();
  return normaliseLocale(i18n.resolvedLanguage ?? i18n.language) ?? "en";
}
