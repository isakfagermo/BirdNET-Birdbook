/**
 * Prepare audio for the mock BirdNET-Go live stream.
 *
 *   pnpm --filter @companion/server mock:prepare [input.wav]
 *
 * Takes a WAV file (default: a ~30 s synthetic bird-song recording generated
 * here), encodes it to AAC-LC in an ADTS container with macOS `afconvert` or
 * `ffmpeg`, validates the frames and writes the result to
 * apps/server/mock-data/hls/ (gitignored). The mock server loads
 * `source.aac` and re-muxes it on the fly into a looping fMP4 HLS stream
 * (init.mp4 + ~2 s segmentN.m4s), the same shape BirdNET-Go serves.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseAdts, synthBirdsong, wavFromPcm } from "./media.js";

export const FRAMES_PER_SEGMENT = 93; // 93 x 1024 / 48000 = 1.984 s, like BirdNET-Go
export const DEFAULT_HLS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../mock-data/hls");

export interface PrepareResult {
  ok: boolean;
  encoder?: "afconvert" | "ffmpeg";
  file?: string;
  frames?: number;
  segments?: number;
  reason?: string;
}

function tryEncode(input: string, output: string): { encoder?: "afconvert" | "ffmpeg"; errors: string[] } {
  const errors: string[] = [];
  const candidates: Array<{ name: "afconvert" | "ffmpeg"; args: string[] }> = [
    { name: "afconvert", args: ["-f", "adts", "-d", "aac", "-b", "96000", input, output] },
    { name: "ffmpeg", args: ["-y", "-loglevel", "error", "-i", input, "-ac", "1", "-ar", "48000", "-c:a", "aac", "-b:a", "96k", "-f", "adts", output] },
  ];
  for (const c of candidates) {
    const res = spawnSync(c.name, c.args, { encoding: "utf8", timeout: 60_000 });
    if (res.error) {
      errors.push(`${c.name}: not available (${(res.error as NodeJS.ErrnoException).code ?? res.error.message})`);
      continue;
    }
    if (res.status === 0 && existsSync(output)) return { encoder: c.name, errors };
    const msg = `${res.stderr ?? ""}${res.stdout ?? ""}`.trim().split("\n")[0] ?? "";
    errors.push(`${c.name}: exit ${res.status}${msg ? ` (${msg})` : ""}`);
  }
  return { errors };
}

export function prepareAudio(opts: { input?: string; outDir?: string } = {}): PrepareResult {
  const outDir = opts.outDir ?? DEFAULT_HLS_DIR;
  mkdirSync(outDir, { recursive: true });
  const input = opts.input ? resolve(opts.input) : resolve(outDir, "source.wav");
  if (!opts.input) {
    // 48 kHz mono so AAC frames line up with BirdNET-Go's 1.984 s segments.
    const pcm = synthBirdsong({ seconds: 30, sampleRate: 48000, seed: 2026, pitch: 0, noise: 0.025 });
    writeFileSync(input, wavFromPcm(pcm, 48000));
  } else if (!existsSync(input)) {
    return { ok: false, reason: `input file not found: ${input}` };
  }
  const output = resolve(outDir, "source.aac");
  const { encoder, errors } = tryEncode(input, output);
  if (!encoder) {
    return {
      ok: false,
      reason:
        `no AAC encoder worked (${errors.join("; ")}). Install ffmpeg, or on macOS run this outside a sandbox ` +
        `(afconvert needs access to the system audio codecs).`,
    };
  }
  try {
    const track = parseAdts(readFileSync(output));
    const segments = Math.floor(track.frames.length / FRAMES_PER_SEGMENT);
    if (segments < 3) return { ok: false, reason: "encoded audio is too short (need at least ~6 s)" };
    writeFileSync(
      resolve(outDir, "manifest.json"),
      JSON.stringify(
        { encoder, sampleRate: track.sampleRate, channels: track.channels, frames: track.frames.length, framesPerSegment: FRAMES_PER_SEGMENT, segments, createdAt: new Date().toISOString() },
        null,
        2,
      ),
    );
    return { ok: true, encoder, file: output, frames: track.frames.length, segments };
  } catch (err) {
    return { ok: false, reason: `encoder output is not valid ADTS: ${(err as Error).message}` };
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = prepareAudio({ input: process.argv[2] });
  if (result.ok) {
    console.log(`Prepared live audio with ${result.encoder}: ${result.frames} AAC frames, ${result.segments} segments -> ${result.file}`);
  } else {
    console.error(`Could not prepare live audio: ${result.reason}`);
    process.exit(1);
  }
}
