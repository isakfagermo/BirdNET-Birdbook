import { describe, expect, it } from "vitest";
import type { Detection } from "@companion/shared";
import { ClipAvailability, parseRetention, parseRetentionAge } from "../../src/services/clips.js";
import type { BirdnetClient } from "../../src/upstream/client.js";

const DAY = 24 * 60 * 60_000;
const NOW = Date.parse("2026-12-21T12:00:00+01:00");
const log = { debug() {}, info() {}, warn() {}, error() {} } as never;

function det(id: string, ageDays: number, status: Detection["recordingStatus"] = "available"): Detection {
  return {
    id,
    speciesId: "pica-pica",
    scientificName: "Pica pica",
    names: { en: "Eurasian Magpie" },
    category: "bird",
    timestamp: new Date(NOW - ageDays * DAY).toISOString(),
    confidence: 0.9,
    verificationStatus: "unreviewed",
    recordingStatus: status,
    hasSpectrogram: true,
  } as Detection;
}

function fakeClient(settings: unknown, existing: Set<string>) {
  const probed: string[] = [];
  const client = {
    async getJson() {
      if (settings instanceof Error) throw settings;
      return settings;
    },
    async getMedia(path: string) {
      const id = path.split("/").pop()!;
      probed.push(id);
      return { status: existing.has(id) ? 206 : 404, headers: new Headers(), body: null };
    },
  } as unknown as BirdnetClient;
  return { client, probed };
}

const ageSettings = { export: { retention: { policy: "age", maxAge: "30d", minClips: 10, maxUsage: "80%" } } };

describe("clip retention parsing", () => {
  it("parses BirdNET-Go durations", () => {
    expect(parseRetentionAge("30d")).toBe(30 * DAY);
    expect(parseRetentionAge("720h")).toBe(30 * DAY);
    expect(parseRetentionAge("2w")).toBe(14 * DAY);
    expect(parseRetentionAge("1y")).toBe(365 * DAY);
    expect(parseRetentionAge("")).toBeUndefined();
    expect(parseRetentionAge("0d")).toBeUndefined();
    expect(parseRetentionAge("30 days")).toBeUndefined();
  });

  it("keeps only the retention fields", () => {
    expect(parseRetention(ageSettings)).toEqual({ policy: "age", maxAgeMs: 30 * DAY, minClips: 10 });
    expect(parseRetention({ export: { retention: { policy: "usage", minClips: 5 } } })).toEqual({ policy: "usage", minClips: 5 });
    expect(parseRetention({ export: { retention: { policy: "none" } } })).toEqual({ policy: "none" });
    expect(parseRetention("nonsense")).toEqual({ policy: "none" });
  });
});

describe("ClipAvailability", () => {
  it("checks only clips near or past the age limit and marks deleted ones", async () => {
    // "old-kept" is past 30 days but still on disk (one of the species' newest 10 clips).
    const { client, probed } = fakeClient(ageSettings, new Set(["old-kept"]));
    const clips = new ClipAvailability(client, log);
    const out = await clips.annotate([det("new", 2), det("edge", 29.5), det("old-kept", 40), det("old-gone", 45)], NOW);
    expect(probed.sort()).toEqual(["edge", "old-gone", "old-kept"]);
    expect(Object.fromEntries(out.map((d) => [d.id, d.recordingStatus]))).toEqual({
      new: "available",
      edge: "unavailable",
      "old-kept": "available",
      "old-gone": "unavailable",
    });
  });

  it("remembers results instead of checking again", async () => {
    const { client, probed } = fakeClient(ageSettings, new Set(["kept"]));
    const clips = new ClipAvailability(client, log);
    await clips.annotate([det("kept", 40), det("gone", 40)], NOW);
    await clips.annotate([det("kept", 40), det("gone", 40)], NOW);
    expect(probed).toHaveLength(2);
  });

  it("does not check anything without an age or usage policy, but honours a failed play", async () => {
    const { client, probed } = fakeClient({ export: { retention: { policy: "none" } } }, new Set());
    const clips = new ClipAvailability(client, log);
    clips.markGone("played");
    const out = await clips.annotate([det("old", 400), det("played", 400)], NOW);
    expect(probed).toEqual([]);
    expect(out.map((d) => d.recordingStatus)).toEqual(["available", "unavailable"]);
  });

  it("treats unreadable settings as no policy", async () => {
    const { client, probed } = fakeClient(new Error("forbidden"), new Set());
    const clips = new ClipAvailability(client, log);
    const out = await clips.annotate([det("old", 400)], NOW);
    expect(probed).toEqual([]);
    expect(out[0]!.recordingStatus).toBe("available");
  });

  it("leaves pending and missing recordings alone and does not mutate input", async () => {
    const { client } = fakeClient(ageSettings, new Set());
    const clips = new ClipAvailability(client, log);
    const input = [det("p", 40, "pending"), det("u", 40, "unavailable"), det("a", 40)];
    const out = await clips.annotate(input, NOW);
    expect(out.map((d) => d.recordingStatus)).toEqual(["pending", "unavailable", "unavailable"]);
    expect(input[2]!.recordingStatus).toBe("available");
  });
});
