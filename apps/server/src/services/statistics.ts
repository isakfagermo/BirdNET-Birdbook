import type {
  DailyStats,
  Discoveries,
  Heatmap,
  HourlyStats,
  MonthlyStats,
  SpeciesRanking,
  StatsPeriod,
  StatsSummary,
} from "@companion/shared";
import {
  upstreamHeatmapSchema,
  upstreamHourlyDistributionSchema,
  upstreamSpeciesSummarySchema,
  upstreamTimeDailySchema,
  type UpstreamSpeciesSummary,
} from "../adapters/birdnet/schemas.js";
import { paths } from "../upstream/client.js";
import { addDays, daySpan, normaliseInstant, todayKey, weekdayMon0, zonedToIso } from "../utils/time.js";
import type { ServiceContext } from "./context.js";
import type { DataService } from "./data.js";

/**
 * Counting behaviour: BirdNET-Go excludes detections that an operator has
 * reviewed as false positives from all aggregated statistics. We use its
 * aggregate endpoints unchanged, so totals here match BirdNET-Go's own
 * dashboard. All sound classes BirdNET-Go counts are included.
 */

const MIN = 60_000;
export const MAX_HEATMAP_DAYS = 366;
export const MAX_RANGE_DAYS = 3660;

export interface DateRange {
  from: string;
  to: string;
}

export class RangeError400 extends Error {}

function parseArray<T>(raw: unknown, schema: { safeParse(v: unknown): { success: boolean; data?: T } }): T[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((r) => schema.safeParse(r)).filter((r) => r.success).map((r) => r.data as T);
}

function shiftMonths(key: string, n: number): string {
  const [y, m, d] = key.split("-").map(Number) as [number, number, number];
  const target = new Date(Date.UTC(y, m - 1 + n, 1, 12));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0, 12)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

export class StatisticsService {
  constructor(
    private readonly ctx: ServiceContext,
    private readonly data: DataService,
  ) {}

  private get tz() {
    return this.ctx.cfg.timezone;
  }

  private async firstEverDate(): Promise<string | undefined> {
    const lifetime = await this.data.lifetimeSpecies();
    let min: string | undefined;
    for (const r of lifetime) {
      const iso = normaliseInstant(r.first_heard, this.tz);
      if (iso && (!min || iso < min)) min = iso;
    }
    return min?.slice(0, 10);
  }

  /** Resolve a period to an inclusive station-local date range. */
  async resolve(period: StatsPeriod, from?: string, to?: string): Promise<DateRange> {
    const today = todayKey(this.tz);
    switch (period) {
      case "today":
        return { from: today, to: today };
      case "yesterday": {
        const y = addDays(today, -1);
        return { from: y, to: y };
      }
      case "7d":
        return { from: addDays(today, -6), to: today };
      case "30d":
        return { from: addDays(today, -29), to: today };
      case "month":
        return { from: `${today.slice(0, 7)}-01`, to: today };
      case "year":
        return { from: `${today.slice(0, 4)}-01-01`, to: today };
      case "all": {
        const first = (await this.firstEverDate().catch(() => undefined)) ?? today;
        const clamped = daySpan(first, today) > MAX_RANGE_DAYS ? addDays(today, -(MAX_RANGE_DAYS - 1)) : first;
        return { from: clamped, to: today };
      }
      case "custom": {
        if (!from || !to) throw new RangeError400("custom period requires from and to");
        if (from > to) throw new RangeError400("from must not be after to");
        const end = to > today ? today : to;
        if (from > end) throw new RangeError400("range is in the future");
        if (daySpan(from, end) > MAX_RANGE_DAYS) throw new RangeError400("range too long");
        return { from, to: end };
      }
    }
  }

  private previousRange(period: StatsPeriod, r: DateRange): DateRange | null {
    if (period === "all") return null;
    if (period === "month") return { from: shiftMonths(r.from, -1), to: shiftMonths(r.to, -1) };
    if (period === "year") {
      const y = (k: string) => `${Number(k.slice(0, 4)) - 1}${k.slice(4)}`;
      return { from: y(r.from), to: y(r.to) === `${Number(r.to.slice(0, 4)) - 1}-02-29` ? `${Number(r.to.slice(0, 4)) - 1}-02-28` : y(r.to) };
    }
    const len = daySpan(r.from, r.to);
    return { from: addDays(r.from, -len), to: addDays(r.from, -1) };
  }

  private ttl(r: DateRange): number {
    return r.to >= todayKey(this.tz) ? 2 * this.ctx.cfg.cacheTtlSeconds * 1000 : 30 * MIN;
  }

  private async rangeSpecies(r: DateRange): Promise<UpstreamSpeciesSummary[]> {
    return this.ctx.cache.wrap(`range-species:${r.from}:${r.to}`, this.ttl(r), async () => {
      const raw = await this.ctx.client.getJson(
        paths.speciesSummary(),
        { start_date: r.from, end_date: r.to },
        { timeoutMs: 35_000 },
      );
      const rows = parseArray(raw, upstreamSpeciesSummarySchema).filter((x) => x.scientific_name && x.count > 0);
      for (const row of rows) this.ctx.registry.register(row.scientific_name);
      return rows;
    });
  }

  async summary(period: StatsPeriod, r: DateRange): Promise<StatsSummary> {
    const prev = this.previousRange(period, r);
    const [cur, previous, lifetime] = await Promise.all([
      this.rangeSpecies(r),
      prev ? this.rangeSpecies(prev).catch(() => null) : Promise.resolve(null),
      this.data.lifetimeSpecies(),
    ]);
    const sum = (rows: UpstreamSpeciesSummary[]) => rows.reduce((n, x) => n + Math.max(0, Math.round(x.count)), 0);
    return {
      from: r.from,
      to: r.to,
      totalDetections: sum(cur),
      uniqueSpecies: cur.length,
      lifetimeSpecies: lifetime.filter((x) => x.count > 0).length,
      previous:
        prev && previous
          ? { from: prev.from, to: prev.to, totalDetections: sum(previous), uniqueSpecies: previous.length }
          : null,
    };
  }

  private async dailyCounts(r: DateRange): Promise<Map<string, number>> {
    return this.ctx.cache.wrap(`daily-counts:${r.from}:${r.to}`, this.ttl(r), async () => {
      const raw = await this.ctx.client.getJson(paths.timeDaily(), { start_date: r.from, end_date: r.to }, { timeoutMs: 35_000 });
      const parsed = upstreamTimeDailySchema.parse(raw ?? {});
      const m = new Map<string, number>();
      for (const d of parsed.data) m.set(d.date, (m.get(d.date) ?? 0) + Math.max(0, Math.round(d.count)));
      return m;
    });
  }

  async daily(r: DateRange): Promise<DailyStats> {
    const [counts, first] = await Promise.all([this.dailyCounts(r), this.firstEverDate().catch(() => undefined)]);
    const today = todayKey(this.tz);
    const days: DailyStats["days"] = [];
    for (let k = r.from; k <= r.to; k = addDays(k, 1)) {
      // Before the station's first detection or in the future: no data (not zero).
      const noData = k > today || (first !== undefined && k < first);
      days.push({ date: k, count: noData ? null : (counts.get(k) ?? 0) });
    }
    return { from: r.from, to: r.to, days };
  }

  async monthly(r: DateRange): Promise<MonthlyStats> {
    const counts = await this.dailyCounts(r);
    const months = new Map<string, number>();
    for (let k = `${r.from.slice(0, 7)}-01`; k <= r.to; k = shiftMonths(k, 1)) months.set(k.slice(0, 7), 0);
    for (const [date, c] of counts) {
      const m = date.slice(0, 7);
      if (months.has(m)) months.set(m, (months.get(m) ?? 0) + c);
    }
    return { from: r.from, to: r.to, months: [...months].map(([month, count]) => ({ month, count })) };
  }

  async hourly(r: DateRange): Promise<HourlyStats> {
    return this.ctx.cache.wrap(`hourly:${r.from}:${r.to}`, this.ttl(r), async () => {
      const raw = await this.ctx.client.getJson(
        paths.timeHourlyDistribution(),
        { start_date: r.from, end_date: r.to },
        { timeoutMs: 35_000 },
      );
      const hours = new Array<number>(24).fill(0);
      for (const row of upstreamHourlyDistributionSchema.parse(raw)) {
        if (row.hour >= 0 && row.hour < 24) hours[row.hour] = Math.max(0, Math.round(row.count));
      }
      return { from: r.from, to: r.to, hours };
    });
  }

  async species(r: DateRange, limit: number): Promise<SpeciesRanking> {
    const rows = await this.rangeSpecies(r);
    const sorted = [...rows].sort((a, b) => b.count - a.count || a.scientific_name.localeCompare(b.scientific_name));
    await this.ctx.registry.classify(sorted.slice(0, limit).map((x) => x.scientific_name));
    return {
      from: r.from,
      to: r.to,
      species: sorted.slice(0, limit).map((x) => {
        const id = this.ctx.registry.register(x.scientific_name);
        return {
          id,
          scientificName: x.scientific_name,
          names: this.ctx.names.names(x.scientific_name, x.common_name),
          category: this.ctx.registry.categoryOf(x.scientific_name),
          imageUrl: `/api/v1/species/${id}/image`,
          count: Math.max(0, Math.round(x.count)),
          firstAt: normaliseInstant(x.first_heard, this.tz),
          lastAt: normaliseInstant(x.last_heard, this.tz),
          avgConfidence:
            x.avg_confidence !== undefined ? Math.min(1, Math.max(0, Math.round(x.avg_confidence * 1000) / 1000)) : undefined,
        };
      }),
    };
  }

  /** Heatmap of weekday × hour. Long ranges are limited to the most recent 366 days. */
  async heatmap(r: DateRange): Promise<Heatmap> {
    const from = daySpan(r.from, r.to) > MAX_HEATMAP_DAYS ? addDays(r.to, -(MAX_HEATMAP_DAYS - 1)) : r.from;
    return this.ctx.cache.wrap(`heatmap:${from}:${r.to}`, Math.max(this.ttl(r), 5 * MIN), async () => {
      const raw = await this.ctx.client.getJson(paths.timeHeatmap(), { start_date: from, end_date: r.to }, { timeoutMs: 35_000 });
      const h = upstreamHeatmapSchema.parse(raw ?? {});
      const rows = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
      const res = h.slotResolutionMinutes > 0 ? h.slotResolutionMinutes : 60;
      const n = Math.min(h.cells.dateIndex.length, h.cells.slot.length, h.cells.count.length);
      for (let i = 0; i < n; i++) {
        const date = h.dates[h.cells.dateIndex[i]!];
        if (!date) continue;
        const hour = Math.floor((h.cells.slot[i]! * res) / 60);
        if (hour < 0 || hour > 23) continue;
        rows[weekdayMon0(date)]![hour]! += Math.max(0, Math.round(h.cells.count[i]!));
      }
      return { from, to: r.to, rows };
    });
  }

  async discoveries(r: DateRange): Promise<Discoveries> {
    const rows = await this.data.newSpecies(r.from, r.to);
    return {
      from: r.from,
      to: r.to,
      species: rows
        .filter((x) => x.first_heard_date)
        .map((x) => {
          const id = this.ctx.registry.register(x.scientific_name);
          return {
            id,
            scientificName: x.scientific_name,
            names: this.ctx.names.names(x.scientific_name, x.common_name),
            imageUrl: `/api/v1/species/${id}/image`,
            firstDetectedAt: zonedToIso(x.first_heard_date, "12:00:00", this.tz).slice(0, 10),
            count: x.count_in_period !== undefined ? Math.max(0, Math.round(x.count_in_period)) : undefined,
          };
        }),
    };
  }
}
