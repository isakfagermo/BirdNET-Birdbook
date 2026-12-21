import type {
  Detection,
  DetectionPage,
  ImageInfo,
  SpeciesDetail,
  SpeciesSummary,
  TodayDashboard,
  TodaySpecies,
} from "@companion/shared";
import { normaliseDetection } from "../adapters/birdnet/normalise.js";
import {
  upstreamDailySpeciesSchema,
  upstreamDetectionPageSchema,
  upstreamHourlyDistributionSchema,
  upstreamImageInfoSchema,
  upstreamNewSpeciesSchema,
  upstreamSpeciesInfoSchema,
  upstreamSpeciesStatsSchema,
  upstreamSpeciesSummarySchema,
  upstreamTimeDailySchema,
  type UpstreamSpeciesSummary,
} from "../adapters/birdnet/schemas.js";
import { paths, UpstreamError } from "../upstream/client.js";
import { addDays, isoWithOffset, normaliseInstant, todayKey, zonedToIso } from "../utils/time.js";

import type { ServiceContext } from "./context.js";

/** Sort key for ISO timestamps with offsets (string order is wrong across DST changes). */
const instant = (iso: string | undefined): number => (iso ? Date.parse(iso) || 0 : 0);

export class NotFoundError extends Error {}

const MIN = 60_000;
/** Days of history before newly heard species get the "New" badge. */
const NEW_SPECIES_BASELINE_DAYS = 7;

function parseArray<T>(raw: unknown, schema: { safeParse(v: unknown): { success: boolean; data?: T } }): T[] {
  if (!Array.isArray(raw)) return [];
  const out: T[] = [];
  for (const item of raw) {
    const r = schema.safeParse(item);
    if (r.success && r.data !== undefined) out.push(r.data);
  }
  return out;
}

const speciesImagePath = (speciesId: string) => `/api/v1/species/${speciesId}/image`;

export interface DetectionQuery {
  date?: string;
  from?: string;
  to?: string;
  species?: string[]; // scientific names, validated against the registry
  minConfidence?: number; // 0..1
  sort: "newest" | "oldest" | "confidence";
  page: number;
  pageSize: number;
}

export class DataService {
  constructor(private readonly ctx: ServiceContext) {}

  private get tz() {
    return this.ctx.cfg.timezone;
  }
  private get shortTtl() {
    return this.ctx.cfg.cacheTtlSeconds * 1000;
  }
  private deps() {
    return { names: this.ctx.names, registry: this.ctx.registry, timezone: this.tz };
  }

  /* ------------------------------ Species lists ------------------------------ */

  /** Lifetime species summary (all history). Expensive upstream: cached 10 minutes. */
  async lifetimeSpecies(): Promise<UpstreamSpeciesSummary[]> {
    return this.ctx.cache.wrap(
      "lifetime-species",
      10 * MIN,
      async () => {
        const raw = await this.ctx.client.getJson(paths.speciesSummary(), undefined, { timeoutMs: 35_000 });
        const rows = parseArray(raw, upstreamSpeciesSummarySchema).filter((r) => r.scientific_name);
        for (const r of rows) this.ctx.registry.register(r.scientific_name);
        await this.ctx.registry.classify(rows.map((r) => r.scientific_name));
        return rows;
      },
      { staleOnError: true },
    );
  }

  /** Species whose first-ever detection lies in [from, to]. */
  async newSpecies(from: string, to: string) {
    return this.ctx.cache.wrap(
      `new-species:${from}:${to}`,
      to >= todayKey(this.tz) ? 5 * MIN : 60 * MIN,
      async () => {
        const raw = await this.ctx.client.getJson(paths.speciesNew(), { start_date: from, end_date: to, limit: 100 });
        return parseArray(raw, upstreamNewSpeciesSchema).filter((r) => r.scientific_name);
      },
      { staleOnError: true },
    );
  }

  /**
   * Species first heard in the last 7 days, i.e. the "New" badge. A species only counts
   * as new once the station has a week of history: on a freshly started station every
   * species is "first heard this week", which would make the badge meaningless.
   */
  private async recentlyNewSet(): Promise<Set<string>> {
    const today = todayKey(this.tz);
    try {
      const [rows, lifetime] = await Promise.all([this.newSpecies(addDays(today, -6), today), this.lifetimeSpecies()]);
      let stationStart: string | undefined;
      for (const r of lifetime) {
        const iso = normaliseInstant(r.first_heard, this.tz);
        const day = iso?.slice(0, 10);
        if (day && (!stationStart || day < stationStart)) stationStart = day;
      }
      const baselineEnd = stationStart ? addDays(stationStart, NEW_SPECIES_BASELINE_DAYS) : undefined;
      return new Set(
        rows.filter((r) => !baselineEnd || r.first_heard_date.slice(0, 10) >= baselineEnd).map((r) => r.scientific_name),
      );
    } catch {
      return new Set();
    }
  }

  async speciesList(category: "bird" | "other" | "all"): Promise<SpeciesSummary[]> {
    const [rows, newSet] = await Promise.all([this.lifetimeSpecies(), this.recentlyNewSet()]);
    const out: SpeciesSummary[] = [];
    for (const r of rows) {
      const cat = this.ctx.registry.categoryOf(r.scientific_name);
      if (category !== "all" && cat !== category) continue;
      const id = this.ctx.registry.register(r.scientific_name);
      out.push({
        id,
        scientificName: r.scientific_name,
        names: this.ctx.names.names(r.scientific_name, r.common_name),
        category: cat,
        imageUrl: speciesImagePath(id),
        totalDetections: Math.max(0, Math.round(r.count)),
        firstDetectedAt: normaliseInstant(r.first_heard, this.tz),
        lastDetectedAt: normaliseInstant(r.last_heard, this.tz),
        isNew: newSet.has(r.scientific_name),
      });
    }
    return out;
  }

  /** Resolve a public species id to a scientific name on the station allow-list. */
  async resolveSpecies(id: string): Promise<string> {
    let sci = this.ctx.registry.resolve(id);
    if (!sci) {
      await this.lifetimeSpecies();
      sci = this.ctx.registry.resolve(id);
    }
    if (!sci) throw new NotFoundError("species");
    return sci;
  }

  /* -------------------------------- Today -------------------------------- */

  private async dailySpecies(date: string) {
    const isToday = date === todayKey(this.tz);
    return this.ctx.cache.wrap(
      `daily-species:${date}`,
      isToday ? this.shortTtl : 30 * MIN,
      async () => {
        const raw = await this.ctx.client.getJson(paths.speciesDaily(), { date, limit: 500 });
        return parseArray(raw, upstreamDailySpeciesSchema).filter((r) => r.scientific_name);
      },
    );
  }

  /** Up to 1000 of the day's detections, newest first (used for per-species latest recordings). */
  private async dayDetections(date: string): Promise<Detection[]> {
    return this.ctx.cache.wrap(`day-detections:${date}`, this.shortTtl, async () => {
      const raw = await this.ctx.client.getJson(paths.detections(), {
        date,
        numResults: 1000,
        offset: 0,
        sortBy: "date_desc",
      });
      const page = upstreamDetectionPageSchema.parse(raw ?? {});
      return page.data.map((d) => normaliseDetection(d, this.deps())).filter((d): d is Detection => !!d);
    });
  }

  async recentDetections(limit = 12): Promise<Detection[]> {
    return this.ctx.cache.wrap(`recent:${limit}`, Math.min(this.shortTtl, 15_000), async () => {
      const raw = await this.ctx.client.getJson(paths.recentDetections(), { limit });
      if (!Array.isArray(raw)) return [];
      return raw.map((d) => normaliseDetection(d, this.deps())).filter((d): d is Detection => !!d);
    });
  }

  async latest(): Promise<Detection | null> {
    const recent = await this.recentDetections();
    return recent[0] ?? null;
  }

  async today(): Promise<TodayDashboard> {
    const date = todayKey(this.tz);
    const [daily, dayDetections, recent, newSet] = await Promise.all([
      this.dailySpecies(date),
      this.dayDetections(date).catch(() => [] as Detection[]),
      this.recentDetections(),
      this.recentlyNewSet(),
    ]);

    const latestRecording = new Map<string, string>();
    const lastSeen = new Map<string, string>();
    for (const d of dayDetections) {
      if (!lastSeen.has(d.scientificName)) lastSeen.set(d.scientificName, d.timestamp);
      if (d.recordingStatus === "available" && !latestRecording.has(d.scientificName)) {
        latestRecording.set(d.scientificName, d.id);
      }
    }
    await this.ctx.registry.classify(daily.map((r) => r.scientific_name));

    const species: TodaySpecies[] = daily.map((r) => {
      const id = this.ctx.registry.register(r.scientific_name);
      return {
        id,
        scientificName: r.scientific_name,
        names: this.ctx.names.names(r.scientific_name, r.common_name),
        category: this.ctx.registry.categoryOf(r.scientific_name),
        imageUrl: speciesImagePath(id),
        count: Math.max(0, Math.round(r.count)),
        firstAt: r.first_heard ? zonedToIso(date, r.first_heard, this.tz) : undefined,
        lastAt: lastSeen.get(r.scientific_name) ?? (r.latest_heard ? zonedToIso(date, r.latest_heard, this.tz) : undefined),
        isNew: newSet.has(r.scientific_name),
        latestRecordingId: latestRecording.get(r.scientific_name),
      };
    });
    // Default order: most recently heard first.
    species.sort((a, b) => instant(b.lastAt) - instant(a.lastAt));

    return {
      date,
      timezone: this.tz,
      totalDetections: species.reduce((n, s) => n + s.count, 0),
      speciesCount: species.length,
      species,
      latest: recent[0] ? this.ctx.clips.overlayOne(recent[0]) : null,
      recent: this.ctx.clips.overlay(recent.slice(0, 10)),
      generatedAt: isoWithOffset(new Date(), this.tz),
    };
  }

  /* ------------------------------ Detections ------------------------------ */

  async detection(id: string): Promise<Detection> {
    const d = await this.ctx.cache.wrap(`detection:${id}`, this.shortTtl, async () => {
      try {
        const raw = await this.ctx.client.getJson(paths.detection(id));
        const d = normaliseDetection(raw, this.deps());
        if (!d) throw new NotFoundError("detection");
        return (await this.ctx.clips.annotate([d]))[0]!;
      } catch (err) {
        if (err instanceof UpstreamError && (err.status === 404 || err.status === 400)) throw new NotFoundError("detection");
        throw err;
      }
    });
    // A clip found deleted since this was cached (e.g. a failed play) is shown as such at once.
    return this.ctx.clips.overlayOne(d);
  }

  private upstreamDetectionQuery(q: DetectionQuery, species: string | undefined, limit: number, offset: number) {
    const query: Record<string, string | number> = {
      numResults: limit,
      offset,
      sortBy: q.sort === "oldest" ? "date_asc" : q.sort === "confidence" ? "confidence_desc" : "date_desc",
    };
    if (q.date) query.date = q.date;
    else if (q.from && q.to) {
      query.start_date = q.from;
      query.end_date = q.to;
    }
    if (species) query.species = species;
    if (q.minConfidence !== undefined && q.minConfidence > 0) {
      query.confidence = `>=${Math.round(q.minConfidence * 100)}`;
    }
    return query;
  }

  async detections(q: DetectionQuery): Promise<DetectionPage> {
    const key = `detections:${JSON.stringify(q)}`;
    const result = await this.ctx.cache.wrap(key, this.shortTtl, async () => {
      const species = q.species ?? [];
      const offset = (q.page - 1) * q.pageSize;
      if (species.length <= 1) {
        const raw = await this.ctx.client.getJson(
          paths.detections(),
          this.upstreamDetectionQuery(q, species[0], q.pageSize, offset),
        );
        const page = upstreamDetectionPageSchema.parse(raw ?? {});
        const items = await this.ctx.clips.annotate(
          page.data.map((d) => normaliseDetection(d, this.deps())).filter((d): d is Detection => !!d),
        );
        const total = Math.max(0, Math.round(page.total));
        return { items, page: q.page, pageSize: q.pageSize, total, hasMore: offset + page.data.length < total };
      }
      // Several species: BirdNET-Go filters one species per query, so fetch the
      // first (offset + pageSize) rows of each and merge. Depth is bounded by validation.
      const need = offset + q.pageSize;
      const results = await Promise.all(
        species.map((s) => this.ctx.client.getJson(paths.detections(), this.upstreamDetectionQuery(q, s, need, 0))),
      );
      let total = 0;
      const merged: Detection[] = [];
      for (const raw of results) {
        const page = upstreamDetectionPageSchema.parse(raw ?? {});
        total += Math.max(0, Math.round(page.total));
        for (const d of page.data) {
          const n = normaliseDetection(d, this.deps());
          if (n) merged.push(n);
        }
      }
      merged.sort((a, b) => {
        if (q.sort === "confidence") return b.confidence - a.confidence || instant(b.timestamp) - instant(a.timestamp);
        const c = instant(a.timestamp) - instant(b.timestamp);
        return q.sort === "oldest" ? c : -c;
      });
      const items = await this.ctx.clips.annotate(merged.slice(offset, offset + q.pageSize));
      return { items, page: q.page, pageSize: q.pageSize, total, hasMore: offset + items.length < total };
    });
    return { ...result, items: this.ctx.clips.overlay(result.items) };
  }

  /* -------------------------------- Species -------------------------------- */

  async imageInfo(scientificName: string): Promise<ImageInfo | undefined> {
    const id = this.ctx.registry.register(scientificName);
    return this.ctx.cache.wrap(`image-info:${scientificName}`, 24 * 60 * MIN, async () => {
      try {
        const raw = await this.ctx.client.getJson(paths.speciesImageInfo(), { name: scientificName });
        const i = upstreamImageInfoSchema.parse(raw ?? {});
        const safeUrl = (u?: string) => {
          if (!u) return undefined;
          try {
            const url = new URL(u);
            return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : undefined;
          } catch {
            return undefined;
          }
        };
        // BirdNET-Go reports "Unknown" when a provider (e.g. Wikimedia) gives no credit: show nothing instead.
        const known = (v: string | undefined, max: number) => {
          const t = v?.trim().slice(0, max);
          return t && t.toLowerCase() !== "unknown" ? t : undefined;
        };
        return {
          url: speciesImagePath(id),
          author: known(i.authorName, 200),
          authorUrl: safeUrl(i.authorURL),
          license: known(i.licenseName, 100),
          licenseUrl: safeUrl(i.licenseURL),
          provider: i.sourceProvider?.slice(0, 40) || undefined,
        };
      } catch (err) {
        if (err instanceof UpstreamError && (err.status === 404 || err.status === 503)) return undefined;
        throw err;
      }
    });
  }

  async speciesDetail(id: string): Promise<SpeciesDetail> {
    const sci = await this.resolveSpecies(id);
    const today = todayKey(this.tz);
    const year = Number(today.slice(0, 4));
    const [lifetime, newSet, daily] = await Promise.all([
      this.lifetimeSpecies(),
      this.recentlyNewSet(),
      this.dailySpecies(today).catch(() => []),
    ]);
    const row = lifetime.find((r) => r.scientific_name === sci);

    const [stats, info, image, monthly, hourly, descEn, descNb] = await Promise.all([
      this.ctx.cache
        .wrap(`species-stats:${sci}`, 2 * MIN, async () =>
          upstreamSpeciesStatsSchema.parse((await this.ctx.client.getJson(paths.speciesStats(), { scientific_name: sci })) ?? {}),
        )
        .catch(() => undefined),
      this.ctx.cache
        .wrap(`species-info:${sci}:${today}`, 24 * 60 * MIN, async () =>
          upstreamSpeciesInfoSchema.parse((await this.ctx.client.getJson(paths.speciesInfo(), { scientific_name: sci })) ?? {}),
        )
        .catch(() => undefined),
      this.imageInfo(sci).catch(() => undefined),
      this.speciesMonthly(sci, year).catch(() => null),
      this.speciesHourly(sci, today).catch(() => null),
      this.ctx.descriptions.get(sci, "en"),
      this.ctx.descriptions.get(sci, "nb"),
    ]);

    const taxonomy = this.ctx.registry.taxonomyOf(sci);
    const descriptions: SpeciesDetail["descriptions"] = {};
    if (descEn) descriptions.en = descEn;
    if (descNb) descriptions.nb = descNb;

    const total = stats?.count ?? row?.count ?? 0;
    return {
      id,
      scientificName: sci,
      names: this.ctx.names.names(sci, row?.common_name),
      category: this.ctx.registry.categoryOf(sci),
      imageUrl: speciesImagePath(id),
      image,
      totalDetections: Math.max(0, Math.round(total)),
      firstDetectedAt: normaliseInstant(stats?.firstHeard ?? row?.first_heard, this.tz),
      lastDetectedAt: normaliseInstant(stats?.lastHeard ?? row?.last_heard, this.tz),
      isNew: newSet.has(sci),
      detectionsToday: Math.max(0, Math.round(daily.find((d) => d.scientific_name === sci)?.count ?? 0)),
      descriptions,
      family: info?.taxonomy?.family || taxonomy?.family,
      familyCommon: info?.taxonomy?.family_common || taxonomy?.familyCommon,
      order: info?.taxonomy?.order || taxonomy?.order,
      monthlyYear: year,
      monthly,
      hourly,
    };
  }

  private async speciesMonthly(sci: string, year: number): Promise<number[]> {
    return this.ctx.cache.wrap(`species-monthly:${sci}:${year}`, 15 * MIN, async () => {
      const raw = await this.ctx.client.getJson(paths.timeDaily(), {
        start_date: `${year}-01-01`,
        end_date: `${year}-12-31`,
        species: sci,
      });
      const parsed = upstreamTimeDailySchema.parse(raw ?? {});
      const months = new Array<number>(12).fill(0);
      for (const d of parsed.data) {
        const m = Number(d.date.slice(5, 7));
        if (d.date.startsWith(String(year)) && m >= 1 && m <= 12) months[m - 1]! += Math.max(0, Math.round(d.count));
      }
      return months;
    });
  }

  private async speciesHourly(sci: string, today: string): Promise<number[]> {
    return this.ctx.cache.wrap(`species-hourly:${sci}:${today}`, 30 * MIN, async () => {
      const raw = await this.ctx.client.getJson(paths.timeHourlyDistribution(), {
        start_date: addDays(today, -364),
        end_date: today,
        species: sci,
      });
      const rows = upstreamHourlyDistributionSchema.parse(raw);
      const hours = new Array<number>(24).fill(0);
      for (const r of rows) if (r.hour >= 0 && r.hour < 24) hours[r.hour] = Math.max(0, Math.round(r.count));
      return hours;
    });
  }
}
