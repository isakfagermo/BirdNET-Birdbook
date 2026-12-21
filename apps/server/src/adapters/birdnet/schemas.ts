import { z } from "zod";

/**
 * Lenient runtime schemas for the subset of BirdNET-Go fields we consume.
 * Unknown fields are DROPPED (z.object strips by default), so nothing
 * unexpected (coordinates, source names, comments, file paths) can leak
 * through to visitors even if upstream adds fields later.
 */

const str = z.string().catch("");
const optStr = z.string().optional().catch(undefined);
const num = z.number().catch(0);
const optNum = z.number().optional().catch(undefined);
const optBool = z.boolean().optional().catch(undefined);

export const upstreamDetectionSchema = z.object({
  id: z.union([z.number(), z.string()]).transform((v) => String(v)),
  date: str,
  time: str,
  timestamp: optStr,
  beginTime: optStr,
  endTime: optStr,
  scientificName: str,
  commonName: str,
  confidence: num,
  clipName: optStr,
  spectrogramOnly: optBool,
  modelType: optStr,
  verified: optStr,
  locked: optBool,
  unlikely: optBool,
  isNewSpecies: optBool,
});
export type UpstreamDetection = z.infer<typeof upstreamDetectionSchema>;

export const upstreamDetectionPageSchema = z.object({
  data: z.array(z.unknown()).catch([]),
  total: num,
  limit: optNum,
  offset: optNum,
});

export const upstreamDailySpeciesSchema = z.object({
  scientific_name: str,
  common_name: str,
  count: num,
  hourly_counts: z.array(z.number()).optional().catch(undefined),
  max_confidence: optNum,
  first_heard: optStr,
  latest_heard: optStr,
  is_new_species: optBool,
});
export type UpstreamDailySpecies = z.infer<typeof upstreamDailySpeciesSchema>;

export const upstreamSpeciesSummarySchema = z.object({
  scientific_name: str,
  common_name: str,
  count: num,
  first_heard: optStr,
  last_heard: optStr,
  avg_confidence: optNum,
  max_confidence: optNum,
});
export type UpstreamSpeciesSummary = z.infer<typeof upstreamSpeciesSummarySchema>;

export const upstreamNewSpeciesSchema = z.object({
  scientific_name: str,
  common_name: str,
  first_heard_date: str,
  count_in_period: optNum,
});

export const upstreamTimeDailySchema = z.object({
  data: z
    .array(z.object({ date: str, count: num }))
    .nullable()
    .catch([])
    .transform((v) => v ?? []),
  total: optNum,
});

export const upstreamHourlyDistributionSchema = z
  .array(z.object({ hour: num, count: num }))
  .catch([]);

export const upstreamHeatmapSchema = z.object({
  dates: z.array(z.string()).catch([]),
  slotResolutionMinutes: z.number().catch(60),
  cells: z
    .object({
      dateIndex: z.array(z.number()).catch([]),
      slot: z.array(z.number()).catch([]),
      count: z.array(z.number()).catch([]),
    })
    .catch({ dateIndex: [], slot: [], count: [] }),
});

export const upstreamSpeciesStatsSchema = z.object({
  scientificName: optStr,
  count: num,
  firstHeard: z.string().nullable().optional().catch(undefined),
  lastHeard: z.string().nullable().optional().catch(undefined),
  avgConfidence: z.number().nullable().optional().catch(undefined),
});

/** /species: lat/lon inside `rarity` are dropped by not being listed. */
export const upstreamSpeciesInfoSchema = z.object({
  scientific_name: optStr,
  common_name: optStr,
  rarity: z
    .object({ status: optStr })
    .optional()
    .catch(undefined),
  taxonomy: z
    .object({
      class: optStr,
      order: optStr,
      family: optStr,
      family_common: optStr,
    })
    .optional()
    .catch(undefined),
});

export const upstreamTaxonomyTreeSchema = z
  .object({
    class: optStr,
    order: optStr,
    family: optStr,
    family_common: optStr,
  })
  .passthrough()
  .transform((v) => {
    // The tree may be nested or flat depending on version; search for "class".
    const flat: Record<string, unknown> = v;
    const pick = (k: string): string | undefined => {
      if (typeof flat[k] === "string") return flat[k] as string;
      // Current BirdNET-Go nests the ranks under "taxonomy_tree"; older shapes used "taxonomy".
      for (const nest of ["taxonomy_tree", "taxonomy"]) {
        const t = flat[nest] as Record<string, unknown> | undefined;
        if (t && typeof t === "object" && typeof t[k] === "string") return t[k] as string;
      }
      return undefined;
    };
    return { class: pick("class"), order: pick("order"), family: pick("family"), familyCommon: pick("family_common") };
  });

export const upstreamImageInfoSchema = z.object({
  authorName: optStr,
  authorURL: optStr,
  licenseName: optStr,
  licenseURL: optStr,
  sourceProvider: optStr,
});

/** SSE `detection` event. Coordinates and source are intentionally not listed (dropped). */
export const upstreamSseDetectionSchema = z.object({
  id: z.union([z.number(), z.string()]).transform((v) => String(v)),
  date: str,
  time: str,
  scientificName: str,
  commonName: str,
  confidence: num,
  clipName: optStr,
  beginTime: optStr,
  endTime: optStr,
  verified: optStr,
  isNewSpecies: optBool,
});

/** SSE `pending` event entries. sourceID / source are intentionally not listed. */
export const upstreamPendingSchema = z
  .array(
    z.object({
      scientificName: str,
      status: str,
      firstDetected: optNum,
      lastUpdated: optNum,
    }),
  )
  .catch([]);

export const upstreamHlsStartSchema = z.object({
  status: optStr,
  stream_token: z.string().regex(/^[A-Za-z0-9]{8,128}$/),
  playlist_ready: optBool,
});

export const upstreamAudioLevelSchema = z.object({
  type: optStr,
  levels: z
    .record(
      z.string(),
      z.object({
        level: z.number().catch(0),
        clipping: z.boolean().catch(false),
      }),
    )
    .catch({}),
});

export const upstreamStreamSourcesSchema = z.object({
  sources: z
    .array(z.object({ id: z.string(), type: optStr, state: optStr }))
    .catch([]),
});
