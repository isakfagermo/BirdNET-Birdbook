import type { FastifyBaseLogger } from "fastify";
import { z } from "zod";
import type { Detection } from "@companion/shared";
import { paths, type BirdnetClient } from "../upstream/client.js";
import { TtlCache } from "../utils/cache.js";

/**
 * Knows which recordings BirdNET-Go has deleted.
 *
 * BirdNET-Go's clip retention removes audio files from disk but keeps the
 * detection (and its clip name) in the database, so the API cannot tell us a
 * clip is gone. With the "age" policy a clip older than `maxAge` is deleted
 * unless it is one of the newest `minClips` clips of its species, or locked.
 *
 * Rather than re-implement that policy (and drift from it), we read the
 * retention settings to know which clips *could* be gone, check those few
 * with a one-byte request, and remember the answer:
 *   - deleted: remembered for good (files never come back)
 *   - present: re-checked after 30 minutes (newer clips can push it out)
 * Any 404 from the audio endpoint is also remembered, whatever the policy.
 */

/** The clip was removed by BirdNET-Go's retention cleanup. */
export class RecordingDeletedError extends Error {}

export type RetentionPolicy = "none" | "age" | "usage";

export interface Retention {
  policy: RetentionPolicy;
  maxAgeMs?: number;
  minClips?: number;
}

const retentionSchema = z
  .object({
    policy: z.string().max(20).optional(),
    maxAge: z.string().max(20).optional(),
    minClips: z.number().int().min(0).max(1_000_000).optional(),
  })
  .partial();

const audioSettingsSchema = z.object({ export: z.object({ retention: retentionSchema.optional() }).partial().optional() }).partial();

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const PRESENT_TTL_MS = 30 * 60_000;
const RETENTION_TTL_MS = HOUR;
/** Clips this close to the age limit are checked too (BirdNET-Go cleans up on an interval). */
const AGE_MARGIN_MS = DAY;
/** Under the disk-usage policy any clip can go; only clips older than this are checked. */
const USAGE_CHECK_AFTER_MS = 6 * HOUR;
const MAX_PROBES_PER_CALL = 60;
const PROBE_CONCURRENCY = 4;
const MAX_REMEMBERED = 50_000;

/** BirdNET-Go durations: "30d", "720h", "2w", "6m" (months), "1y". */
export function parseRetentionAge(value: string | undefined): number | undefined {
  const m = /^\s*(\d{1,6})\s*([hdwmy])\s*$/i.exec(value ?? "");
  if (!m) return undefined;
  const n = Number(m[1]);
  const unit = { h: HOUR, d: DAY, w: 7 * DAY, m: 30 * DAY, y: 365 * DAY }[m[2]!.toLowerCase() as "h" | "d" | "w" | "m" | "y"];
  return n > 0 ? n * unit : undefined;
}

export function parseRetention(raw: unknown): Retention {
  const r = audioSettingsSchema.safeParse(raw);
  const ret = r.success ? r.data.export?.retention : undefined;
  const policy = (ret?.policy ?? "").toLowerCase();
  if (policy === "age") return { policy: "age", maxAgeMs: parseRetentionAge(ret?.maxAge), minClips: ret?.minClips };
  if (policy === "usage") return { policy: "usage", minClips: ret?.minClips };
  return { policy: "none" };
}

export class ClipAvailability {
  private readonly gone = new Set<string>();
  private readonly present = new TtlCache(20_000);
  private readonly settings = new TtlCache(4);

  constructor(
    private readonly client: BirdnetClient,
    private readonly log: FastifyBaseLogger,
  ) {}

  /** Retention settings from BirdNET-Go (only the retention fields are kept). */
  async retention(): Promise<Retention> {
    return this.settings.wrap("retention", RETENTION_TTL_MS, async () => {
      try {
        return parseRetention(await this.client.getJson(paths.audioSettings(), undefined, { timeoutMs: 5000 }));
      } catch (err) {
        this.log.debug({ err: (err as Error).message }, "clip retention settings unavailable");
        return { policy: "none" } satisfies Retention;
      }
    });
  }

  markGone(id: string): void {
    if (this.gone.size >= MAX_REMEMBERED) {
      const first = this.gone.values().next().value;
      if (first !== undefined) this.gone.delete(first);
    }
    this.gone.add(id);
    this.present.delete(id);
  }

  isGone(id: string): boolean {
    return this.gone.has(id);
  }

  /** Copies of the detections with deleted clips marked "unavailable". Never throws. */
  async annotate(items: Detection[], now = Date.now()): Promise<Detection[]> {
    try {
      const retention = await this.retention();
      const checkOlderThan =
        retention.policy === "age" && retention.maxAgeMs
          ? Math.max(HOUR, retention.maxAgeMs - AGE_MARGIN_MS)
          : retention.policy === "usage"
            ? USAGE_CHECK_AFTER_MS
            : undefined;
      if (checkOlderThan !== undefined) {
        const candidates = items
          .filter(
            (d) =>
              d.recordingStatus === "available" &&
              !this.gone.has(d.id) &&
              this.present.get(d.id) === undefined &&
              now - (Date.parse(d.timestamp) || now) > checkOlderThan,
          )
          .slice(0, MAX_PROBES_PER_CALL);
        await this.probeAll(candidates.map((d) => d.id));
      }
    } catch (err) {
      this.log.debug({ err: (err as Error).message }, "clip availability check failed");
    }
    return this.overlay(items);
  }

  /** Cheap, synchronous: apply what is already known. */
  overlay(items: Detection[]): Detection[] {
    return items.map((d) => this.overlayOne(d));
  }

  overlayOne(d: Detection): Detection {
    return d.recordingStatus === "available" && this.gone.has(d.id) ? { ...d, recordingStatus: "unavailable" } : d;
  }

  private async probeAll(ids: string[]): Promise<void> {
    let next = 0;
    const worker = async () => {
      while (next < ids.length) await this.probe(ids[next++]!);
    };
    await Promise.all(Array.from({ length: Math.min(PROBE_CONCURRENCY, ids.length) }, worker));
  }

  /** One-byte request for the clip. Unknown outcomes (errors, 5xx) leave it as available. */
  private async probe(id: string): Promise<void> {
    try {
      const res = await this.client.getMedia(paths.audio(id), { range: "bytes=0-0", timeoutMs: 8000 });
      res.body?.destroy();
      if (res.status === 404 || res.status === 410) this.markGone(id);
      else if (res.status === 200 || res.status === 206) this.present.set(id, true, PRESENT_TTL_MS);
    } catch {
      /* unknown: keep showing it; a failed play marks it gone */
    }
  }
}
