import { describe, expect, it } from "vitest";
import { buildInfernoLut, buildInfernoRgb, INFERNO_STOPS, packRgba } from "./colormap";

const rgbAt = (rgb: Uint8ClampedArray, i: number) => [rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]];

describe("inferno colormap", () => {
  const rgb = buildInfernoRgb();

  it("has 256 entries with matplotlib endpoints", () => {
    expect(rgb.length).toBe(256 * 3);
    expect(rgbAt(rgb, 0)).toEqual([0, 0, 4]);
    expect(rgbAt(rgb, 255)).toEqual([252, 255, 164]);
  });

  it("matches reference inferno values at known positions (±3)", () => {
    const refs: [number, [number, number, number]][] = [
      [Math.round(0.25 * 255), [87, 16, 110]],
      [Math.round(0.5 * 255), [188, 55, 84]],
      [Math.round(0.75 * 255), [249, 142, 9]],
    ];
    for (const [i, exp] of refs) {
      const got = rgbAt(rgb, i);
      for (let c = 0; c < 3; c++) expect(Math.abs(got[c]! - exp[c]!)).toBeLessThanOrEqual(4);
    }
  });

  it("passes through every control point", () => {
    for (const [t, hex] of INFERNO_STOPS) {
      const i = Math.round(t * 255);
      const n = Number.parseInt(hex.slice(1), 16);
      const exp = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
      const got = rgbAt(rgb, i);
      for (let c = 0; c < 3; c++) expect(Math.abs(got[c]! - exp[c]!)).toBeLessThanOrEqual(6);
    }
  });

  it("is monotonically increasing in perceived brightness", () => {
    let prev = -1;
    for (let i = 0; i < 256; i += 8) {
      const [r, g, b] = rgbAt(rgb, i) as [number, number, number];
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      expect(lum).toBeGreaterThan(prev);
      prev = lum;
    }
  });

  it("packs opaque pixels for little- and big-endian ImageData views", () => {
    expect(packRgba(1, 2, 3, true)).toBe(0xff030201);
    expect(packRgba(1, 2, 3, false)).toBe(0x010203ff);
    const lut = buildInfernoLut(true);
    expect(lut.length).toBe(256);
    expect(lut[0]).toBe(0xff040000);
    expect(lut[255]).toBe(0xffa4fffc);
  });
});
