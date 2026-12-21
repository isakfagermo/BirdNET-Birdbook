import { CalendarDays, Filter, ListFilter, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { useDetectionsInfinite, useSpeciesListQuery } from "@/api/queries";
import { useLocale } from "@/hooks/useLocale";
import { formatCalendarDate, formatNumber, formatPercent, speciesName, stationDateKey } from "@/lib/format";
import { DetectionRow } from "@/components/birds/DetectionRow";
import { Button } from "@/components/ui/Button";
import { Sheet } from "@/components/ui/Sheet";
import { Segmented } from "@/components/ui/Segmented";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState, ErrorState } from "@/components/ui/States";
import { cn } from "@/lib/cn";
import { CONFIDENCE_STEPS, SORTS, filtersToParams, hasActiveFilters, parseFilters, toQuery, type RecordingFilterState, type RecordingSort } from "./filters";
import { SpeciesPicker } from "./SpeciesPicker";

export default function RecordingsPage() {
  const { t } = useTranslation(["recordings", "common"]);
  const locale = useLocale();
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => parseFilters(params), [params]);
  const query = useMemo(() => toQuery(filters), [filters]);
  const q = useDetectionsInfinite(query);
  const speciesList = useSpeciesListQuery("all");
  const [dateOpen, setDateOpen] = useState(false);
  const [speciesOpen, setSpeciesOpen] = useState(false);

  const update = (patch: Partial<RecordingFilterState>) => setParams(filtersToParams({ ...filters, ...patch }), { replace: true });

  const items = useMemo(() => q.data?.pages.flatMap((p) => p.items) ?? [], [q.data]);
  const total = q.data?.pages[0]?.total;

  // Infinite scroll with an explicit "Load more" button as the accessible fallback.
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !q.hasNextPage) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !q.isFetchingNextPage) void q.fetchNextPage();
      },
      { rootMargin: "600px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [q.hasNextPage, q.isFetchingNextPage, q.fetchNextPage, q]);

  const dateLabel = filters.date
    ? formatCalendarDate(filters.date, locale)
    : filters.from || filters.to
      ? `${filters.from ? formatCalendarDate(filters.from, locale) : "…"} – ${filters.to ? formatCalendarDate(filters.to, locale) : "…"}`
      : t("anyDate");

  const speciesLabel = (() => {
    if (!filters.species.length) return t("allSpecies");
    if (filters.species.length === 1) {
      const s = speciesList.data?.find((x) => x.id === filters.species[0]);
      if (s) return speciesName(s.names, locale, s.scientificName);
    }
    return t("speciesSelected", { count: filters.species.length });
  })();

  return (
    <div className="animate-fade-in">
      <header className="mb-4">
        <h1 className="text-[2rem] leading-tight font-semibold">{t("title")}</h1>
        <p className="mt-1 text-ink-muted">{t("subtitle")}</p>
      </header>

      <section aria-label={t("filters")} className="mb-3 space-y-3">
        <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:flex-wrap md:px-0">
          <FilterChip icon={<CalendarDays className="size-5" aria-hidden />} active={!!(filters.date || filters.from || filters.to)} onClick={() => setDateOpen(true)}>
            {dateLabel}
          </FilterChip>
          <FilterChip icon={<ListFilter className="size-5" aria-hidden />} active={filters.species.length > 0} onClick={() => setSpeciesOpen(true)}>
            {speciesLabel}
          </FilterChip>
          <label className="relative inline-flex shrink-0">
            <span className="sr-only">{t("minConfidence")}</span>
            <select
              value={String(filters.minConfidence)}
              onChange={(e) => update({ minConfidence: Number(e.target.value) })}
              className={cn(
                "min-h-11 appearance-none rounded-full border px-4 pr-9 text-base font-medium",
                filters.minConfidence > 0 ? "border-primary bg-primary text-primary-ink" : "border-line bg-surface text-ink",
              )}
            >
              {CONFIDENCE_STEPS.map((c) => (
                <option key={c} value={String(c)}>
                  {c === 0 ? `${t("minConfidence")}: ${t("anyConfidence")}` : t("minConfidenceValue", { value: formatPercent(c, locale) })}
                </option>
              ))}
            </select>
            <Filter className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2" aria-hidden />
          </label>
          <label className="relative inline-flex shrink-0">
            <span className="sr-only">{t("common:sort.label")}</span>
            <select
              value={filters.sort}
              onChange={(e) => update({ sort: e.target.value as RecordingSort })}
              className="min-h-11 appearance-none rounded-full border border-line bg-surface px-4 pr-9 text-base font-medium text-ink"
            >
              {SORTS.map((s) => (
                <option key={s} value={s}>
                  {t(`common:sort.${s}`)}
                </option>
              ))}
            </select>
            <ListFilter className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2" aria-hidden />
          </label>
          {hasActiveFilters(filters) && (
            <button
              type="button"
              onClick={() => setParams(filtersToParams({ species: [], minConfidence: 0, sort: filters.sort }), { replace: true })}
              className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3 font-medium text-primary-fg hover:bg-surface-2"
            >
              <X className="size-4" aria-hidden />
              {t("clearFilters")}
            </button>
          )}
        </div>
        <p className="text-[0.9375rem] text-ink-muted tabular" aria-live="polite">
          {q.isSuccess && (total !== undefined ? t("results", { count: total }) : `${formatNumber(items.length, locale)}${q.hasNextPage ? "+" : ""}`)}
        </p>
      </section>

      {q.isPending ? (
        <div className="space-y-2" aria-busy="true">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-[72px]" />
          ))}
        </div>
      ) : q.isError && items.length === 0 ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title={hasActiveFilters(filters) ? t("empty") : t("emptyNoFilters")}>
          {hasActiveFilters(filters) && (
            <Button variant="secondary" onClick={() => setParams(new URLSearchParams(), { replace: true })}>
              {t("clearFilters")}
            </Button>
          )}
        </EmptyState>
      ) : (
        <>
          <ul className={cn("divide-y divide-line transition-opacity", q.isPlaceholderData && "opacity-60")}>
            {items.map((d) => (
              <DetectionRow key={d.id} detection={d} timeStyle="datetime" />
            ))}
          </ul>
          <div ref={sentinel} />
          {q.hasNextPage && (
            <div className="mt-4 flex justify-center">
              <Button variant="secondary" onClick={() => void q.fetchNextPage()} disabled={q.isFetchingNextPage}>
                {q.isFetchingNextPage ? t("common:loading") : t("common:loadMore")}
              </Button>
            </div>
          )}
          {q.isError && <ErrorState error={q.error} onRetry={() => void q.fetchNextPage()} compact className="mt-4" />}
        </>
      )}

      <DateSheet open={dateOpen} onOpenChange={setDateOpen} filters={filters} onApply={(patch) => update(patch)} />
      <SpeciesPicker open={speciesOpen} onOpenChange={setSpeciesOpen} selected={filters.species} onApply={(species) => update({ species })} />
    </div>
  );
}

function FilterChip({ icon, active, onClick, children }: { icon: React.ReactNode; active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-haspopup="dialog"
      className={cn(
        "inline-flex min-h-11 max-w-[16rem] shrink-0 items-center gap-2 rounded-full border px-4 text-base font-medium",
        active ? "border-primary bg-primary text-primary-ink" : "border-line bg-surface text-ink hover:bg-surface-2",
      )}
    >
      {icon}
      <span className="truncate">{children}</span>
    </button>
  );
}

type DateMode = "any" | "day" | "range";

function DateSheet({
  open,
  onOpenChange,
  filters,
  onApply,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  filters: RecordingFilterState;
  onApply: (patch: Partial<RecordingFilterState>) => void;
}) {
  const { t } = useTranslation(["recordings", "common"]);
  const today = stationDateKey();
  const initialMode: DateMode = filters.date ? "day" : filters.from || filters.to ? "range" : "any";
  const [mode, setMode] = useState<DateMode>(initialMode);
  const [day, setDay] = useState(filters.date ?? today);
  const [from, setFrom] = useState(filters.from ?? "");
  const [to, setTo] = useState(filters.to ?? today);
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setMode(initialMode);
      setDay(filters.date ?? today);
      setFrom(filters.from ?? "");
      setTo(filters.to ?? today);
    }
  }

  const apply = () => {
    if (mode === "any") onApply({ date: undefined, from: undefined, to: undefined });
    else if (mode === "day") onApply({ date: day || today, from: undefined, to: undefined });
    else onApply({ date: undefined, from: from || undefined, to: to || undefined });
    onOpenChange(false);
  };

  const input = "min-h-12 w-full rounded-xl border border-line bg-surface px-3 text-[1.0625rem] text-ink";
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={t("date")}
      footer={
        <Button className="w-full" onClick={apply}>
          {t("applyFilters")}
        </Button>
      }
    >
      <Segmented
        label={t("date")}
        value={mode}
        onChange={setMode}
        options={[
          { value: "any", label: t("anyDate") },
          { value: "day", label: t("singleDay") },
          { value: "range", label: t("dateRange") },
        ]}
      />
      <div className="mt-4 space-y-4">
        {mode === "day" && (
          <label className="block">
            <span className="mb-1 block font-medium">{t("date")}</span>
            <input type="date" className={input} value={day} max={today} onChange={(e) => setDay(e.target.value)} />
          </label>
        )}
        {mode === "range" && (
          <>
            <label className="block">
              <span className="mb-1 block font-medium">{t("dateFrom")}</span>
              <input type="date" className={input} value={from} max={to || today} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label className="block">
              <span className="mb-1 block font-medium">{t("dateTo")}</span>
              <input type="date" className={input} value={to} min={from || undefined} max={today} onChange={(e) => setTo(e.target.value)} />
            </label>
          </>
        )}
      </div>
    </Sheet>
  );
}
