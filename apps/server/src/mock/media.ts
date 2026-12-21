/**
 * Media generation for the mock upstream: synthetic bird-song WAV, PNG
 * rendering (species "photos" and spectrograms), ADTS parsing and a tiny
 * fragmented-MP4 (CMAF) muxer so the mock's live stream has the same shape
 * as BirdNET-Go's (init.mp4 + segmentN.m4s, AAC-LC).
 */
import { createRequire } from "node:module";
import { deflateSync } from "node:zlib";
import { hashString, rng } from "./generator.js";
import type { MockSpecies } from "./species.js";

/* --------------------------------- Audio --------------------------------- */

export interface SynthOptions {
  seconds: number;
  sampleRate: number;
  seed: number;
  /** Base pitch in Hz; phrases vary around it. 0 = mixed chorus (2–8 kHz). */
  pitch?: number;
  noise?: number;
}

/** Synthetic bird-song: frequency-swept chirps and trills over soft noise. 16-bit mono PCM. */
export function synthBirdsong(o: SynthOptions): Int16Array {
  const n = Math.round(o.seconds * o.sampleRate);
  const out = new Float32Array(n);
  const r = rng(o.seed);
  const noise = o.noise ?? 0.02;
  // Soft, slightly low-passed background noise ("wind").
  let lp = 0;
  for (let i = 0; i < n; i++) {
    lp = lp * 0.97 + (r() * 2 - 1) * 0.03;
    out[i] = lp * noise * 6 + (r() * 2 - 1) * noise * 0.15;
  }
  const nyquist = o.sampleRate / 2;
  let t = 0.15 + r() * 0.3;
  while (t < o.seconds - 0.3) {
    const base = o.pitch && o.pitch > 0 ? o.pitch * (0.85 + r() * 0.3) : 2000 + r() * 6000;
    const notes = 2 + Math.floor(r() * 6);
    const kind = r();
    for (let k = 0; k < notes && t < o.seconds - 0.2; k++) {
      const dur = kind < 0.5 ? 0.05 + r() * 0.08 : 0.12 + r() * 0.15;
      const f0 = Math.min(base * (0.8 + r() * 0.5), nyquist * 0.9);
      const f1 = Math.min(Math.max(f0 * (kind < 0.33 ? 1.6 : kind < 0.66 ? 0.6 : 1.05), 300), nyquist * 0.9);
      const amp = 0.25 + r() * 0.35;
      const start = Math.floor(t * o.sampleRate);
      const len = Math.floor(dur * o.sampleRate);
      let phase = 0;
      for (let i = 0; i < len && start + i < n; i++) {
        const x = i / len;
        const f = f0 + (f1 - f0) * x;
        const vibrato = kind > 0.66 ? Math.sin(2 * Math.PI * 40 * (i / o.sampleRate)) * f0 * 0.04 : 0;
        phase += (2 * Math.PI * (f + vibrato)) / o.sampleRate;
        const env = Math.sin(Math.PI * x) ** 2;
        out[start + i]! += Math.sin(phase) * env * amp + Math.sin(2 * phase) * env * amp * 0.15;
      }
      t += dur + 0.02 + r() * 0.06;
    }
    t += 0.4 + r() * 1.6;
  }
  const pcm = new Int16Array(n);
  for (let i = 0; i < n; i++) pcm[i] = Math.max(-32767, Math.min(32767, Math.round(out[i]! * 26000)));
  return pcm;
}

export function wavFromPcm(pcm: Int16Array, sampleRate: number): Buffer {
  const dataBytes = pcm.length * 2;
  const b = Buffer.alloc(44 + dataBytes);
  b.write("RIFF", 0, "ascii");
  b.writeUInt32LE(36 + dataBytes, 4);
  b.write("WAVE", 8, "ascii");
  b.write("fmt ", 12, "ascii");
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); // PCM
  b.writeUInt16LE(1, 22); // mono
  b.writeUInt32LE(sampleRate, 24);
  b.writeUInt32LE(sampleRate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36, "ascii");
  b.writeUInt32LE(dataBytes, 40);
  Buffer.from(pcm.buffer, pcm.byteOffset, dataBytes).copy(b, 44);
  return b;
}

/* ------------------------------- PNG output ------------------------------- */

type ResvgModule = typeof import("@resvg/resvg-js");
let resvgMod: ResvgModule | null | undefined;
function resvg(): ResvgModule | null {
  if (resvgMod === undefined) {
    try {
      resvgMod = createRequire(import.meta.url)("@resvg/resvg-js") as ResvgModule;
    } catch {
      resvgMod = null;
    }
  }
  return resvgMod;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Minimal RGB PNG encoder (fallback when resvg is unavailable). */
export function encodePng(width: number, height: number, pixel: (x: number, y: number) => [number, number, number]): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      raw[row + 1 + x * 3] = r;
      raw[row + 2 + x * 3] = g;
      raw[row + 3 + x * 3] = b;
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function svgToPng(svg: string, fallback: () => Buffer): Buffer {
  const mod = resvg();
  if (!mod) return fallback();
  try {
    return Buffer.from(new mod.Resvg(svg, { font: { loadSystemFonts: false } }).render().asPng());
  } catch {
    return fallback();
  }
}

/** A stylised songbird "photo" tinted per species. */
export function speciesImagePng(sp: MockSpecies): Buffer {
  const [back, belly, accent] = sp.colors;
  const r = rng(hashString(sp.sci));
  const hue = Math.floor(r() * 360);
  const frog = sp.taxonomy?.class === "Amphibia";
  const subject = frog
    ? `<ellipse cx="240" cy="300" rx="130" ry="80" fill="${back}"/>
       <ellipse cx="240" cy="320" rx="95" ry="50" fill="${belly}"/>
       <circle cx="185" cy="230" r="34" fill="${back}"/><circle cx="295" cy="230" r="34" fill="${back}"/>
       <circle cx="185" cy="226" r="14" fill="#111"/><circle cx="295" cy="226" r="14" fill="#111"/>
       <path d="M140 360 q-40 30 -70 20 M340 360 q40 30 70 20" stroke="${back}" stroke-width="22" fill="none" stroke-linecap="round"/>`
    : `<path d="M110 250 L40 330 L70 340 L150 290 Z" fill="${back}"/>
       <ellipse cx="230" cy="270" rx="120" ry="85" fill="${back}"/>
       <ellipse cx="250" cy="300" rx="85" ry="58" fill="${belly}"/>
       <circle cx="330" cy="190" r="58" fill="${back}"/>
       <path d="M300 205 q30 40 60 10" fill="${accent}" opacity="0.9"/>
       <path d="M380 180 L430 195 L380 208 Z" fill="#3a3027"/>
       <circle cx="345" cy="178" r="9" fill="#111"/><circle cx="348" cy="175" r="3" fill="#fff"/>
       <path d="M180 220 q50 -30 110 10" stroke="${accent}" stroke-width="10" fill="none" opacity="0.7"/>
       <path d="M220 350 L210 410 M260 350 L262 410" stroke="#4a3a2a" stroke-width="7" stroke-linecap="round"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="480" viewBox="0 0 480 480">
    <defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="hsl(${hue},45%,86%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360},35%,70%)"/>
    </linearGradient></defs>
    <rect width="480" height="480" fill="url(#bg)"/>
    <path d="M0 420 Q120 380 240 415 T480 400 V480 H0 Z" fill="hsl(${(hue + 90) % 360},30%,45%)" opacity="0.6"/>
    <path d="M20 415 L460 405" stroke="#5a4532" stroke-width="12" stroke-linecap="round"/>
    ${subject}
  </svg>`;
  return svgToPng(svg, () => {
    const c = hexToRgb(back);
    return encodePng(64, 64, () => c);
  });
}

/** An inferno-coloured spectrogram-like image with chirp contours. */
export function spectrogramPng(id: number, sp: MockSpecies, width: number): Buffer {
  const height = Math.round(width / 2);
  const r = rng(hashString(`spec:${id}`));
  const paths: string[] = [];
  const fy = (hz: number) => height - (Math.min(hz, 12000) / 12000) * height;
  let x = 20 + r() * 40;
  while (x < width - 30) {
    const notes = 2 + Math.floor(r() * 5);
    for (let k = 0; k < notes && x < width - 20; k++) {
      const w = 6 + r() * (width / 40);
      const f0 = sp.pitch * (0.8 + r() * 0.5);
      const f1 = f0 * (0.6 + r());
      const sw = 2 + r() * 4;
      paths.push(`<path d="M${x.toFixed(1)} ${fy(f0).toFixed(1)} Q${(x + w / 2).toFixed(1)} ${fy((f0 + f1) / 2 + 600).toFixed(1)} ${(x + w).toFixed(1)} ${fy(f1).toFixed(1)}" stroke="#fcffa4" stroke-width="${sw.toFixed(1)}" fill="none" opacity="${(0.6 + r() * 0.4).toFixed(2)}"/>`);
      paths.push(`<path d="M${x.toFixed(1)} ${fy(f0 * 2).toFixed(1)} L${(x + w).toFixed(1)} ${fy(f1 * 2).toFixed(1)}" stroke="#dd513a" stroke-width="${(sw / 2).toFixed(1)}" fill="none" opacity="0.5"/>`);
      x += w + 3 + r() * 10;
    }
    x += 30 + r() * (width / 6);
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs><linearGradient id="n" x1="0" y1="1" x2="0" y2="0">
      <stop offset="0" stop-color="#420a68"/><stop offset="0.12" stop-color="#1b0c41"/><stop offset="1" stop-color="#000004"/>
    </linearGradient></defs>
    <rect width="${width}" height="${height}" fill="url(#n)"/>
    ${paths.join("\n")}
  </svg>`;
  return svgToPng(svg, () => encodePng(Math.min(width, 128), Math.min(height, 64), (_x, y) => (y % 9 === 0 ? [252, 255, 164] : [4, 0, 20])));
}

/* --------------------------------- ADTS --------------------------------- */

export interface AacTrack {
  sampleRate: number;
  channels: number;
  /** Raw AAC access units (ADTS headers stripped). */
  frames: Buffer[];
  audioSpecificConfig: Buffer;
}

const ADTS_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

/** Split an ADTS stream into raw AAC frames. Throws if the data is not ADTS. */
export function parseAdts(buf: Buffer): AacTrack {
  const frames: Buffer[] = [];
  let i = 0;
  let profile = 1;
  let freqIdx = 3;
  let channels = 1;
  while (i + 7 <= buf.length) {
    if (buf[i] !== 0xff || (buf[i + 1]! & 0xf0) !== 0xf0) throw new Error(`ADTS sync lost at byte ${i}`);
    const protectionAbsent = buf[i + 1]! & 0x01;
    profile = ((buf[i + 2]! >> 6) & 0x03) + 1;
    freqIdx = (buf[i + 2]! >> 2) & 0x0f;
    channels = ((buf[i + 2]! & 0x01) << 2) | (buf[i + 3]! >> 6);
    const frameLength = ((buf[i + 3]! & 0x03) << 11) | (buf[i + 4]! << 3) | (buf[i + 5]! >> 5);
    const headerLength = protectionAbsent ? 7 : 9;
    if (frameLength < headerLength || i + frameLength > buf.length) break;
    frames.push(buf.subarray(i + headerLength, i + frameLength));
    i += frameLength;
  }
  if (!frames.length) throw new Error("no ADTS frames found");
  const sampleRate = ADTS_RATES[freqIdx] ?? 48000;
  const asc = Buffer.alloc(2);
  asc.writeUInt16BE((profile << 11) | (freqIdx << 7) | (channels << 3));
  return { sampleRate, channels, frames, audioSpecificConfig: asc };
}

/** Structurally valid ADTS stream with filler payloads (for tests; it does not decode to real audio). */
export function syntheticAdts(frameCount: number, sampleRate = 48000): Buffer {
  const freqIdx = ADTS_RATES.indexOf(sampleRate);
  const out: Buffer[] = [];
  for (let n = 0; n < frameCount; n++) {
    const payload = Buffer.alloc(24 + (n % 7), n & 0xff);
    const len = payload.length + 7;
    const h = Buffer.alloc(7);
    h[0] = 0xff;
    h[1] = 0xf1; // MPEG-4, layer 0, no CRC
    h[2] = (1 << 6) | (freqIdx << 2); // AAC LC
    h[3] = (1 << 6) | ((len >> 11) & 0x03); // mono
    h[4] = (len >> 3) & 0xff;
    h[5] = ((len & 0x07) << 5) | 0x1f;
    h[6] = 0xfc;
    out.push(h, payload);
  }
  return Buffer.concat(out);
}

/* ------------------------------ fMP4 muxer ------------------------------ */

function box(type: string, ...payload: Buffer[]): Buffer {
  const body = Buffer.concat(payload);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length + 8, 0);
  head.write(type, 4, "ascii");
  return Buffer.concat([head, body]);
}
function fullBox(type: string, version: number, flags: number, ...payload: Buffer[]): Buffer {
  const vf = Buffer.alloc(4);
  vf.writeUInt32BE(((version & 0xff) << 24) | (flags & 0xffffff));
  return box(type, vf, ...payload);
}
const u8 = (...v: number[]) => Buffer.from(v);
function u16(v: number) {
  const b = Buffer.alloc(2);
  b.writeUInt16BE(v);
  return b;
}
function u32(v: number) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(v >>> 0);
  return b;
}
function u64(v: number) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(v));
  return b;
}
const MATRIX = Buffer.concat([u32(0x00010000), u32(0), u32(0), u32(0), u32(0x00010000), u32(0), u32(0), u32(0), u32(0x40000000)]);

function descriptor(tag: number, body: Buffer): Buffer {
  return Buffer.concat([u8(tag, body.length), body]);
}

export function fmp4Init(track: AacTrack): Buffer {
  const ts = track.sampleRate;
  const esds = fullBox(
    "esds",
    0,
    0,
    descriptor(
      0x03,
      Buffer.concat([
        u16(1),
        u8(0),
        descriptor(0x04, Buffer.concat([u8(0x40, 0x15, 0, 0, 0), u32(128000), u32(128000), descriptor(0x05, track.audioSpecificConfig)])),
        descriptor(0x06, u8(0x02)),
      ]),
    ),
  );
  const mp4a = box(
    "mp4a",
    Buffer.alloc(6),
    u16(1),
    Buffer.alloc(8),
    u16(track.channels),
    u16(16),
    u16(0),
    u16(0),
    u32(ts * 65536 > 0xffffffff ? 0 : ts * 65536),
    esds,
  );
  const stbl = box(
    "stbl",
    fullBox("stsd", 0, 0, u32(1), mp4a),
    fullBox("stts", 0, 0, u32(0)),
    fullBox("stsc", 0, 0, u32(0)),
    fullBox("stsz", 0, 0, u32(0), u32(0)),
    fullBox("stco", 0, 0, u32(0)),
  );
  const minf = box("minf", fullBox("smhd", 0, 0, u16(0), u16(0)), box("dinf", fullBox("dref", 0, 0, u32(1), fullBox("url ", 0, 1))), stbl);
  const mdia = box(
    "mdia",
    fullBox("mdhd", 0, 0, u32(0), u32(0), u32(ts), u32(0), u16(0x55c4), u16(0)),
    fullBox("hdlr", 0, 0, u32(0), Buffer.from("soun", "ascii"), Buffer.alloc(12), Buffer.from("SoundHandler\0", "ascii")),
    minf,
  );
  const tkhd = fullBox("tkhd", 0, 3, u32(0), u32(0), u32(1), u32(0), u32(0), Buffer.alloc(8), u16(0), u16(0), u16(0x0100), u16(0), MATRIX, u32(0), u32(0));
  const mvhd = fullBox("mvhd", 0, 0, u32(0), u32(0), u32(1000), u32(0), u32(0x00010000), u16(0x0100), Buffer.alloc(10), MATRIX, Buffer.alloc(24), u32(2));
  const mvex = box("mvex", fullBox("trex", 0, 0, u32(1), u32(1), u32(1024), u32(0), u32(0)));
  return Buffer.concat([
    box("ftyp", Buffer.from("iso6", "ascii"), u32(0), Buffer.from("iso6cmfcmp41", "ascii")),
    box("moov", mvhd, box("trak", tkhd, mdia), mvex),
  ]);
}

/** One media segment (moof+mdat) holding `frames`, starting at decode time `baseTime` (in samples). */
export function fmp4Segment(sequence: number, baseTime: number, frames: Buffer[]): Buffer {
  const sizes = Buffer.concat(frames.map((f) => u32(f.length)));
  const build = (dataOffset: number) =>
    box(
      "moof",
      fullBox("mfhd", 0, 0, u32(sequence)),
      box(
        "traf",
        fullBox("tfhd", 0, 0x020000 | 0x000008, u32(1), u32(1024)),
        fullBox("tfdt", 1, 0, u64(baseTime)),
        fullBox("trun", 0, 0x000001 | 0x000200, u32(frames.length), u32(dataOffset), sizes),
      ),
    );
  const moofSize = build(0).length;
  const moof = build(moofSize + 8);
  return Buffer.concat([box("styp", Buffer.from("msdh", "ascii"), u32(0), Buffer.from("msdhmsix", "ascii")), moof, box("mdat", ...frames)]);
}
