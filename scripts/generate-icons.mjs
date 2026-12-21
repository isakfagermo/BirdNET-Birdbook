// Renders the PWA icon set from SVG sources.
// Usage: node scripts/generate-icons.mjs [srcDir] [outDir]
// Custom installations can point srcDir at their own icon.svg / icon-maskable.svg.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { Resvg } from "@resvg/resvg-js";

const src = resolve(process.argv[2] ?? "apps/web/public/icons");
const out = resolve(process.argv[3] ?? src);
mkdirSync(out, { recursive: true });

const jobs = [
  ["icon.svg", "icon-192.png", 192],
  ["icon.svg", "icon-512.png", 512],
  ["icon-maskable.svg", "icon-maskable-192.png", 192],
  ["icon-maskable.svg", "icon-maskable-512.png", 512],
  // iOS ignores transparency and rounds corners itself, so use the full-bleed variant.
  ["icon-maskable.svg", "apple-touch-icon.png", 180],
  ["favicon.svg", "favicon-32.png", 32],
];

for (const [file, name, size] of jobs) {
  const svg = readFileSync(join(src, file));
  const png = new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng();
  writeFileSync(join(out, name), png);
  console.log(`wrote ${name}`);
}
