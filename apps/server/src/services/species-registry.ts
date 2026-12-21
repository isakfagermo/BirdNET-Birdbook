import type { FastifyBaseLogger } from "fastify";
import { speciesIdFromScientificName, type SoundCategory } from "@companion/shared";
import { paths, UpstreamError, type BirdnetClient } from "../upstream/client.js";
import { upstreamTaxonomyTreeSchema } from "../adapters/birdnet/schemas.js";

/**
 * Maps stable species ids (slugs of scientific names) to scientific names for
 * species that have actually been detected at this station. This is the
 * allow-list for every species-scoped request (images, details).
 *
 * Also classifies sound classes as "bird" or "other" using BirdNET-Go's
 * embedded taxonomy so non-bird classes never appear in the bird encyclopedia.
 */
export class SpeciesRegistry {
  private byId = new Map<string, string>();
  private category = new Map<string, SoundCategory>();
  private taxonomy = new Map<string, { order?: string; family?: string; familyCommon?: string }>();
  private pendingTaxonomy = new Map<string, Promise<void>>();

  constructor(
    private readonly client: BirdnetClient,
    private readonly log: FastifyBaseLogger,
  ) {}

  register(scientificName: string): string {
    const id = speciesIdFromScientificName(scientificName);
    if (id && !this.byId.has(id)) this.byId.set(id, scientificName);
    return id;
  }

  resolve(id: string): string | undefined {
    return this.byId.get(id);
  }

  has(scientificName: string): boolean {
    return this.byId.get(speciesIdFromScientificName(scientificName)) === scientificName;
  }

  get size() {
    return this.byId.size;
  }

  /** Synchronous best-effort category; refined once taxonomy has been looked up. */
  categoryOf(scientificName: string): SoundCategory {
    const known = this.category.get(scientificName);
    if (known) return known;
    void this.lookupTaxonomy(scientificName);
    return heuristicCategory(scientificName);
  }

  taxonomyOf(scientificName: string) {
    return this.taxonomy.get(scientificName);
  }

  /** Classify a batch (awaits lookups, bounded by the client's concurrency limiter). */
  async classify(names: string[]): Promise<void> {
    await Promise.all(names.filter((n) => !this.category.has(n)).map((n) => this.lookupTaxonomy(n)));
  }

  private lookupTaxonomy(scientificName: string): Promise<void> {
    const existing = this.pendingTaxonomy.get(scientificName);
    if (existing) return existing;
    const p = (async () => {
      try {
        const raw = await this.client.getJson(paths.taxonomyTree(scientificName));
        const t = upstreamTaxonomyTreeSchema.parse(raw ?? {});
        if (t.class) this.category.set(scientificName, t.class.toLowerCase() === "aves" ? "bird" : "other");
        else this.category.set(scientificName, heuristicCategory(scientificName));
        this.taxonomy.set(scientificName, { order: t.order, family: t.family, familyCommon: t.familyCommon });
      } catch (err) {
        if (err instanceof UpstreamError && err.status === 404) {
          this.category.set(scientificName, heuristicCategory(scientificName));
        } else {
          this.log.debug({ err: (err as Error).message }, "taxonomy lookup failed");
        }
      } finally {
        this.pendingTaxonomy.delete(scientificName);
      }
    })();
    this.pendingTaxonomy.set(scientificName, p);
    return p;
  }
}

/**
 * Binomial Latin names ("Genus species") are assumed to be animals/birds;
 * BirdNET sound-event classes ("Dog", "Engine", "Human vocal", "Siren") are "other".
 */
const NON_BIRD_CLASSES = new Set([
  "dog", "engine", "environmental", "fireworks", "gun", "human non-vocal", "human vocal", "human whistle",
  "noise", "power tools", "siren", "church bell", "church_bell", "chainsaw", "car", "train", "airplane",
]);
export function heuristicCategory(scientificName: string): SoundCategory {
  const s = scientificName.trim();
  if (NON_BIRD_CLASSES.has(s.toLowerCase())) return "other";
  return /^[A-Z][a-z]+ [a-z][a-z-]+( [a-z][a-z-]+)?$/.test(s) ? "bird" : "other";
}
