import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays } from "../src/utils/time.js";
import { osloDate, startGateway, startMock, waitForDictionaries, type TestEnv } from "./helpers.js";
import type { MockBirdnet } from "../src/mock/mock-birdnet.js";

interface Det {
  id: string;
  speciesId: string;
  scientificName: string;
  names: { en: string; nb?: string };
  category: string;
  timestamp: string;
  confidence: number;
  recordingStatus: string;
}

async function upstream<T>(mock: MockBirdnet, path: string): Promise<T> {
  const res = await fetch(mock.url + path);
  return (await res.json()) as T;
}

describe("gateway functionality", () => {
  let env: TestEnv;
  let mock: MockBirdnet;
  const today = osloDate();
  const yesterday = addDays(today, -1);

  beforeAll(async () => {
    mock = await startMock();
    // Guarantee activity "today" regardless of the time of day the tests run.
    mock.emitDetection({ sci: "Parus major", withClip: true, confidence: 0.93 });
    mock.emitDetection({ sci: "Cyanistes caeruleus", withClip: false, confidence: 0.81 });
    mock.emitDetection({ sci: "Dog", withClip: true, confidence: 0.7 });
    mock.emitDetection({ sci: "Rana temporaria", withClip: true, confidence: 0.77 });
    env = await startGateway({
      mockInstance: mock,
      background: true,
      env: {
        APP_NAME: "Hagefuglene",
        APP_SHORT_NAME: "Fugler",
        APP_DEFAULT_LOCALE: "nb",
        APP_THEME_COLOR: "#123456",
        MAX_PAGE_SIZE: "50",
        ENABLE_RECORDINGS: "true",
        ENABLE_DOWNLOADS: "true",
      },
    });
    await waitForDictionaries(env);
  });
  afterAll(async () => {
    await env.close();
    await mock.close();
  });

  it("/api/v1/config reflects the environment", async () => {
    const res = await env.app.inject({ method: "GET", url: "/api/v1/config" });
    expect(res.statusCode).toBe(200);
    const c = res.json();
    expect(c).toMatchObject({
      appName: "Hagefuglene",
      shortName: "Fugler",
      defaultLocale: "nb",
      detectBrowserLocale: false,
      supportedLocales: ["en", "nb"],
      timezone: "Europe/Oslo",
      themeColor: "#123456",
      features: { liveAudio: false, recordings: true, spectrograms: true, statistics: true, downloads: true },
      limits: { maxPageSize: 50 },
    });
  });

  it("/api/v1/status reports a healthy upstream", async () => {
    const res = await env.app.inject({ method: "GET", url: "/api/v1/status" });
    expect(res.statusCode).toBe(200);
    expect(res.json().upstream).toBe("ok");
  });

  describe("dashboard", () => {
    it("returns today's species with English and capitalised Norwegian names", async () => {
      const res = await env.app.inject({ method: "GET", url: "/api/v1/dashboard/today" });
      expect(res.statusCode).toBe(200);
      const d = res.json();
      expect(d.date).toBe(today);
      expect(d.timezone).toBe("Europe/Oslo");
      const tit = d.species.find((s: { id: string }) => s.id === "parus-major");
      expect(tit).toBeDefined();
      expect(tit.names).toEqual({ en: "Great Tit", nb: "Kjøttmeis" });
      expect(tit.category).toBe("bird");
      expect(tit.imageUrl).toBe("/api/v1/species/parus-major/image");
      expect(tit.count).toBeGreaterThanOrEqual(1);
      expect(tit.latestRecordingId).toMatch(/^\d+$/);
      const blue = d.species.find((s: { id: string }) => s.id === "cyanistes-caeruleus");
      expect(blue.names.nb).toBe("Blåmeis");
      // A sound class: English fallback, no Norwegian dictionary entry, never a bird.
      const dog = d.species.find((s: { id: string }) => s.id === "dog");
      expect(dog.names).toEqual({ en: "Dog" });
      expect(dog.category).toBe("other");
      expect(d.speciesCount).toBe(d.species.length);
      expect(d.totalDetections).toBe(d.species.reduce((n: number, s: { count: number }) => n + s.count, 0));
      expect(d.latest).not.toBeNull();
      expect(d.recent.length).toBeGreaterThan(0);
      // Most recently heard first.
      const lastAts = d.species.map((s: { lastAt: string }) => Date.parse(s.lastAt));
      expect([...lastAts].sort((a, b) => b - a)).toEqual(lastAts);
    });

    // GATEWAY BUG: upstream /taxonomy/tree returns {"taxonomy_tree": {"class": ...}}; the
    // gateway's schema only looks for top-level or `taxonomy.class`, so every species falls
    // back to the binomial-name heuristic and amphibians are classed as birds.
    it("classifies the frog (class Amphibia) as 'other' via BirdNET-Go's taxonomy", async () => {
      const res = await env.app.inject({ method: "GET", url: "/api/v1/dashboard/today" });
      const frog = res.json().species.find((s: { id: string }) => s.id === "rana-temporaria");
      expect(frog.category).toBe("other");
    });

    it("/detections/latest returns the newest detection", async () => {
      const d = mock.emitDetection({ sci: "Sitta europaea" });
      // The recent list is cached briefly; the newest must be at least as new as the emitted one once refreshed.
      await new Promise((r) => setTimeout(r, 5200));
      const res = await env.app.inject({ method: "GET", url: "/api/v1/detections/latest" });
      expect(res.statusCode).toBe(200);
      expect(Number(res.json().detection.id)).toBeGreaterThanOrEqual(d.id);
    });
  });

  describe("detections", () => {
    it("paginates a day's detections consistently with upstream", async () => {
      const total = mock.generator.generatedDay(yesterday).length;
      const p1 = (await env.app.inject({ method: "GET", url: `/api/v1/detections?date=${yesterday}&pageSize=5` })).json();
      const p2 = (await env.app.inject({ method: "GET", url: `/api/v1/detections?date=${yesterday}&pageSize=5&page=2` })).json();
      expect(p1.total).toBe(total);
      expect(p1.items).toHaveLength(5);
      expect(p1.page).toBe(1);
      expect(p1.pageSize).toBe(5);
      expect(p1.hasMore).toBe(true);
      const ids = new Set([...p1.items, ...p2.items].map((d: Det) => d.id));
      expect(ids.size).toBe(10);
      const ts = [...p1.items, ...p2.items].map((d: Det) => Date.parse(d.timestamp));
      expect([...ts].sort((a, b) => b - a)).toEqual(ts);
      for (const d of p1.items as Det[]) {
        expect(d.timestamp.startsWith(yesterday)).toBe(true);
        expect(d.timestamp).toMatch(/[+-]\d{2}:\d{2}$/);
        expect(d.confidence).toBeGreaterThanOrEqual(0);
        expect(d.confidence).toBeLessThanOrEqual(1);
      }
    });

    it("filters by species and confidence", async () => {
      const expected = mock.generator.generatedDay(yesterday).filter((d) => d.sci === "Parus major");
      const res = (await env.app.inject({ method: "GET", url: `/api/v1/detections?date=${yesterday}&species=parus-major&pageSize=50` })).json();
      expect(res.total).toBe(expected.length);
      expect(res.items.every((d: Det) => d.scientificName === "Parus major" && d.names.nb === "Kjøttmeis")).toBe(true);
      const hi = (await env.app.inject({ method: "GET", url: `/api/v1/detections?date=${yesterday}&minConfidence=0.9&pageSize=50` })).json();
      expect(hi.items.length).toBeGreaterThan(0);
      expect(hi.items.every((d: Det) => d.confidence >= 0.9)).toBe(true);
    });

    it("merges several species in timestamp order across pages", async () => {
      const q = `date=${yesterday}&species=parus-major,cyanistes-caeruleus`;
      const all = (await env.app.inject({ method: "GET", url: `/api/v1/detections?${q}&pageSize=50` })).json();
      const day = mock.generator.generatedDay(yesterday);
      const expectedTotal = day.filter((d) => d.sci === "Parus major" || d.sci === "Cyanistes caeruleus").length;
      expect(all.total).toBe(expectedTotal);
      const names = new Set(all.items.map((d: Det) => d.scientificName));
      expect([...names].every((n) => n === "Parus major" || n === "Cyanistes caeruleus")).toBe(true);
      expect(names.size).toBe(2);
      const ts = all.items.map((d: Det) => Date.parse(d.timestamp));
      expect([...ts].sort((a, b) => b - a)).toEqual(ts);

      const p1 = (await env.app.inject({ method: "GET", url: `/api/v1/detections?${q}&pageSize=7` })).json();
      const p2 = (await env.app.inject({ method: "GET", url: `/api/v1/detections?${q}&pageSize=7&page=2` })).json();
      expect([...p1.items, ...p2.items].map((d: Det) => d.id)).toEqual(all.items.slice(0, 14).map((d: Det) => d.id));

      const oldest = (await env.app.inject({ method: "GET", url: `/api/v1/detections?${q}&pageSize=20&sort=oldest` })).json();
      const ots = oldest.items.map((d: Det) => Date.parse(d.timestamp));
      expect([...ots].sort((a, b) => a - b)).toEqual(ots);
      const conf = (await env.app.inject({ method: "GET", url: `/api/v1/detections?${q}&pageSize=20&sort=confidence` })).json();
      const cs = conf.items.map((d: Det) => d.confidence);
      expect([...cs].sort((a, b) => b - a)).toEqual(cs);
    });

    // Multi-species merges request page * pageSize rows per species; BirdNET-Go caps a
    // request at 1000 rows, so the gateway serves up to that depth and refuses beyond it.
    it("serves multi-species pages up to 1000 rows deep and refuses deeper ones cleanly", async () => {
      const base = `/api/v1/detections?from=${addDays(today, -60)}&to=${today}&species=parus-major,cyanistes-caeruleus&pageSize=50`;
      expect((await env.app.inject({ method: "GET", url: `${base}&page=20` })).statusCode).toBe(200);
      const deep = await env.app.inject({ method: "GET", url: `${base}&page=25` });
      expect(deep.statusCode).toBe(400);
      expect(deep.json().error.code).toBe("bad_request");
    });

    it("a date range returns only detections inside it", async () => {
      const from = addDays(today, -3);
      const res = (await env.app.inject({ method: "GET", url: `/api/v1/detections?from=${from}&to=${yesterday}&pageSize=50&sort=oldest` })).json();
      expect(res.items[0].timestamp.slice(0, 10) >= from).toBe(true);
      expect(res.items.every((d: Det) => d.timestamp.slice(0, 10) >= from && d.timestamp.slice(0, 10) <= yesterday)).toBe(true);
    });

    it("detection detail maps review state and recording status", async () => {
      const gen = mock.generator;
      let fp: { id: number } | undefined;
      let noClip: { id: number } | undefined;
      for (let k = yesterday; (!fp || !noClip) && k >= gen.firstDay; k = addDays(k, -1)) {
        const day = gen.generatedDay(k);
        fp ??= day.find((d) => d.verified === "false_positive");
        noClip ??= day.find((d) => !d.hasClip);
      }
      const a = (await env.app.inject({ method: "GET", url: `/api/v1/detections/${fp!.id}` })).json();
      expect(a.verificationStatus).toBe("rejected");
      const b = (await env.app.inject({ method: "GET", url: `/api/v1/detections/${noClip!.id}` })).json();
      expect(b.recordingStatus).toBe("unavailable");
      expect(b.hasSpectrogram).toBe(false);
    });
  });

  describe("media", () => {
    it("proxies audio with range support and safe headers", async () => {
      const d = mock.emitDetection({ sci: "Turdus merula", withClip: true });
      const full = await env.app.inject({ method: "GET", url: `/api/v1/detections/${d.id}/audio` });
      expect(full.statusCode).toBe(200);
      expect(full.headers["content-type"]).toBe("audio/wav");
      expect(full.headers["content-disposition"]).toBe(`inline; filename="recording-${d.id}.wav"`);
      expect(full.rawPayload.subarray(0, 4).toString("ascii")).toBe("RIFF");
      const part = await env.app.inject({ method: "GET", url: `/api/v1/detections/${d.id}/audio`, headers: { range: "bytes=0-99" } });
      expect(part.statusCode).toBe(206);
      expect(part.rawPayload.length).toBe(100);
      expect(part.headers["content-range"]).toMatch(/^bytes 0-99\/\d+$/);
      const dl = await env.app.inject({ method: "GET", url: `/api/v1/detections/${d.id}/audio?download=1` });
      expect(dl.headers["content-disposition"]).toBe(`attachment; filename="recording-${d.id}.wav"`);
    });

    it("audio of a detection without a clip -> 404", async () => {
      const d = mock.emitDetection({ sci: "Pica pica", withClip: false });
      const res = await env.app.inject({ method: "GET", url: `/api/v1/detections/${d.id}/audio` });
      expect(res.statusCode).toBe(404);
    });

    it("a clip deleted by BirdNET-Go's retention -> 410, then shown as unavailable", async () => {
      const d = mock.emitDetection({ sci: "Pica pica", withClip: true });
      const before = await env.app.inject({ method: "GET", url: `/api/v1/detections/${d.id}` });
      expect(before.json().recordingStatus).toBe("available");
      mock.deleteClip(d.id);
      const res = await env.app.inject({ method: "GET", url: `/api/v1/detections/${d.id}/audio` });
      expect(res.statusCode).toBe(410);
      expect(res.json()).toEqual({ error: { code: "recording_deleted", message: "This recording has been deleted" } });
      const after = await env.app.inject({ method: "GET", url: `/api/v1/detections/${d.id}` });
      expect(after.json().recordingStatus).toBe("unavailable");
      expect(JSON.stringify([before.json(), res.json(), after.json()])).not.toMatch(/canary|rtsp|clips\//);
    });

    it("proxies spectrograms as PNG", async () => {
      const d = mock.emitDetection({ sci: "Fringilla coelebs", withClip: true });
      const res = await env.app.inject({ method: "GET", url: `/api/v1/detections/${d.id}/spectrogram?size=md` });
      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toBe("image/png");
      expect(res.rawPayload.subarray(1, 4).toString("ascii")).toBe("PNG");
      const q = mock.requests.filter((r) => r.path === `/api/v2/spectrogram/${d.id}`).at(-1)!;
      expect(new URLSearchParams(q.query).get("size")).toBe("md");
      expect(new URLSearchParams(q.query).get("raw")).toBe("true");
    });
  });

  describe("statistics", () => {
    it("summary matches upstream totals and includes the previous period", async () => {
      const from = addDays(today, -6);
      const res = await env.app.inject({ method: "GET", url: "/api/v1/statistics/summary?period=7d" });
      expect(res.statusCode).toBe(200);
      const s = res.json();
      expect(s.from).toBe(from);
      expect(s.to).toBe(today);
      const rows = await upstream<Array<{ count: number }>>(mock, `/api/v2/analytics/species/summary?start_date=${from}&end_date=${today}`);
      expect(s.totalDetections).toBe(rows.reduce((n, r) => n + r.count, 0));
      expect(s.uniqueSpecies).toBe(rows.length);
      expect(s.previous).toEqual(expect.objectContaining({ from: addDays(from, -7), to: addDays(from, -1) }));
      expect(s.lifetimeSpecies).toBeGreaterThanOrEqual(s.uniqueSpecies);
    });

    it("daily: one entry per day, null before the first detection, clamped at today", async () => {
      const first = mock.generator.firstDay;
      const res = await env.app.inject({ method: "GET", url: `/api/v1/statistics/daily?period=custom&from=${addDays(first, -5)}&to=${addDays(first, 4)}` });
      expect(res.statusCode).toBe(200);
      const days = res.json().days as Array<{ date: string; count: number | null }>;
      expect(days).toHaveLength(10);
      expect(days.slice(0, 5).every((d) => d.count === null)).toBe(true);
      expect(days.slice(5).every((d) => typeof d.count === "number")).toBe(true);

      const future = (await env.app.inject({ method: "GET", url: `/api/v1/statistics/daily?period=custom&from=${addDays(today, -2)}&to=${addDays(today, 10)}` })).json();
      expect(future.to).toBe(today);
      expect(future.days.map((d: { date: string }) => d.date)).toEqual([addDays(today, -2), addDays(today, -1), today]);

      const month = (await env.app.inject({ method: "GET", url: "/api/v1/statistics/daily?period=30d" })).json();
      expect(month.days).toHaveLength(30);
      expect(month.days.at(-1).date).toBe(today);
      expect(month.days.every((d: { count: number | null }) => typeof d.count === "number")).toBe(true);
      const up = await upstream<{ data: Array<{ date: string; count: number }> }>(mock, `/api/v2/analytics/time/daily?start_date=${addDays(today, -29)}&end_date=${today}`);
      const map = new Map(up.data.map((d) => [d.date, d.count]));
      for (const d of month.days) expect(d.count).toBe(map.get(d.date) ?? 0);
    });

    it("hourly returns 24 buckets matching upstream", async () => {
      const res = (await env.app.inject({ method: "GET", url: "/api/v1/statistics/hourly?period=30d" })).json();
      expect(res.hours).toHaveLength(24);
      const up = await upstream<Array<{ hour: number; count: number }>>(mock, `/api/v2/analytics/time/distribution/hourly?start_date=${res.from}&end_date=${res.to}`);
      expect(res.hours).toEqual(up.map((h) => h.count));
    });

    it("heatmap is 7 x 24 and preserves the total", async () => {
      const res = (await env.app.inject({ method: "GET", url: "/api/v1/statistics/heatmap?period=30d" })).json();
      expect(res.rows).toHaveLength(7);
      expect(res.rows.every((r: number[]) => r.length === 24)).toBe(true);
      const up = await upstream<{ cells: { count: number[] } }>(mock, `/api/v2/analytics/time/heatmap?start_date=${res.from}&end_date=${res.to}`);
      const sum = (res.rows as number[][]).flat().reduce((a, b) => a + b, 0);
      expect(sum).toBe(up.cells.count.reduce((a, b) => a + b, 0));
    });

    it("long heatmap ranges are limited to 366 days", async () => {
      const res = (await env.app.inject({ method: "GET", url: "/api/v1/statistics/heatmap?period=all" })).json();
      expect(res.from).toBe(addDays(today, -365));
    });

    it("species ranking, monthly and discoveries", async () => {
      const ranking = (await env.app.inject({ method: "GET", url: "/api/v1/statistics/species?period=30d&limit=5" })).json();
      expect(ranking.species).toHaveLength(5);
      const counts = ranking.species.map((s: { count: number }) => s.count);
      expect([...counts].sort((a, b) => b - a)).toEqual(counts);
      const monthly = (await env.app.inject({ method: "GET", url: "/api/v1/statistics/monthly?period=year" })).json();
      expect(monthly.months.length).toBe(Number(today.slice(5, 7)));
      const disc = (await env.app.inject({ method: "GET", url: "/api/v1/statistics/discoveries?period=30d" })).json();
      const ids = disc.species.map((s: { id: string }) => s.id);
      expect(ids).toContain("bombycilla-garrulus");
      expect(disc.species.find((s: { id: string }) => s.id === "bombycilla-garrulus").names.nb).toBe("Sidensvans");
    });
  });

  describe("species", () => {
    it("species detail combines stats, taxonomy and image attribution", async () => {
      const res = await env.app.inject({ method: "GET", url: "/api/v1/species/parus-major" });
      expect(res.statusCode).toBe(200);
      const s = res.json();
      const stats = await upstream<{ count: number }>(mock, "/api/v2/species/stats?scientific_name=Parus%20major");
      expect(s).toMatchObject({
        id: "parus-major",
        scientificName: "Parus major",
        names: { en: "Great Tit", nb: "Kjøttmeis" },
        category: "bird",
        family: "Paridae",
        order: "Passeriformes",
        totalDetections: stats.count,
        image: { url: "/api/v1/species/parus-major/image", author: "Mock Photographer", license: "CC BY-SA 4.0" },
        descriptions: {},
      });
      expect(s.monthly).toHaveLength(12);
      expect(s.hourly).toHaveLength(24);
      expect(s.detectionsToday).toBeGreaterThanOrEqual(1);
      expect(s.firstDetectedAt).toMatch(/[+-]\d{2}:\d{2}$/);
    });

    it("species list separates birds from other sound classes", async () => {
      const birds = (await env.app.inject({ method: "GET", url: "/api/v1/species" })).json() as Array<{ id: string; category: string }>;
      expect(birds.some((s) => s.id === "dog")).toBe(false);
      expect(birds.some((s) => s.id === "turdus-merula")).toBe(true);
      expect(birds.every((s) => s.category === "bird")).toBe(true);
      const other = (await env.app.inject({ method: "GET", url: "/api/v1/species?category=other" })).json() as Array<{ id: string }>;
      expect(other.map((s) => s.id)).toContain("dog");
      const all = (await env.app.inject({ method: "GET", url: "/api/v1/species?category=all" })).json() as unknown[];
      expect(all.length).toBe(birds.length + other.length);
      const waxwing = birds.find((s) => s.id === "bombycilla-garrulus") as { isNew?: boolean } | undefined;
      expect(waxwing?.isNew).toBe(true);
    });
  });
});

describe("feature flags", () => {
  let mock: MockBirdnet;
  let detectionId: number;
  beforeAll(async () => {
    mock = await startMock();
    detectionId = mock.emitDetection({ sci: "Parus major", withClip: true }).id;
  });
  afterAll(async () => {
    await mock.close();
  });

  it("recordings off (default) -> audio 403 and no upstream audio request", async () => {
    const env = await startGateway({ mockInstance: mock });
    try {
      const res = await env.app.inject({ method: "GET", url: `/api/v1/detections/${detectionId}/audio` });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe("feature_disabled");
      expect(mock.requests.some((r) => r.path.startsWith("/api/v2/audio/"))).toBe(false);
      expect((await env.app.inject({ method: "GET", url: "/api/v1/config" })).json().features).toMatchObject({ recordings: false, downloads: false });
    } finally {
      await env.close();
    }
  });

  it("downloads off -> ?download=1 is 403 while inline playback works", async () => {
    const env = await startGateway({ mockInstance: mock, env: { ENABLE_RECORDINGS: "true" } });
    try {
      expect((await env.app.inject({ method: "GET", url: `/api/v1/detections/${detectionId}/audio?download=1` })).statusCode).toBe(403);
      expect((await env.app.inject({ method: "GET", url: `/api/v1/detections/${detectionId}/audio` })).statusCode).toBe(200);
    } finally {
      await env.close();
    }
  });

  it("statistics and spectrograms can be switched off", async () => {
    const env = await startGateway({ mockInstance: mock, env: { ENABLE_STATISTICS: "false", ENABLE_SPECTROGRAMS: "false" } });
    try {
      expect((await env.app.inject({ method: "GET", url: "/api/v1/statistics/summary" })).statusCode).toBe(403);
      expect((await env.app.inject({ method: "GET", url: `/api/v1/detections/${detectionId}/spectrogram` })).statusCode).toBe(403);
    } finally {
      await env.close();
    }
  });
});
