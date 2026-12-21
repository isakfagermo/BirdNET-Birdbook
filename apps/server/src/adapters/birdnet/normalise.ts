import type { Detection, RecordingStatus, VerificationStatus } from "@companion/shared";
import { normaliseInstant, zonedToIso } from "../../utils/time.js";
import type { NameService } from "../../services/names.js";
import type { SpeciesRegistry } from "../../services/species-registry.js";
import { upstreamDetectionSchema, upstreamSseDetectionSchema } from "./schemas.js";

export interface NormaliseDeps {
  names: NameService;
  registry: SpeciesRegistry;
  timezone: string;
}

export function verificationFrom(v: string | undefined): VerificationStatus {
  switch (v) {
    case "correct":
      return "confirmed";
    case "false_positive":
      return "rejected";
    case "unverified":
    case "":
    case undefined:
      return "unreviewed";
    default:
      return "unknown";
  }
}

function clampConfidence(c: number): number {
  if (!Number.isFinite(c)) return 0;
  // Defensive: some sources report percentages.
  const v = c > 1 ? c / 100 : c;
  return Math.min(1, Math.max(0, Math.round(v * 1000) / 1000));
}

function recordingStatus(clipName: string | undefined, spectrogramOnly: boolean | undefined): RecordingStatus {
  if (!clipName) return "unavailable";
  if (spectrogramOnly) return "unavailable";
  return "available";
}

/** Upstream REST detection -> public Detection. Returns undefined for unusable rows. */
export function normaliseDetection(raw: unknown, deps: NormaliseDeps): Detection | undefined {
  const parsed = upstreamDetectionSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  const d = parsed.data;
  if (!/^[0-9]{1,18}$/.test(d.id) || d.id === "0" || !d.scientificName) return undefined;
  const scientificName = d.scientificName.slice(0, 120);
  const speciesId = deps.registry.register(scientificName);
  const timestamp =
    normaliseInstant(d.timestamp, deps.timezone) ??
    (d.date ? zonedToIso(d.date, d.time, deps.timezone) : undefined);
  if (!timestamp) return undefined;
  return {
    id: d.id,
    speciesId,
    scientificName,
    names: deps.names.names(scientificName, d.commonName),
    category: deps.registry.categoryOf(scientificName),
    timestamp,
    confidence: clampConfidence(d.confidence),
    verificationStatus: verificationFrom(d.verified),
    recordingStatus: recordingStatus(d.clipName, d.spectrogramOnly),
    hasSpectrogram: !!d.clipName,
    beginTime: normaliseInstant(d.beginTime, deps.timezone),
    endTime: normaliseInstant(d.endTime, deps.timezone),
  };
}

/** Upstream SSE detection -> public Detection (fallback when the REST lookup fails). */
export function normaliseSseDetection(raw: unknown, deps: NormaliseDeps): Detection | undefined {
  const parsed = upstreamSseDetectionSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  const d = parsed.data;
  if (!/^[0-9]{1,18}$/.test(d.id) || d.id === "0" || !d.scientificName || !d.date) return undefined;
  const scientificName = d.scientificName.slice(0, 120);
  return {
    id: d.id,
    speciesId: deps.registry.register(scientificName),
    scientificName,
    names: deps.names.names(scientificName, d.commonName),
    category: deps.registry.categoryOf(scientificName),
    timestamp: zonedToIso(d.date, d.time, deps.timezone),
    confidence: clampConfidence(d.confidence),
    verificationStatus: verificationFrom(d.verified),
    // The clip may still be being written when the event arrives.
    recordingStatus: d.clipName ? "pending" : "unavailable",
    hasSpectrogram: !!d.clipName,
    beginTime: normaliseInstant(d.beginTime, deps.timezone),
    endTime: normaliseInstant(d.endTime, deps.timezone),
  };
}
