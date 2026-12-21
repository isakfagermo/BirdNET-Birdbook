import { useMemo } from "react";
import { Bar, BarChart as RBarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { BarShapeProps } from "recharts";
import { chartColors } from "./palette";
import { useReducedMotion } from "./useReducedMotion";

export interface BarDatum {
  /** Unique key (date, hour, month). */
  key: string;
  /** Short axis label. */
  tick: string;
  /** Full label for the tooltip. */
  label: string;
  /** `null` = no data for this slot (drawn as a dashed placeholder, never as 0). */
  value: number | null;
}

interface Row extends BarDatum {
  v: number | null;
  ghost: number | null;
}

/** A clean axis maximum and evenly spaced ticks (step of 1, 2, 2.5 or 5 × 10ⁿ). */
export function niceScale(max: number, targetTicks = 4): { max: number; ticks: number[] } {
  if (!(max > 0)) return { max: 1, ticks: [0, 1] };
  const raw = max / targetTicks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const nice = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  const step = Math.max(1, nice * mag);
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(Math.round(v));
  return { max: top, ticks };
}

function NoDataShape(props: BarShapeProps) {
  const { x, y, width, height } = props;
  if (!width || !height || height <= 0) return null;
  const thin = width < 6;
  return (
    <rect
      x={x + (thin ? 0 : 0.5)}
      y={y + 0.5}
      width={Math.max(0, width - (thin ? 0 : 1))}
      height={Math.max(0, height - 1)}
      rx={thin ? 0 : 4}
      fill={chartColors.noDataFill}
      stroke={thin ? "none" : chartColors.noDataStroke}
      strokeOpacity={0.6}
      strokeDasharray="3 3"
    />
  );
}

/**
 * Single-series column chart. One hue for every bar; hovered bar steps up to
 * the primary green. Slots without data render as a dashed full-height ghost
 * column so "no data" never looks like zero. Wrapped as role="img" with a
 * description; exact values live in the card's table view.
 */
export function BarChart({
  data,
  ariaLabel,
  formatValue,
  formatTick,
  noDataLabel,
  height = 220,
  xInterval = "preserveStartEnd",
}: {
  data: BarDatum[];
  ariaLabel: string;
  /** Tooltip value text, e.g. "1 234 detections". */
  formatValue: (v: number) => string;
  /** Y-axis tick text. */
  formatTick: (v: number) => string;
  noDataLabel: string;
  height?: number;
  xInterval?: number | "preserveStartEnd" | "equidistantPreserveStart";
}) {
  const reduced = useReducedMotion();
  const { rows, scale, ticksByKey, hasNoData } = useMemo(() => {
    const max = data.reduce((m, d) => (d.value !== null && d.value > m ? d.value : m), 0);
    const scale = niceScale(max);
    const rows: Row[] = data.map((d) => ({ ...d, v: d.value, ghost: d.value === null ? scale.max : null }));
    return {
      rows,
      scale,
      ticksByKey: new Map(data.map((d) => [d.key, d.tick])),
      hasNoData: data.some((d) => d.value === null),
    };
  }, [data]);

  const dense = data.length > 62;
  const radius: [number, number, number, number] = dense ? [0, 0, 0, 0] : [4, 4, 0, 0];

  return (
    <div>
      <div role="img" aria-label={ariaLabel} className="w-full select-none">
        <ResponsiveContainer width="100%" height={height}>
          <RBarChart
            data={rows}
            margin={{ top: 8, right: 4, bottom: 0, left: 0 }}
            barCategoryGap={dense ? 0 : "22%"}
            accessibilityLayer={false}
          >
            <CartesianGrid vertical={false} stroke={chartColors.grid} strokeWidth={1} />
            <XAxis
              dataKey="key"
              tickFormatter={(k: string) => ticksByKey.get(k) ?? ""}
              interval={xInterval}
              minTickGap={8}
              tickLine={false}
              axisLine={{ stroke: chartColors.grid }}
              tick={{ fill: chartColors.axis, fontSize: 12 }}
              tickMargin={6}
            />
            <YAxis
              domain={[0, scale.max]}
              ticks={scale.ticks}
              allowDecimals={false}
              tickFormatter={formatTick}
              tickLine={false}
              axisLine={false}
              width={40}
              tick={{ fill: chartColors.axis, fontSize: 12 }}
            />
            <Tooltip
              cursor={{ fill: chartColors.cursor, opacity: 0.6 }}
              isAnimationActive={false}
              content={({ active, payload }) => {
                const row = payload?.[0]?.payload as Row | undefined;
                if (!active || !row) return null;
                return (
                  <div className="rounded-xl border border-line bg-surface px-3 py-2 text-sm shadow-card">
                    <p className="text-base font-semibold text-ink tabular">
                      {row.value === null ? noDataLabel : formatValue(row.value)}
                    </p>
                    <p className="text-ink-muted">{row.label}</p>
                  </div>
                );
              }}
            />
            <Bar
              dataKey="v"
              stackId="s"
              fill={chartColors.bar}
              activeBar={{ fill: chartColors.barActive }}
              radius={radius}
              maxBarSize={24}
              isAnimationActive={!reduced}
              animationDuration={400}
            />
            {hasNoData && (
              <Bar dataKey="ghost" stackId="s" shape={NoDataShape} activeBar={NoDataShape} isAnimationActive={false} maxBarSize={24} />
            )}
          </RBarChart>
        </ResponsiveContainer>
      </div>
      {hasNoData && (
        <p className="mt-2 flex items-center gap-2 text-sm text-ink-muted">
          <span aria-hidden className="inline-block h-3 w-3 rounded-[3px] border border-dashed border-ink-muted/60 bg-surface-2" />
          {noDataLabel}
        </p>
      )}
    </div>
  );
}
