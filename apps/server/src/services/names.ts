import type { FastifyBaseLogger } from "fastify";
import type { SpeciesNames } from "@companion/shared";
import { paths, type BirdnetClient } from "../upstream/client.js";

/**
 * Localised common names, independent of BirdNET-Go's configured locale.
 *
 * BirdNET-Go publishes per-locale dictionaries ({ "Parus major": "kjøttmeis" })
 * generated from the same dataset it uses itself. We fetch English and
 * Norwegian Bokmål once and refresh daily. If a dictionary is unavailable,
 * we fall back to the common name upstream returned (station locale), then
 * the scientific name.
 */
type Dict = Map<string, string>;

const MAX_NAME_LENGTH = 120;

/**
 * Norwegian names for species BirdNET-Go has not translated. Its Bokmål list
 * carries the English name for those ("Lesser Redpoll"), so an entry equal to
 * the English name counts as missing. Used only then; BirdNET-Go's own name
 * always wins. Limited to birds that occur in Norway.
 */
export const NB_FALLBACK_NAMES: Readonly<Record<string, string>> = {
  "Acanthis cabaret": "brunsisik",
  "Acanthis hornemanni": "polarsisik",
};

function capitaliseFirst(s: string): string {
  if (!s) return s;
  return s.charAt(0).toLocaleUpperCase("nb-NO") + s.slice(1);
}

/** Remove control characters and clamp length. Names are rendered as text, but stay defensive. */
export function cleanName(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, MAX_NAME_LENGTH);
}

export class NameService {
  private dicts: Record<"en" | "nb", Dict> = { en: new Map(), nb: new Map() };
  private loadedAt = 0;
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly client: BirdnetClient,
    private readonly log: FastifyBaseLogger,
  ) {}

  async start(): Promise<void> {
    await this.refresh();
    this.timer = setInterval(() => void this.refresh(), 24 * 60 * 60_000);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  get ready(): boolean {
    return this.loadedAt > 0;
  }

  async refresh(): Promise<void> {
    for (const locale of ["en", "nb"] as const) {
      try {
        const raw = await this.client.getJson<Record<string, unknown>>(paths.speciesDictionary(locale), undefined, {
          timeoutMs: 30_000,
        });
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
        const m: Dict = new Map();
        for (const [sci, name] of Object.entries(raw)) {
          if (typeof name === "string" && sci.length <= MAX_NAME_LENGTH) m.set(sci, cleanName(name));
        }
        if (m.size > 0) this.dicts[locale] = m;
      } catch (err) {
        this.log.warn({ locale, err: (err as Error).message }, "could not load species dictionary; will retry");
        // Retry sooner if we have nothing yet.
        if (this.dicts[locale].size === 0) setTimeout(() => void this.refresh(), 5 * 60_000).unref();
      }
    }
    if (this.dicts.en.size || this.dicts.nb.size) this.loadedAt = Date.now();
  }

  /** True if the scientific name exists in the dictionary (used to allow-list image lookups). */
  isKnown(scientificName: string): boolean {
    return this.dicts.en.has(scientificName) || this.dicts.nb.has(scientificName);
  }

  names(scientificName: string, upstreamCommonName?: string): SpeciesNames {
    const fallback = cleanName(upstreamCommonName || "") || scientificName;
    const en = this.dicts.en.get(scientificName) || fallback;
    const listed = this.dicts.nb.get(scientificName);
    const untranslated = !listed || listed.toLocaleLowerCase("en") === en.toLocaleLowerCase("en");
    const nb = untranslated ? NB_FALLBACK_NAMES[scientificName] : listed;
    const out: SpeciesNames = { en: capitaliseFirst(en) };
    if (nb) out.nb = capitaliseFirst(nb);
    return out;
  }
}
