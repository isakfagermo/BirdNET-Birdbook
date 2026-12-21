import { Check, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSpeciesListQuery } from "@/api/queries";
import { useLocale } from "@/hooks/useLocale";
import { compareNames, formatNumber, speciesName } from "@/lib/format";
import { normaliseSearch } from "@/features/encyclopedia/search";
import { Button } from "@/components/ui/Button";
import { Sheet } from "@/components/ui/Sheet";
import { Skeleton } from "@/components/ui/Skeleton";
import { ErrorState } from "@/components/ui/States";
import { cn } from "@/lib/cn";
import { MAX_SPECIES_FILTER } from "./filters";

/** Searchable multi-select of every species (birds and other sounds) heard at the station. */
export function SpeciesPicker({
  open,
  onOpenChange,
  selected,
  onApply,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  selected: string[];
  onApply: (ids: string[]) => void;
}) {
  const { t } = useTranslation(["recordings", "common"]);
  const locale = useLocale();
  const q = useSpeciesListQuery("all");
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<string[]>(selected);
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setDraft(selected);
      setQuery("");
    }
  }

  const items = useMemo(() => {
    const list = (q.data ?? []).map((s) => ({ ...s, label: speciesName(s.names, locale, s.scientificName) }));
    const needle = normaliseSearch(query);
    const filtered = needle
      ? list.filter((s) => normaliseSearch(`${s.label} ${s.names.en ?? ""} ${s.names.nb ?? ""} ${s.scientificName}`).includes(needle))
      : list;
    return filtered.sort((a, b) => {
      const sa = draft.includes(a.id) ? 0 : 1;
      const sb = draft.includes(b.id) ? 0 : 1;
      return sa - sb || compareNames(a.label, b.label, locale);
    });
    // Re-sorting by selection only when the sheet opens/query changes keeps rows from jumping while ticking.
  }, [q.data, query, locale, open]);

  const toggle = (id: string) =>
    setDraft((d) => (d.includes(id) ? d.filter((x) => x !== id) : d.length >= MAX_SPECIES_FILTER ? d : [...d, id]));

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={t("species")}
      footer={
        <div className="flex items-center gap-3">
          <Button variant="ghost" onClick={() => setDraft([])} disabled={draft.length === 0}>
            {t("allSpecies")}
          </Button>
          <Button
            className="flex-1"
            onClick={() => {
              onApply(draft);
              onOpenChange(false);
            }}
          >
            {t("applyFilters")}
          </Button>
        </div>
      }
    >
      <label className="relative block">
        <span className="sr-only">{t("searchSpecies")}</span>
        <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-ink-muted" aria-hidden />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("searchSpecies")}
          maxLength={80}
          autoComplete="off"
          className="min-h-12 w-full rounded-xl border border-line bg-surface pr-3 pl-11 text-[1.0625rem] placeholder:text-ink-muted"
        />
      </label>
      <p className="mt-2 text-[0.9375rem] text-ink-muted" aria-live="polite">
        {draft.length ? t("speciesSelected", { count: draft.length }) : t("allSpecies")}
      </p>
      {q.isPending ? (
        <div className="mt-3 space-y-2">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-12" />
          ))}
        </div>
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} compact className="mt-3" />
      ) : (
        <ul className="mt-2" role="list">
          {items.map((s) => {
            const checked = draft.includes(s.id);
            const disabled = !checked && draft.length >= MAX_SPECIES_FILTER;
            return (
              <li key={s.id}>
                <label
                  className={cn(
                    "flex min-h-12 cursor-pointer items-center gap-3 rounded-xl px-2 hover:bg-surface-2 has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-[var(--focus)]",
                    disabled && "cursor-not-allowed opacity-50",
                  )}
                >
                  <input type="checkbox" className="sr-only" checked={checked} disabled={disabled} onChange={() => toggle(s.id)} />
                  <span
                    aria-hidden
                    className={cn(
                      "flex size-6 shrink-0 items-center justify-center rounded-md border-2",
                      checked ? "border-primary bg-primary text-primary-ink" : "border-line",
                    )}
                  >
                    {checked && <Check className="size-4" strokeWidth={3} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{s.label}</span>
                    <span className="block truncate text-[0.875rem] text-ink-muted italic" lang="la">
                      {s.scientificName}
                    </span>
                  </span>
                  <span className="text-[0.9375rem] text-ink-muted tabular">{formatNumber(s.totalDetections, locale)}</span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </Sheet>
  );
}
