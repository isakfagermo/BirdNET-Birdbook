import type { FastifyBaseLogger } from "fastify";
import { TtlCache } from "../utils/cache.js";
import { Semaphore } from "../utils/semaphore.js";
import { cleanName } from "./names.js";

/**
 * Optional species descriptions from Wikipedia (BirdNET-Go has no description
 * endpoint). Only ever called for scientific names already on the station's
 * species allow-list, against a fixed set of hosts. Text is plain (no HTML) and
 * is attributed with a link to the source article (CC BY-SA).
 *
 * Disable with ENABLE_DESCRIPTIONS=false for fully offline installations.
 */
export interface Description {
  text: string;
  url: string;
  source: "Wikipedia";
}

const HOSTS = { en: "en.wikipedia.org", nb: "no.wikipedia.org" } as const;
const MAX_BYTES = 256 * 1024;
const MAX_TEXT = 1400;

function cleanText(s: string): string {
  // eslint-disable-next-line no-control-regex
  const t = s.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "").trim();
  if (t.length <= MAX_TEXT) return t;
  const cut = t.slice(0, MAX_TEXT);
  const lastStop = cut.lastIndexOf(". ");
  return (lastStop > 400 ? cut.slice(0, lastStop + 1) : cut) + "…";
}

export class DescriptionService {
  private cache = new TtlCache(2000);
  private sem = new Semaphore(2, 50);

  constructor(
    private readonly enabled: boolean,
    private readonly log: FastifyBaseLogger,
  ) {}

  async get(scientificName: string, locale: "en" | "nb"): Promise<Description | undefined> {
    if (!this.enabled) return undefined;
    const key = `${locale}:${scientificName}`;
    const cached = this.cache.get<Description | null>(key);
    if (cached !== undefined) return cached ?? undefined;
    try {
      const d = await this.sem.run(() => this.fetchSummary(scientificName, locale));
      this.cache.set(key, d ?? null, d ? 7 * 86400_000 : 86400_000);
      return d;
    } catch (err) {
      this.log.debug({ err: (err as Error).message, locale }, "description lookup failed");
      this.cache.set(key, null, 30 * 60_000);
      return undefined;
    }
  }

  private async fetchSummary(scientificName: string, locale: "en" | "nb"): Promise<Description | undefined> {
    const host = HOSTS[locale];
    const title = encodeURIComponent(scientificName.replace(/ /g, "_"));
    const url = new URL(`https://${host}/api/rest_v1/page/summary/${title}?redirect=true`);
    const res = await fetch(url, {
      headers: {
        accept: "application/json",
        // Wikimedia asks automated clients to identify themselves; no personal data.
        "user-agent": "BirdNET-Companion/0.1 (self-hosted birdwatching PWA)",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(8000),
    });
    // Only accept responses from the expected host (redirects stay on-wiki).
    if (new URL(res.url).host !== host) {
      await res.body?.cancel();
      return undefined;
    }
    if (!res.ok) {
      await res.body?.cancel();
      return undefined;
    }
    const len = Number(res.headers.get("content-length") ?? "0");
    if (len > MAX_BYTES) {
      await res.body?.cancel();
      return undefined;
    }
    const text = await res.text();
    if (text.length > MAX_BYTES) return undefined;
    const j = JSON.parse(text) as {
      type?: string;
      extract?: string;
      content_urls?: { desktop?: { page?: string } };
    };
    if (j.type !== "standard" || typeof j.extract !== "string" || j.extract.length < 40) return undefined;
    const page = j.content_urls?.desktop?.page;
    let pageUrl = `https://${host}/wiki/${title}`;
    if (typeof page === "string") {
      try {
        const u = new URL(page);
        if (u.protocol === "https:" && u.host === host) pageUrl = u.toString();
      } catch {
        /* keep default */
      }
    }
    return { text: cleanText(j.extract), url: pageUrl, source: "Wikipedia" };
  }
}

export { cleanName };
