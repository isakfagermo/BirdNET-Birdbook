import { ArrowUpDown, Bird, ChevronDown, ChevronRight, Search, X } from "lucide-react";
import { useDeferredValue, useMemo } from "react";
import { Link, useSearchParams } from "react-router";
import { normaliseSearch } from "./search";
import { useTranslation } from "react-i18next";
import type { SpeciesSummary } from "@companion/shared";
import { useSpeciesListQuery } from "@/api/queries";
import { useLocale } from "@/hooks/useLocale";
import { useNow } from "@/hooks/useNow";
import { compareNames, speciesName } from "@/lib/format";
import { heardLabel } from "@/lib/heard";
import { SpeciesImage } from "@/components/ui/SpeciesImage";
import { ErrorState, EmptyState } from "@/components/ui/States";
import { Skeleton } from "@/components/ui/Skeleton";
import { cn } from "@/lib/cn";

type SortKey = "recent" | "count" | "alphabetical" | "firstSeen";
const SORTS: SortKey[] = ["recent", "count", "alphabetical", "firstSeen"];

export default function BirdsPage() {
  const { t } = useTranslation(["birds", "common"]);
  const locale = useLocale();
  const now = useNow(60_000);
  const [params, setParams] = useSearchParams();
  const query = params.get("q") ?? "";
  const sortParam = params.get("sort") as SortKey | null;
  const sort: SortKey = sortParam && SORTS.includes(sortParam) ? sortParam : "recent";
  const deferredQuery = useDeferredValue(query);
  const birds = useSpeciesListQuery("bird");
  const others = useSpeciesListQuery("other");

  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const list = useMemo(() => {
    const name = (s: SpeciesSummary) => speciesName(s.names, locale, s.scientificName);
    const q = normaliseSearch(deferredQuery.trim());
    let rows = birds.data ?? [];
    if (q) {
      rows = rows.filter((s) => [s.scientificName, ...Object.values(s.names)].some((n) => normaliseSearch(n).includes(q)));
    }
    const sorted = [...rows];
    switch (sort) {
      case "count":
        sorted.sort((a, b) => b.totalDetections - a.totalDetections);
        break;
      case "alphabetical":
        sorted.sort((a, b) => compareNames(name(a), name(b), locale));
        break;
      case "firstSeen":
        sorted.sort((a, b) => (b.firstDetectedAt ?? "").localeCompare(a.firstDetectedAt ?? ""));
        break;
      default:
        sorted.sort((a, b) => (b.lastDetectedAt ?? "").localeCompare(a.lastDetectedAt ?? ""));
    }
    return sorted;
  }, [birds.data, deferredQuery, sort, locale]);

  return (
    <div className="animate-fade-in">
      <header className="pt-2 pb-5 lg:pt-0">
        <h1 className="text-[2rem] leading-tight font-semibold">{t("title")}</h1>
        {birds.data && <p className="mt-1 text-ink-muted">{t("subtitle", { count: birds.data.length })}</p>}
      </header>

      <div className="sticky top-0 z-20 -mx-4 mb-5 flex flex-col gap-2 bg-bg/95 px-4 pt-safe pb-3 backdrop-blur-md sm:flex-row sm:items-center">
        <label className="relative flex-1">
          <span className="sr-only">{t("search")}</span>
          <Search className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-ink-muted" aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(e) => update("q", e.target.value)}
            placeholder={t("searchPlaceholder")}
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            className="min-h-12 w-full rounded-2xl border border-line bg-surface pr-12 pl-12 text-[1.0625rem] outline-none placeholder:text-ink-muted focus:border-primary [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              type="button"
              onClick={() => update("q", "")}
              aria-label={t("common:close")}
              className="absolute top-1/2 right-1 inline-flex size-11 -translate-y-1/2 items-center justify-center rounded-full text-ink-muted hover:bg-surface-2"
            >
              <X className="size-5" aria-hidden />
            </button>
          )}
        </label>
        <label className="relative inline-flex min-h-12 items-center gap-2 self-end rounded-xl px-3 text-ink-muted hover:bg-surface-2 sm:self-auto">
          <ArrowUpDown className="size-4" aria-hidden />
          <span className="sr-only">{t("common:sort.label")}</span>
          <select
            value={sort}
            onChange={(e) => update("sort", e.target.value === "recent" ? "" : e.target.value)}
            className="appearance-none bg-transparent pr-5 font-medium text-ink outline-none"
          >
            {SORTS.map((s) => (
              <option key={s} value={s}>
                {t(`common:sort.${s}`)}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-3 size-4" aria-hidden />
        </label>
      </div>

      {birds.isPending ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" aria-busy="true">
          {Array.from({ length: 8 }, (_, i) => (
            <li key={i}>
              <Skeleton className="aspect-square rounded-2xl" />
              <Skeleton className="mt-2 h-5 w-2/3" />
            </li>
          ))}
        </ul>
      ) : birds.isError && !birds.data ? (
        <ErrorState error={birds.error} onRetry={() => void birds.refetch()} />
      ) : list.length === 0 ? (
        <EmptyState icon={<Bird className="size-6" aria-hidden />} title={query ? t("noResults", { query }) : t("empty")} />
      ) : (
        <ul className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 lg:grid-cols-4">
          {list.map((s, i) => {
            const name = speciesName(s.names, locale, s.scientificName);
            const heard = heardLabel(s.lastDetectedAt, locale, t, now);
            const today = heard === t("common:heardToday");
            return (
              <li key={s.id}>
                <Link to={`/birds/${s.id}`} className="group block rounded-2xl">
                  <div className="relative">
                    <SpeciesImage src={s.imageUrl} alt="" eager={i < 6} className="aspect-square w-full rounded-2xl" imgClassName="transition-transform duration-500 group-hover:scale-[1.03]" />
                    {s.isNew && (
                      <span className="absolute top-2 left-2 rounded-full bg-surface/90 px-2.5 py-0.5 text-sm font-semibold text-accent-fg backdrop-blur">
                        {t("common:new")}
                      </span>
                    )}
                  </div>
                  <p className="mt-2 truncate text-[1.0625rem] font-semibold group-hover:underline">{name}</p>
                  <p className="truncate text-sm text-ink-muted italic">{s.scientificName}</p>
                  <p className={cn("mt-0.5 flex items-center gap-1.5 text-[0.9375rem]", today ? "text-success-fg" : "text-ink-muted")}>
                    {today && <span className="size-2 rounded-full bg-current" aria-hidden />}
                    {heard}
                  </p>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {others.data && others.data.length > 0 && (
        <section className="mt-10 rounded-2xl bg-surface-2 p-5" aria-labelledby="other-heading">
          <h2 id="other-heading" className="text-lg font-semibold">
            {t("otherSounds")}
          </h2>
          <p className="mt-1 text-ink-muted">{t("otherSoundsBody")}</p>
          <ul className="mt-3 flex flex-wrap gap-2">
            {others.data.map((o) => (
              <li key={o.id}>
                <Link
                  to={`/recordings?species=${o.id}`}
                  className="inline-flex min-h-11 items-center gap-1 rounded-full bg-surface px-4 font-medium hover:bg-surface-3"
                >
                  {speciesName(o.names, locale, o.scientificName)}
                  <ChevronRight className="size-4" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
