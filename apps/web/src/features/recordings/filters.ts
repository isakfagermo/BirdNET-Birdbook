import { SPECIES_ID_PATTERN } from "@companion/shared/ids";
import type { DetectionFilters } from "@/api/queries";

export const SORTS = ["newest", "oldest", "confidence"] as const;
export type RecordingSort = (typeof SORTS)[number];
export const CONFIDENCE_STEPS = [0, 0.5, 0.7, 0.8, 0.9] as const;
export const MAX_SPECIES_FILTER = 10;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface RecordingFilterState {
  date?: string;
  from?: string;
  to?: string;
  species: string[];
  minConfidence: number;
  sort: RecordingSort;
}

/** Parses URL search params defensively: anything malformed is ignored. */
export function parseFilters(params: URLSearchParams): RecordingFilterState {
  const date = params.get("date") ?? undefined;
  let from = params.get("from") ?? undefined;
  let to = params.get("to") ?? undefined;
  const species = (params.get("species") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => SPECIES_ID_PATTERN.test(s));
  const min = Number(params.get("min") ?? "0");
  const sort = params.get("sort");
  if (from && !DATE_RE.test(from)) from = undefined;
  if (to && !DATE_RE.test(to)) to = undefined;
  if (from && to && from > to) [from, to] = [to, from];
  return {
    date: date && DATE_RE.test(date) ? date : undefined,
    from: date ? undefined : from,
    to: date ? undefined : to,
    species: [...new Set(species)].slice(0, MAX_SPECIES_FILTER),
    minConfidence: Number.isFinite(min) && min > 0 && min <= 1 ? min : 0,
    sort: (SORTS as readonly string[]).includes(sort ?? "") ? (sort as RecordingSort) : "newest",
  };
}

export function filtersToParams(f: RecordingFilterState): URLSearchParams {
  const p = new URLSearchParams();
  if (f.date) p.set("date", f.date);
  else {
    if (f.from) p.set("from", f.from);
    if (f.to) p.set("to", f.to);
  }
  if (f.species.length) p.set("species", f.species.join(","));
  if (f.minConfidence > 0) p.set("min", String(f.minConfidence));
  if (f.sort !== "newest") p.set("sort", f.sort);
  return p;
}

export function toQuery(f: RecordingFilterState): DetectionFilters {
  return {
    date: f.date,
    from: f.from,
    to: f.to,
    species: f.species.length ? f.species : undefined,
    minConfidence: f.minConfidence > 0 ? f.minConfidence : undefined,
    sort: f.sort,
    pageSize: 30,
  };
}

export function hasActiveFilters(f: RecordingFilterState): boolean {
  return !!(f.date || f.from || f.to || f.species.length || f.minConfidence > 0);
}
