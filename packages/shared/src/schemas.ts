/**
 * Application-owned data models shared by the gateway and the web client.
 *
 * These models deliberately do NOT mirror BirdNET-Go's response structures.
 * The gateway's adapter layer converts upstream data into these shapes, so the
 * frontend never depends on upstream internals.
 */
import { z } from "zod";

import { SUPPORTED_LOCALES } from "./constants";
export { SUPPORTED_LOCALES };
export const localeSchema = z.enum(SUPPORTED_LOCALES);
export type Locale = z.infer<typeof localeSchema>;

/** Common names keyed by locale. `en` is always present (fallback). */
export const speciesNamesSchema = z
  .object({ en: z.string() })
  .catchall(z.string());
export type SpeciesNames = z.infer<typeof speciesNamesSchema>;

/** ISO-8601 instant with explicit offset, e.g. 2026-12-20T12:42:05+01:00 */
const isoInstant = z.string();

export const verificationStatusSchema = z.enum([
  "unreviewed",
  "confirmed",
  "rejected",
  "unknown",
]);
export type VerificationStatus = z.infer<typeof verificationStatusSchema>;

export const recordingStatusSchema = z.enum(["available", "pending", "unavailable"]);
export type RecordingStatus = z.infer<typeof recordingStatusSchema>;

/** Category of the sound class. Non-birds are kept out of the bird encyclopedia. */
export const soundCategorySchema = z.enum(["bird", "other"]);
export type SoundCategory = z.infer<typeof soundCategorySchema>;

export const detectionSchema = z.object({
  id: z.string(),
  speciesId: z.string(),
  scientificName: z.string(),
  names: speciesNamesSchema,
  category: soundCategorySchema,
  timestamp: isoInstant,
  /** Normalised to 0..1 */
  confidence: z.number().min(0).max(1),
  verificationStatus: verificationStatusSchema,
  recordingStatus: recordingStatusSchema,
  hasSpectrogram: z.boolean(),
  sourceId: z.string().optional(),
  sourceName: z.string().optional(),
  /** Seconds into the clip / clip length when known. */
  beginTime: z.string().optional(),
  endTime: z.string().optional(),
});
export type Detection = z.infer<typeof detectionSchema>;

export const imageInfoSchema = z.object({
  url: z.string(),
  author: z.string().optional(),
  authorUrl: z.string().optional(),
  sourceUrl: z.string().optional(),
  license: z.string().optional(),
  licenseUrl: z.string().optional(),
  provider: z.string().optional(),
});
export type ImageInfo = z.infer<typeof imageInfoSchema>;

export const speciesSummarySchema = z.object({
  id: z.string(),
  scientificName: z.string(),
  names: speciesNamesSchema,
  category: soundCategorySchema,
  imageUrl: z.string(),
  totalDetections: z.number().int().nonnegative(),
  firstDetectedAt: isoInstant.optional(),
  lastDetectedAt: isoInstant.optional(),
  /** First ever detected within the last 7 station-local days. */
  isNew: z.boolean(),
});
export type SpeciesSummary = z.infer<typeof speciesSummarySchema>;

export const speciesDetailSchema = speciesSummarySchema.extend({
  image: imageInfoSchema.optional(),
  /** Descriptions keyed by locale, each attributed to its source. */
  descriptions: z.record(
    z.string(),
    z.object({ text: z.string(), url: z.string(), source: z.string() }),
  ),
  family: z.string().optional(),
  familyCommon: z.string().optional(),
  order: z.string().optional(),
  detectionsToday: z.number().int().nonnegative(),
  /** Calendar year the monthly totals refer to. */
  monthlyYear: z.number().int(),
  /** 12 monthly totals for the current year (Jan..Dec); null = no data available. */
  monthly: z.array(z.number().int().nonnegative()).length(12).nullable(),
  /** 24 hourly totals over the last 12 months; null = no data available. */
  hourly: z.array(z.number().int().nonnegative()).length(24).nullable(),
});
export type SpeciesDetail = z.infer<typeof speciesDetailSchema>;

export const todaySpeciesSchema = z.object({
  id: z.string(),
  scientificName: z.string(),
  names: speciesNamesSchema,
  category: soundCategorySchema,
  imageUrl: z.string(),
  count: z.number().int().nonnegative(),
  firstAt: isoInstant.optional(),
  lastAt: isoInstant.optional(),
  isNew: z.boolean(),
  /** Most recent detection with a playable recording, if any. */
  latestRecordingId: z.string().optional(),
});
export type TodaySpecies = z.infer<typeof todaySpeciesSchema>;

export const todayDashboardSchema = z.object({
  /** Station-local calendar date YYYY-MM-DD */
  date: z.string(),
  timezone: z.string(),
  totalDetections: z.number().int().nonnegative(),
  speciesCount: z.number().int().nonnegative(),
  species: z.array(todaySpeciesSchema),
  latest: detectionSchema.nullable(),
  recent: z.array(detectionSchema),
  generatedAt: isoInstant,
});
export type TodayDashboard = z.infer<typeof todayDashboardSchema>;

export function pageSchema<T extends z.ZodTypeAny>(item: T) {
  return z.object({
    items: z.array(item),
    page: z.number().int().positive(),
    pageSize: z.number().int().positive(),
    total: z.number().int().nonnegative().optional(),
    hasMore: z.boolean(),
  });
}
export const detectionPageSchema = pageSchema(detectionSchema);
export type DetectionPage = z.infer<typeof detectionPageSchema>;

/* ----------------------------- Statistics ----------------------------- */

export const statsPeriodSchema = z.enum([
  "today",
  "yesterday",
  "7d",
  "30d",
  "month",
  "year",
  "all",
  "custom",
]);
export type StatsPeriod = z.infer<typeof statsPeriodSchema>;

export const statsSummarySchema = z.object({
  from: z.string(),
  to: z.string(),
  totalDetections: z.number().int().nonnegative(),
  uniqueSpecies: z.number().int().nonnegative(),
  lifetimeSpecies: z.number().int().nonnegative(),
  previous: z
    .object({
      from: z.string(),
      to: z.string(),
      totalDetections: z.number().int().nonnegative(),
      uniqueSpecies: z.number().int().nonnegative(),
    })
    .nullable(),
});
export type StatsSummary = z.infer<typeof statsSummarySchema>;

export const hourlyStatsSchema = z.object({
  from: z.string(),
  to: z.string(),
  hours: z.array(z.number().int().nonnegative()).length(24),
});
export type HourlyStats = z.infer<typeof hourlyStatsSchema>;

export const dailyStatsSchema = z.object({
  from: z.string(),
  to: z.string(),
  /** One entry per day in range. `count: null` means no data for that day. */
  days: z.array(z.object({ date: z.string(), count: z.number().int().nonnegative().nullable() })),
});
export type DailyStats = z.infer<typeof dailyStatsSchema>;

export const monthlyStatsSchema = z.object({
  from: z.string(),
  to: z.string(),
  months: z.array(z.object({ month: z.string(), count: z.number().int().nonnegative() })),
});
export type MonthlyStats = z.infer<typeof monthlyStatsSchema>;

export const speciesRankingSchema = z.object({
  from: z.string(),
  to: z.string(),
  species: z.array(
    z.object({
      id: z.string(),
      scientificName: z.string(),
      names: speciesNamesSchema,
      category: soundCategorySchema,
      imageUrl: z.string(),
      count: z.number().int().nonnegative(),
      firstAt: isoInstant.optional(),
      lastAt: isoInstant.optional(),
      avgConfidence: z.number().min(0).max(1).optional(),
    }),
  ),
});
export type SpeciesRanking = z.infer<typeof speciesRankingSchema>;

export const heatmapSchema = z.object({
  from: z.string(),
  to: z.string(),
  /** rows[weekday 0=Mon..6=Sun][hour 0..23] */
  rows: z.array(z.array(z.number().int().nonnegative()).length(24)).length(7),
});
export type Heatmap = z.infer<typeof heatmapSchema>;

export const discoveriesSchema = z.object({
  from: z.string(),
  to: z.string(),
  species: z.array(
    z.object({
      id: z.string(),
      scientificName: z.string(),
      names: speciesNamesSchema,
      imageUrl: z.string(),
      firstDetectedAt: isoInstant,
      count: z.number().int().nonnegative().optional(),
    }),
  ),
});
export type Discoveries = z.infer<typeof discoveriesSchema>;

/* ------------------------------ Config ------------------------------ */

export const publicStationConfigSchema = z.object({
  appName: z.string(),
  shortName: z.string(),
  description: z.string().optional(),
  defaultLocale: localeSchema,
  /** True when the operator did not set a default language: use the browser language. */
  detectBrowserLocale: z.boolean(),
  supportedLocales: z.array(localeSchema),
  timezone: z.string(),
  themeColor: z.string(),
  features: z.object({
    liveAudio: z.boolean(),
    recordings: z.boolean(),
    spectrograms: z.boolean(),
    statistics: z.boolean(),
    downloads: z.boolean(),
  }),
  limits: z.object({
    maxPageSize: z.number().int().positive(),
    maxLiveSessionMinutes: z.number().int().positive(),
  }),
  version: z.string(),
});
export type PublicStationConfig = z.infer<typeof publicStationConfigSchema>;

export const connectionStateSchema = z.enum(["ok", "degraded", "unavailable"]);
export type ConnectionState = z.infer<typeof connectionStateSchema>;

export const statusSchema = z.object({
  upstream: connectionStateSchema,
  realtime: connectionStateSchema,
  lastSuccessAt: isoInstant.nullable(),
  serverTime: isoInstant,
});
export type Status = z.infer<typeof statusSchema>;

/* ------------------------------- Live ------------------------------- */

export const liveSourceSchema = z.object({
  id: z.string(),
  name: z.string(),
});
export type LiveSource = z.infer<typeof liveSourceSchema>;

export const liveSourcesSchema = z.object({
  available: z.boolean(),
  /** Machine-readable reason when unavailable */
  reason: z.enum(["disabled", "quiet-hours", "upstream", "capacity"]).optional(),
  sources: z.array(liveSourceSchema),
});
export type LiveSources = z.infer<typeof liveSourcesSchema>;

export const liveSessionSchema = z.object({
  id: z.string(),
  sourceId: z.string(),
  playlistUrl: z.string(),
  levelUrl: z.string().optional(),
  heartbeatSeconds: z.number().int().positive(),
  expiresAt: isoInstant,
});
export type LiveSession = z.infer<typeof liveSessionSchema>;

export const createLiveSessionBodySchema = z
  .object({ sourceId: z.string().min(1).max(64).regex(/^[A-Za-z0-9_.:-]+$/) })
  .strict();

/* ------------------------------ Events ------------------------------ */

export type ServerEvent =
  | { type: "detection"; detection: Detection }
  | { type: "status"; status: Status };

/* ---------------------------- Errors ---------------------------- */

export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
});
export type ApiError = z.infer<typeof apiErrorSchema>;
