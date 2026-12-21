import { createContext, useContext, type ReactNode } from "react";
import type { PublicStationConfig } from "@companion/shared";

const ConfigContext = createContext<PublicStationConfig | null>(null);

export function ConfigProvider({ value, children }: { value: PublicStationConfig; children: ReactNode }) {
  return <ConfigContext.Provider value={value}>{children}</ConfigContext.Provider>;
}

export function useConfig(): PublicStationConfig {
  const c = useContext(ConfigContext);
  if (!c) throw new Error("useConfig outside ConfigProvider");
  return c;
}

/** Used when the very first load happens offline with no cached config. */
export const FALLBACK_CONFIG: PublicStationConfig = {
  appName: document.title && !document.title.startsWith("__") ? document.title : "BirdNET Companion",
  shortName: "Birds",
  defaultLocale: "en",
  detectBrowserLocale: true,
  supportedLocales: ["en", "nb"],
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  themeColor: "#254D38",
  features: { liveAudio: false, recordings: false, spectrograms: false, statistics: true, downloads: false },
  limits: { maxPageSize: 100, maxLiveSessionMinutes: 60 },
  version: "0",
};
