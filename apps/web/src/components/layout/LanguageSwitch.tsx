import { useTranslation } from "react-i18next";
import { setLanguage } from "@/lib/i18n";
import { useLocale } from "@/hooks/useLocale";
import { cn } from "@/lib/cn";
import type { Locale } from "@companion/shared";

/** Small NO · EN selector. A presentation preference stored on this device. */
export function LanguageSwitch({ className }: { className?: string }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const options: { value: Locale; short: string }[] = [
    { value: "nb", short: "NO" },
    { value: "en", short: "EN" },
  ];
  return (
    <div role="group" aria-label={t("language.label")} className={cn("flex items-center text-[0.95rem] font-medium", className)}>
      {options.map((o, i) => (
        <span key={o.value} className="flex items-center">
          {i > 0 && <span aria-hidden className="text-ink-muted">·</span>}
          <button
            type="button"
            lang={o.value}
            aria-pressed={locale === o.value}
            aria-label={t("language.switchTo", { language: t(`language.${o.value}`) })}
            onClick={() => setLanguage(o.value)}
            className={cn(
              "inline-flex min-h-12 min-w-11 items-center justify-center rounded-lg px-1.5 tracking-wide transition-colors",
              locale === o.value ? "text-ink underline decoration-2 underline-offset-[6px] decoration-accent" : "text-ink-muted hover:text-ink",
            )}
          >
            {o.short}
          </button>
        </span>
      ))}
    </div>
  );
}
