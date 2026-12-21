import { CalendarRange } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type { StatsPeriod } from "@companion/shared";
import type { StatsRange } from "@/api/queries";
import { Button } from "@/components/ui/Button";
import { Segmented } from "@/components/ui/Segmented";
import { Sheet } from "@/components/ui/Sheet";
import { addDays } from "@/lib/format";
import { MAX_CUSTOM_DAYS, PERIODS, validateCustomRange, type CustomRangeError } from "./period";

/**
 * Global period filter: preset chips plus a custom range in a sheet with two
 * native date inputs (best mobile experience, no calendar widget to fight).
 */
export function PeriodSelector({
  range,
  today,
  rangeText,
  onChange,
}: {
  range: StatsRange;
  today: string;
  /** Resolved dates of the current selection, e.g. "15–21 Dec 2026". */
  rangeText?: string;
  onChange: (r: StatsRange) => void;
}) {
  const { t } = useTranslation("statistics");
  const [open, setOpen] = useState(false);

  const options = PERIODS.map((p) => ({ value: p, label: t(`period.${p}`) }));

  return (
    <div className="space-y-2">
      <Segmented<StatsPeriod>
        label={t("period.label")}
        value={range.period}
        options={options}
        onChange={(p) => {
          if (p === "custom") setOpen(true);
          else onChange({ period: p });
        }}
      />
      <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1">
        {rangeText && (
          <p className="text-base text-ink-muted tabular" aria-live="polite">
            {rangeText}
          </p>
        )}
        {range.period === "custom" && (
          <Button variant="ghost" size="sm" className="-ml-2 min-h-11" onClick={() => setOpen(true)}>
            <CalendarRange className="size-4" aria-hidden />
            {t("customChange")}
          </Button>
        )}
      </div>
      <CustomRangeSheet
        open={open}
        onOpenChange={setOpen}
        today={today}
        initialFrom={range.period === "custom" && range.from ? range.from : addDays(today, -13)}
        initialTo={range.period === "custom" && range.to ? range.to : today}
        onApply={(from, to) => {
          onChange({ period: "custom", from, to });
          setOpen(false);
        }}
      />
    </div>
  );
}

function CustomRangeSheet({
  open,
  onOpenChange,
  today,
  initialFrom,
  initialTo,
  onApply,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  today: string;
  initialFrom: string;
  initialTo: string;
  onApply: (from: string, to: string) => void;
}) {
  const { t } = useTranslation("statistics");
  // Remount the form each time the sheet opens so it starts from the current selection.
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={t("customTitle")} description={t("customBody")}>
      {open && <CustomRangeForm today={today} initialFrom={initialFrom} initialTo={initialTo} onApply={onApply} />}
    </Sheet>
  );
}

function CustomRangeForm({
  today,
  initialFrom,
  initialTo,
  onApply,
}: {
  today: string;
  initialFrom: string;
  initialTo: string;
  onApply: (from: string, to: string) => void;
}) {
  const { t } = useTranslation("statistics");
  const fromId = useId();
  const toId = useId();
  const errorId = useId();
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(initialTo);
  const [error, setError] = useState<CustomRangeError | null>(null);

  const errorText = error
    ? error === "order"
      ? t("customErrorOrder")
      : error === "future"
        ? t("customErrorFuture")
        : error === "tooLong"
          ? t("customErrorTooLong", { count: Math.floor(MAX_CUSTOM_DAYS / 365) })
          : t("customErrorInvalid")
    : null;

  const inputCls =
    "mt-1 block min-h-12 w-full rounded-xl border border-line bg-surface px-3 text-[1.0625rem] text-ink tabular aria-[invalid=true]:border-danger";

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const err = validateCustomRange(from, to, today);
        setError(err);
        if (!err) onApply(from, to > today ? today : to);
      }}
      className="space-y-4"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={fromId} className="font-medium">
            {t("customFrom")}
          </label>
          <input
            id={fromId}
            type="date"
            value={from}
            max={to && to < today ? to : today}
            required
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            onChange={(e) => {
              setFrom(e.target.value);
              setError(null);
            }}
            className={inputCls}
          />
        </div>
        <div>
          <label htmlFor={toId} className="font-medium">
            {t("customTo")}
          </label>
          <input
            id={toId}
            type="date"
            value={to}
            min={from || undefined}
            max={today}
            required
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            onChange={(e) => {
              setTo(e.target.value);
              setError(null);
            }}
            className={inputCls}
          />
        </div>
      </div>
      {errorText && (
        <p id={errorId} role="alert" className="text-danger">
          {errorText}
        </p>
      )}
      <Button type="submit" className="w-full">
        {t("customApply")}
      </Button>
    </form>
  );
}
