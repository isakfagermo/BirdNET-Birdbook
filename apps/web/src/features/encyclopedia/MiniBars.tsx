import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Locale } from "@companion/shared";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/cn";

/**
 * Lightweight accessible bar chart (no chart library) for species pages.
 * Values are readable via title tooltips and an optional data table.
 */
export function MiniBars({
  title,
  description,
  labels,
  values,
  locale,
  tickEvery = 1,
  highlightIndex,
}: {
  title: string;
  description: string;
  labels: string[];
  values: number[];
  locale: Locale;
  tickEvery?: number;
  highlightIndex?: number;
}) {
  const { t } = useTranslation("statistics");
  const [showTable, setShowTable] = useState(false);
  const id = useId();
  const max = Math.max(1, ...values);
  return (
    <figure className="rounded-2xl bg-surface p-4 shadow-card">
      <figcaption className="mb-3 flex items-center justify-between gap-2">
        <span className="font-semibold">{title}</span>
        <button
          type="button"
          onClick={() => setShowTable((s) => !s)}
          aria-expanded={showTable}
          aria-controls={id}
          className="min-h-11 rounded-lg px-2 text-[0.9375rem] font-medium text-primary-fg hover:bg-surface-2"
        >
          {showTable ? t("hideTable") : t("showTable")}
        </button>
      </figcaption>
      <div role="img" aria-label={description} className="flex h-32 items-end gap-[3px]">
        {values.map((v, i) => (
          <div key={i} className="flex h-full flex-1 flex-col justify-end" title={`${labels[i]}: ${formatNumber(v, locale)}`}>
            <div
              className={cn("w-full rounded-t-[4px]", v === 0 ? "bg-surface-2" : i === highlightIndex ? "bg-accent" : "bg-sage")}
              style={{ height: `${v === 0 ? 2 : Math.max(4, (v / max) * 100)}%` }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex gap-[3px] text-[0.75rem] text-ink-muted" aria-hidden>
        {labels.map((l, i) => (
          <span key={i} className="flex-1 text-center tabular">
            {i % tickEvery === 0 ? l : ""}
          </span>
        ))}
      </div>
      {showTable && (
        <div id={id} className="mt-3 max-h-64 overflow-auto">
          <table className="w-full text-left text-[0.9375rem]">
            <tbody>
              {labels.map((l, i) => (
                <tr key={i} className="border-t border-line">
                  <th scope="row" className="py-1.5 font-normal text-ink-muted">
                    {l}
                  </th>
                  <td className="py-1.5 text-right tabular">{formatNumber(values[i] ?? 0, locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </figure>
  );
}
