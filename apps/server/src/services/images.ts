import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { FastifyBaseLogger } from "fastify";
import { paths, UpstreamError, type BirdnetClient } from "../upstream/client.js";
import { TtlCache } from "../utils/cache.js";

/**
 * Species photographs, served from the same BirdNET-Go endpoint its own
 * dashboard uses (`/media/species-image` forwards to `/media/image/:name`).
 *
 * Three layers keep them fast:
 *   1. memory (LRU, 48 MB)
 *   2. optional disk cache (IMAGE_CACHE_DIR) that survives restarts
 *   3. background pre-fetch of every detected species, so visitors never wait
 *      for BirdNET-Go's first-time ("cold cache") download.
 * A cached photo is refreshed after 30 days; if the refresh fails the old one
 * keeps being served.
 */

export interface SpeciesPhoto {
  type: string;
  body: Buffer;
  etag: string;
}

const ALLOWED_IMAGE_TYPES = /^image\/(jpeg|png|webp|avif|gif)$/;
const MAX_BYTES = 5 * 1024 * 1024;
const REFRESH_AFTER_MS = 30 * 24 * 60 * 60_000;
const MISSING_TTL_MS = 6 * 60 * 60_000;

interface DiskMeta {
  type: string;
  fetchedAt: number;
}

export class ImageService {
  private readonly memory = new TtlCache(400, 48 * 1024 * 1024);
  private readonly inflight = new Map<string, Promise<SpeciesPhoto | null>>();
  private dirReady: Promise<boolean> | undefined;

  constructor(
    private readonly client: BirdnetClient,
    private readonly log: FastifyBaseLogger,
    private readonly cacheDir?: string,
    /** Distinguishes stations, so photos cached for one BirdNET-Go are never served for another. */
    private readonly namespace = "",
  ) {}

  /** Photo for an allow-listed scientific name, or null when none exists. */
  async get(scientificName: string): Promise<SpeciesPhoto | null> {
    const hit = this.memory.get<SpeciesPhoto | null>(scientificName);
    if (hit !== undefined) return hit;
    const pending = this.inflight.get(scientificName);
    if (pending) return pending;
    const p = this.load(scientificName).finally(() => this.inflight.delete(scientificName));
    this.inflight.set(scientificName, p);
    return p;
  }

  /** Fetches photos that are not cached yet, two at a time. Never throws. */
  async prewarm(names: string[]): Promise<void> {
    const queue = names.filter((n) => this.memory.get(n) === undefined);
    let fetched = 0;
    const worker = async () => {
      for (let n = queue.shift(); n !== undefined; n = queue.shift()) {
        try {
          if (await this.get(n)) fetched++;
        } catch {
          /* individual failures are retried on the next run or visit */
        }
      }
    };
    await Promise.all([worker(), worker()]);
    if (fetched) this.log.info({ fetched, of: names.length }, "species photos cached");
  }

  private async load(sci: string): Promise<SpeciesPhoto | null> {
    const disk = await this.readDisk(sci);
    if (disk && Date.now() - disk.fetchedAt < REFRESH_AFTER_MS) {
      this.remember(sci, disk.photo);
      return disk.photo;
    }
    try {
      const photo = await this.fetchUpstream(sci);
      if (!photo) {
        this.memory.set(sci, null, MISSING_TTL_MS);
        return null;
      }
      this.remember(sci, photo);
      void this.writeDisk(sci, photo);
      return photo;
    } catch (err) {
      // Serve an old copy rather than nothing while BirdNET-Go is unavailable.
      if (disk) {
        this.memory.set(sci, disk.photo, 10 * 60_000, disk.photo.body.length);
        return disk.photo;
      }
      throw err;
    }
  }

  private remember(sci: string, photo: SpeciesPhoto) {
    this.memory.set(sci, photo, 24 * 60 * 60_000, photo.body.length);
  }

  private async fetchUpstream(sci: string): Promise<SpeciesPhoto | null> {
    const fetchImg = () => this.client.getMediaBuffer(paths.speciesImage(sci), { maxBytes: MAX_BYTES, timeoutMs: 20_000 });
    let res = await fetchImg();
    // BirdNET-Go downloads uncached images in the background and answers 503 meanwhile.
    for (let attempt = 0; res.status === 503 && attempt < 3; attempt++) {
      const wait = Math.min(Number(res.headers.get("retry-after")) || 2, 5);
      await new Promise((r) => setTimeout(r, wait * 1000));
      res = await fetchImg();
    }
    if (res.status === 404) return null;
    const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (res.status !== 200 || !ALLOWED_IMAGE_TYPES.test(type) || res.body.length === 0) {
      throw new UpstreamError(res.status === 503 ? 503 : 502, "image", 5);
    }
    return { type, body: res.body, etag: etagOf(res.body) };
  }

  /* --------------------------------- disk --------------------------------- */

  private fileBase(sci: string) {
    // Hashed names: the scientific name never becomes part of a path.
    return join(this.cacheDir!, createHash("sha256").update(`${this.namespace}\n${sci}`).digest("hex").slice(0, 40));
  }

  private ensureDir(): Promise<boolean> {
    if (!this.cacheDir) return Promise.resolve(false);
    this.dirReady ??= mkdir(this.cacheDir, { recursive: true, mode: 0o700 }).then(
      () => true,
      (err: Error) => {
        this.log.warn({ err: err.message }, "image cache directory is not writable; using memory only");
        return false;
      },
    );
    return this.dirReady;
  }

  private async readDisk(sci: string): Promise<{ photo: SpeciesPhoto; fetchedAt: number } | null> {
    if (!(await this.ensureDir())) return null;
    try {
      const base = this.fileBase(sci);
      const meta = JSON.parse(await readFile(`${base}.json`, "utf8")) as DiskMeta;
      if (!ALLOWED_IMAGE_TYPES.test(meta.type) || typeof meta.fetchedAt !== "number") return null;
      const body = await readFile(`${base}.img`);
      if (body.length === 0 || body.length > MAX_BYTES) return null;
      return { photo: { type: meta.type, body, etag: etagOf(body) }, fetchedAt: meta.fetchedAt };
    } catch {
      return null;
    }
  }

  private async writeDisk(sci: string, photo: SpeciesPhoto): Promise<void> {
    if (!(await this.ensureDir())) return;
    const base = this.fileBase(sci);
    try {
      // Write-then-rename so a crash never leaves a half-written image.
      await writeFile(`${base}.img.tmp`, photo.body, { mode: 0o600 });
      await rename(`${base}.img.tmp`, `${base}.img`);
      const meta: DiskMeta = { type: photo.type, fetchedAt: Date.now() };
      await writeFile(`${base}.json.tmp`, JSON.stringify(meta), { mode: 0o600 });
      await rename(`${base}.json.tmp`, `${base}.json`);
    } catch (err) {
      this.log.warn({ err: (err as Error).message }, "could not write image cache");
    }
  }
}

function etagOf(body: Buffer): string {
  return `"${createHash("sha1").update(body).digest("base64url").slice(0, 22)}"`;
}
