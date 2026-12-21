/**
 * Matplotlib "inferno" colour map as a 256-entry lookup table.
 *
 * The control points are matplotlib's inferno sampled at t = k/10 and t = k/9
 * (19 distinct stops). Between stops we interpolate linearly in sRGB, which
 * stays within a few units of the reference table because the stops are close.
 */
export const INFERNO_STOPS: ReadonlyArray<readonly [t: number, hex: string]> = [
  [0, "#000004"],
  [0.1, "#160b39"],
  [1 / 9, "#1b0c41"],
  [0.2, "#420a68"],
  [2 / 9, "#4a0c6b"],
  [0.3, "#6a176e"],
  [3 / 9, "#781c6d"],
  [0.4, "#932667"],
  [4 / 9, "#a52c60"],
  [0.5, "#bc3754"],
  [5 / 9, "#cf4446"],
  [0.6, "#dd513a"],
  [6 / 9, "#ed6925"],
  [0.7, "#f37819"],
  [7 / 9, "#fb9b06"],
  [0.8, "#fca50a"],
  [8 / 9, "#f7d13d"],
  [0.9, "#f6d746"],
  [1, "#fcffa4"],
];

/** CSS gradient stops for legends (low → high). */
export const INFERNO_CSS_GRADIENT = INFERNO_STOPS.filter((_, i) => i % 2 === 0)
  .map(([t, hex]) => `${hex} ${Math.round(t * 100)}%`)
  .join(", ");

function hexToRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

/** 256 × [r, g, b] in 0..255. */
export function buildInfernoRgb(): Uint8ClampedArray {
  const out = new Uint8ClampedArray(256 * 3);
  const stops = INFERNO_STOPS.map(([t, hex]) => [t, ...hexToRgb(hex)] as const);
  let s = 0;
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    while (s < stops.length - 2 && t > stops[s + 1]![0]) s++;
    const a = stops[s]!;
    const b = stops[s + 1]!;
    const f = b[0] === a[0] ? 0 : Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0])));
    out[i * 3] = Math.round(a[1] + (b[1] - a[1]) * f);
    out[i * 3 + 1] = Math.round(a[2] + (b[2] - a[2]) * f);
    out[i * 3 + 2] = Math.round(a[3] + (b[3] - a[3]) * f);
  }
  return out;
}

/** True on little-endian platforms (all current browsers), where ImageData pixels read as 0xAABBGGRR. */
const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

/** Pack one opaque RGB colour for a Uint32Array view over ImageData. */
export function packRgba(r: number, g: number, b: number, littleEndian = LITTLE_ENDIAN): number {
  return littleEndian ? ((0xff << 24) | (b << 16) | (g << 8) | r) >>> 0 : ((r << 24) | (g << 16) | (b << 8) | 0xff) >>> 0;
}

/** 256-entry packed LUT ready to write into a Uint32Array view of ImageData. */
export function buildInfernoLut(littleEndian = LITTLE_ENDIAN): Uint32Array {
  const rgb = buildInfernoRgb();
  const lut = new Uint32Array(256);
  for (let i = 0; i < 256; i++) lut[i] = packRgba(rgb[i * 3]!, rgb[i * 3 + 1]!, rgb[i * 3 + 2]!, littleEndian);
  return lut;
}

let cached: Uint32Array | null = null;
export function infernoLut(): Uint32Array {
  return (cached ??= buildInfernoLut());
}

/** CSS colour for a magnitude 0..255. */
export function infernoCss(index: number): string {
  const rgb = buildInfernoRgbCached();
  const i = Math.max(0, Math.min(255, Math.round(index)));
  return `rgb(${rgb[i * 3]}, ${rgb[i * 3 + 1]}, ${rgb[i * 3 + 2]})`;
}

let cachedRgb: Uint8ClampedArray | null = null;
function buildInfernoRgbCached(): Uint8ClampedArray {
  return (cachedRgb ??= buildInfernoRgb());
}
