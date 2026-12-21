import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useStatsDaily, useStatsHeatmap, useStatsHourly, useStatsMonthly, type StatsRange } from "@/api/queries";
import { BarChart, type BarDatum } from "@/components/charts/BarChart";
import { ChartCard } from "@/components/charts/ChartCard";
import { DataTable } from "@/components/charts/DataTable";
import { HeatmapGrid } from "@/components/charts/HeatmapGrid";
import { Skeleton } from "@/components/ui/Skeleton";
import { hourLabel } from "@/lib/format";
import { daySpan } from "./period";
import { hourRange, type StatsFormat } from "./useStatsFormat";

interface CardProps {
  range: StatsRange;
  fmt: StatsFormat;
  className?: string;
}

/* ------------------------------ Per day ------------------------------ */

export function DailyCard({ range, fmt, className }: CardProps) {
  const { t } = useTranslation("statistics");
  const q = useStatsDaily(range);
  const title = t("dailyTitle");
  const days = q.data?.days;

  const data = useMemo<BarDatum[]>(() => {
    if (!days) return [];
    const n = days.length;
    const multiYear = n > 0 && days[0]!.date.slice(0, 4) !== days[n - 1]!.date.slice(0, 4);
    return days.map((d) => ({
      key: d.date,
      tick: n <= 7 ? fmt.weekdayShort(d.date) : n > 92 ? fmt.monthShort(d.date.slice(0, 7), multiYear) : fmt.shortDate(d.date),
      label: fmt.fullDate(d.date),
      value: d.count,
    }));
  }, [days, fmt]);

  const busiest = useMemo(() => {
    let best: { date: string; count: number } | null = null;
    for (const d of days ?? []) if (d.count !== null && d.count > 0 && (!best || d.count > best.count)) best = { date: d.date, count: d.count };
    return best;
  }, [days]);

  return (
    <ChartCard
      title={title}
      subtitle={busiest ? t("busiestDay", { date: fmt.shortDate(busiest.date), value: fmt.number(busiest.count) }) : undefined}
      status={q.status}
      error={q.error}
      onRetry={() => void q.refetch()}
      dimmed={q.isPlaceholderData}
      className={className}
      table={
        days && (
          <DataTable
            caption={title}
            rows={[...days].reverse()}
            getKey={(d) => d.date}
            columns={[
              { key: "date", header: t("dateCol"), rowHeader: true, render: (d) => fmt.fullDate(d.date) },
              {
                key: "count",
                header: t("count"),
                align: "right",
                render: (d) => (d.count === null ? <span className="text-ink-muted">{t("noData")}</span> : fmt.number(d.count)),
              },
            ]}
          />
        )
      }
    >
      <BarChart
        data={data}
        ariaLabel={t("chartAria", { title })}
        formatValue={fmt.detections}
        formatTick={fmt.axisNumber}
        noDataLabel={t("noData")}
        xInterval={data.length <= 7 ? 0 : "preserveStartEnd"}
      />
    </ChartCard>
  );
}

/* ---------------------------- Through the day ---------------------------- */

export function HourlyCard({ range, fmt, className }: CardProps) {
  const { t } = useTranslation("statistics");
  const q = useStatsHourly(range);
  const title = t("hourlyTitle");
  const hours = q.data?.hours;

  const data = useMemo<BarDatum[]>(
    () => (hours ?? []).map((v, h) => ({ key: String(h), tick: hourLabel(h), label: hourRange(h), value: v })),
    [hours],
  );
  const peak = useMemo(() => {
    if (!hours) return null;
    let best = -1;
    hours.forEach((v, h) => {
      if (v > 0 && (best < 0 || v > (hours[best] ?? 0))) best = h;
    });
    return best >= 0 ? best : null;
  }, [hours]);

  return (
    <ChartCard
      title={title}
      subtitle={peak !== null ? t("peakHour", { hours: hourRange(peak) }) : undefined}
      status={q.status}
      error={q.error}
      onRetry={() => void q.refetch()}
      dimmed={q.isPlaceholderData}
      className={className}
      table={
        hours && (
          <DataTable
            caption={title}
            rows={hours.map((v, h) => ({ h, v }))}
            getKey={(r) => String(r.h)}
            columns={[
              { key: "hour", header: t("hour"), rowHeader: true, render: (r) => hourRange(r.h) },
              { key: "count", header: t("count"), align: "right", render: (r) => fmt.number(r.v) },
            ]}
          />
        )
      }
    >
      <BarChart
        data={data}
        ariaLabel={t("chartAria", { title })}
        formatValue={fmt.detections}
        formatTick={fmt.axisNumber}
        noDataLabel={t("noData")}
        xInterval={2}
      />
    </ChartCard>
  );
}

/* ---------------------------- Through the year ---------------------------- */

export function MonthlyCard({ range, fmt, className }: CardProps) {
  const { t } = useTranslation("statistics");
  const q = useStatsMonthly(range);
  const title = t("monthlyTitle");
  const months = q.data?.months;

  const data = useMemo<BarDatum[]>(() => {
    if (!months) return [];
    const multiYear = months.length > 0 && months[0]!.month.slice(0, 4) !== months[months.length - 1]!.month.slice(0, 4);
    return months.map((m) => ({ key: m.month, tick: fmt.monthShort(m.month, multiYear), label: fmt.monthLong(m.month), value: m.count }));
  }, [months, fmt]);

  return (
    <ChartCard
      title={title}
      status={q.status}
      error={q.error}
      onRetry={() => void q.refetch()}
      dimmed={q.isPlaceholderData}
      className={className}
      table={
        months && (
          <DataTable
            caption={title}
            rows={[...months].reverse()}
            getKey={(m) => m.month}
            columns={[
              { key: "month", header: t("month"), rowHeader: true, render: (m) => fmt.monthLong(m.month) },
              { key: "count", header: t("count"), align: "right", render: (m) => fmt.number(m.count) },
            ]}
          />
        )
      }
    >
      <BarChart
        data={data}
        ariaLabel={t("chartAria", { title })}
        formatValue={fmt.detections}
        formatTick={fmt.axisNumber}
        noDataLabel={t("noData")}
        xInterval={data.length <= 12 ? 0 : "preserveStartEnd"}
      />
    </ChartCard>
  );
}

/* ---------------------------- Weekday × hour ---------------------------- */

export function HeatmapCard({ range, fmt, className, resolved }: CardProps & { resolved?: { from: string; to: string } }) {
  const { t } = useTranslation("statistics");
  const q = useStatsHeatmap(range);
  const title = t("heatmapTitle");
  const rows = q.data?.rows;

  const peak = useMemo(() => {
    let best: { r: number; h: number; v: number } | null = null;
    rows?.forEach((row, r) =>
      row.forEach((v, h) => {
        if (v > 0 && (!best || v > best.v)) best = { r, h, v };
      }),
    );
    return best as { r: number; h: number; v: number } | null;
  }, [rows]);

  // The gateway limits the heatmap to the most recent 366 days of long ranges.
  const limited = !!(q.data && resolved && daySpan(q.data.from, q.data.to) < daySpan(resolved.from, resolved.to));
  const describe = (r: number, h: number, v: number) =>
    t("heatmapCell", { day: fmt.weekdayLongNames[r] ?? "", hours: hourRange(h), value: fmt.detections(v) });

  return (
    <ChartCard
      title={title}
      subtitle={limited && q.data ? t("heatmapLimited", { range: fmt.range(q.data.from, q.data.to) }) : undefined}
      status={q.status}
      error={q.error}
      onRetry={() => void q.refetch()}
      dimmed={q.isPlaceholderData}
      className={className}
      skeleton={<Skeleton className="h-52 w-full" />}
      table={
        rows && (
          <DataTable
            caption={title}
            rows={rows.map((row, r) => ({ r, row }))}
            getKey={(x) => String(x.r)}
            columns={[
              { key: "day", header: t("day"), rowHeader: true, render: (x) => fmt.weekdayLongNames[x.r] },
              ...Array.from({ length: 24 }, (_, h) => ({
                key: `h${h}`,
                header: hourLabel(h),
                align: "right" as const,
                render: (x: { r: number; row: number[] }) => fmt.number(x.row[h] ?? 0),
              })),
            ]}
          />
        )
      }
    >
      {rows && (
        <HeatmapGrid
          rows={rows}
          rowLabels={fmt.weekdayNames}
          hourLabel={hourLabel}
          describeCell={describe}
          summary={
            peak
              ? t("heatmapPeak", { day: fmt.weekdayLongNames[peak.r] ?? "", hours: hourRange(peak.h) })
              : t("noActivity")
          }
          ariaLabel={t("chartAria", { title })}
          lessLabel={t("less")}
          moreLabel={t("more")}
        />
      )}
    </ChartCard>
  );
}
