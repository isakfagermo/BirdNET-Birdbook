import { useMemo, useState } from "react";
import { cn } from "@/lib/cn";
import { heatLevel, heatmapLevels } from "./palette";

const HOUR_TICKS = [0, 6, 12, 18, 23];

/**
 * Weekday × hour heatmap as a CSS grid (rows Mon..Sun, 24 hour columns).
 * One sequential green ramp with a legend. Hover or tap a cell to read its
 * value below the grid; every value is also available in the table view.
 */
export function HeatmapGrid({
  rows,
  rowLabels,
  hourLabel,
  describeCell,
  summary,
  ariaLabel,
  lessLabel,
  moreLabel,
}: {
  /** rows[weekday][hour] */
  rows: number[][];
  rowLabels: string[];
  hourLabel: (h: number) => string;
  /** Full text for one cell, e.g. "Tue 06:00–07:00: 42 detections". */
  describeCell: (row: number, hour: number, value: number) => string;
  /** Shown when no cell is selected, e.g. the busiest hour. */
  summary: string;
  ariaLabel: string;
  lessLabel: string;
  moreLabel: string;
}) {
  const [active, setActive] = useState<{ r: number; h: number } | null>(null);
  const max = useMemo(() => rows.reduce((m, row) => Math.max(m, ...row), 0), [rows]);

  const readout = active ? describeCell(active.r, active.h, rows[active.r]?.[active.h] ?? 0) : summary;

  return (
    <div>
      <div role="img" aria-label={ariaLabel} onPointerLeave={() => setActive(null)}>
        <div className="grid grid-cols-[auto_repeat(24,minmax(0,1fr))] gap-[2px]">
          {rows.map((row, r) => (
            <div key={r} className="contents">
              <div className="pr-2 text-xs leading-none text-ink-muted self-center">{rowLabels[r]}</div>
              {row.map((value, h) => {
                const isActive = active?.r === r && active.h === h;
                return (
                  <div
                    key={h}
                    title={describeCell(r, h, value)}
                    onPointerEnter={() => setActive({ r, h })}
                    onClick={() => setActive({ r, h })}
                    className={cn(
                      "aspect-square min-h-2.5 rounded-[3px] transition-[outline-color] duration-100",
                      heatmapLevels[heatLevel(value, max)],
                      isActive ? "outline-2 outline-offset-1 outline-ink" : "outline-transparent",
                    )}
                  />
                );
              })}
            </div>
          ))}
          <div aria-hidden />
          {HOUR_TICKS.map((h) => (
            <div
              key={h}
              aria-hidden
              className={cn("pt-1.5 text-xs text-ink-muted tabular whitespace-nowrap", h === 23 && "justify-self-end")}
              style={{ gridColumnStart: h + 2, gridRowStart: rows.length + 1 }}
            >
              {hourLabel(h)}
            </div>
          ))}
        </div>
      </div>

      <p className="mt-3 min-h-6 text-base text-ink tabular">{readout}</p>

      <div className="mt-2 flex items-center gap-2 text-sm text-ink-muted" aria-hidden>
        <span>{lessLabel}</span>
        <span className="flex gap-[2px]">
          {heatmapLevels.map((cls) => (
            <span key={cls} className={cn("size-3.5 rounded-[3px]", cls)} />
          ))}
        </span>
        <span>{moreLabel}</span>
      </div>
    </div>
  );
}
