/**
 * Chart colours. Everything is a CSS variable so light and dark mode each use
 * their own validated token values (see styles/index.css):
 *  - one data hue (sage) for single-series bars: 3.6:1 on the light surface,
 *    6.5:1 on the dark surface, above the 3:1 minimum for graphics;
 *  - the hovered/active bar steps up to the primary text green;
 *  - axes, grid and labels use the recessive text and line tokens, never the data hue.
 */
export const chartColors = {
  bar: "var(--sage)",
  barActive: "var(--primary-fg)",
  grid: "var(--line)",
  axis: "var(--ink-muted)",
  cursor: "var(--surface-2)",
  noDataFill: "var(--surface-2)",
  noDataStroke: "var(--ink-muted)",
} as const;

/**
 * Sequential heatmap ramp: one hue (primary green) from the empty surface to
 * full strength. In dark mode --primary-fg is a light green, so the ramp runs
 * dark → light there, still monotonic in lightness. Static class names so
 * Tailwind generates them; no inline style elements (CSP style-src 'self').
 */
export const heatmapLevels = [
  "bg-surface-2",
  "bg-primary-fg/20",
  "bg-primary-fg/40",
  "bg-primary-fg/60",
  "bg-primary-fg/80",
  "bg-primary-fg",
] as const;

/** Map a value to a ramp level: 0 is always level 0; anything above 0 gets at least level 1. */
export function heatLevel(value: number, max: number): number {
  if (value <= 0 || max <= 0) return 0;
  const steps = heatmapLevels.length - 1;
  return Math.min(steps, Math.max(1, Math.ceil((value / max) * steps)));
}
