import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type {
  DailyStats,
  Detection,
  DetectionPage,
  Discoveries,
  Heatmap,
  HourlyStats,
  LiveSources,
  MonthlyStats,
  PublicStationConfig,
  SpeciesDetail,
  SpeciesRanking,
  SpeciesSummary,
  StatsPeriod,
  StatsSummary,
  Status,
  TodayDashboard,
} from "@companion/shared";
import { apiGet, qs } from "./client";

export const queryKeys = {
  config: ["config"] as const,
  status: ["status"] as const,
  today: ["dashboard", "today"] as const,
  latest: ["detections", "latest"] as const,
  detections: (f: DetectionFilters) => ["detections", "list", f] as const,
  detection: (id: string) => ["detections", "one", id] as const,
  species: (category: string) => ["species", "list", category] as const,
  speciesOne: (id: string) => ["species", "one", id] as const,
  stats: (kind: string, range: StatsRange) => ["statistics", kind, range] as const,
  liveSources: ["live", "sources"] as const,
};

export const fetchConfig = () => apiGet<PublicStationConfig>("/api/v1/config");

export function useConfigQuery() {
  return useQuery({ queryKey: queryKeys.config, queryFn: fetchConfig, staleTime: 5 * 60_000 });
}

export function useStatusQuery() {
  return useQuery({
    queryKey: queryKeys.status,
    queryFn: () => apiGet<Status>("/api/v1/status"),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
}

export function useTodayQuery() {
  return useQuery({
    queryKey: queryKeys.today,
    queryFn: ({ signal }) => apiGet<TodayDashboard>("/api/v1/dashboard/today", { signal }),
    staleTime: 20_000,
    // Polling fallback in case the realtime connection drops; SSE invalidates sooner.
    refetchInterval: 60_000,
  });
}

export interface DetectionFilters {
  date?: string;
  from?: string;
  to?: string;
  species?: string[];
  minConfidence?: number;
  sort?: "newest" | "oldest" | "confidence";
  pageSize?: number;
}

export function useDetectionsInfinite(filters: DetectionFilters, enabled = true) {
  return useInfiniteQuery({
    queryKey: queryKeys.detections(filters),
    enabled,
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      apiGet<DetectionPage>(
        `/api/v1/detections${qs({
          date: filters.date,
          from: filters.from,
          to: filters.to,
          species: filters.species,
          minConfidence: filters.minConfidence,
          sort: filters.sort,
          page: pageParam,
          pageSize: filters.pageSize ?? 30,
        })}`,
        { signal },
      ),
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

export function useDetectionQuery(id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.detection(id ?? ""),
    enabled: !!id,
    queryFn: ({ signal }) => apiGet<Detection>(`/api/v1/detections/${encodeURIComponent(id!)}`, { signal }),
    staleTime: 60_000,
  });
}

export function useSpeciesListQuery(category: "bird" | "other" | "all" = "bird") {
  return useQuery({
    queryKey: queryKeys.species(category),
    queryFn: ({ signal }) => apiGet<SpeciesSummary[]>(`/api/v1/species${qs({ category })}`, { signal }),
    staleTime: 5 * 60_000,
  });
}

export function useSpeciesQuery(id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.speciesOne(id ?? ""),
    enabled: !!id,
    queryFn: ({ signal }) => apiGet<SpeciesDetail>(`/api/v1/species/${encodeURIComponent(id!)}`, { signal }),
    staleTime: 5 * 60_000,
  });
}

export interface StatsRange {
  period: StatsPeriod;
  from?: string;
  to?: string;
}

function statsQs(r: StatsRange, extra: Record<string, string | number | undefined> = {}) {
  return qs({ period: r.period, from: r.period === "custom" ? r.from : undefined, to: r.period === "custom" ? r.to : undefined, ...extra });
}

function useStats<T>(kind: string, range: StatsRange, enabled = true, extra: Record<string, string | number | undefined> = {}) {
  const isCurrent = ["today", "7d", "30d", "month", "year", "all"].includes(range.period);
  return useQuery({
    queryKey: [...queryKeys.stats(kind, range), extra],
    enabled: enabled && (range.period !== "custom" || (!!range.from && !!range.to)),
    queryFn: ({ signal }) => apiGet<T>(`/api/v1/statistics/${kind}${statsQs(range, extra)}`, { signal }),
    staleTime: isCurrent ? 60_000 : 10 * 60_000,
    placeholderData: keepPreviousData,
  });
}

export const useStatsSummary = (r: StatsRange) => useStats<StatsSummary>("summary", r);
export const useStatsDaily = (r: StatsRange) => useStats<DailyStats>("daily", r);
export const useStatsHourly = (r: StatsRange) => useStats<HourlyStats>("hourly", r);
export const useStatsMonthly = (r: StatsRange) => useStats<MonthlyStats>("monthly", r);
export const useStatsSpecies = (r: StatsRange, limit = 20) => useStats<SpeciesRanking>("species", r, true, { limit });
export const useStatsHeatmap = (r: StatsRange) => useStats<Heatmap>("heatmap", r);
export const useStatsDiscoveries = (r: StatsRange) => useStats<Discoveries>("discoveries", r);

export function useLiveSourcesQuery(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.liveSources,
    enabled,
    queryFn: ({ signal }) => apiGet<LiveSources>("/api/v1/live/sources", { signal }),
    staleTime: 30_000,
  });
}

/* Media URL builders: same-origin gateway paths only. */
export const speciesImageUrl = (speciesId: string) => `/api/v1/species/${encodeURIComponent(speciesId)}/image`;
export const audioUrl = (detectionId: string) => `/api/v1/detections/${encodeURIComponent(detectionId)}/audio`;
export const spectrogramUrl = (detectionId: string, size: "md" | "lg" = "lg") =>
  `/api/v1/detections/${encodeURIComponent(detectionId)}/spectrogram?size=${size}`;
