import { ChevronRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { useLocale } from "@/hooks/useLocale";
import { useNow } from "@/hooks/useNow";
import { cn } from "@/lib/cn";
import { speciesName } from "@/lib/format";
import { useRealtimeStore, type PendingEntry } from "@/stores/realtime";
import { SpeciesImage } from "@/components/ui/SpeciesImage";
import { Tag } from "@/components/ui/Tag";

/** BirdNET-Go updates a bird it is hearing every few seconds; silence longer than this means the snapshot is stale. */
const STALE_AFTER_MS = 60_000;

/**
 * Birds BirdNET-Go is hearing at this moment (its "pending" detections), shown
 * only while there are any. Rejected candidates are left out; a bird that has
 * just been confirmed stays until BirdNET-Go drops it.
 *
 * The box opens and closes smoothly: its height animates (grid rows 0fr ↔ 1fr)
 * so the rest of the page slides instead of jumping, while the card fades and
 * settles into place. The last birds stay rendered during the closing animation.
 */
export function HearingNow() {
  const { t } = useTranslation("dashboard");
  const locale = useLocale();
  const pending = useRealtimeStore((s) => s.pending);
  const pendingAt = useRealtimeStore((s) => s.pendingAt);
  const now = useNow(5_000);

  const birds = useMemo(() => {
    const bySpecies = new Map<string, PendingEntry>();
    for (const p of pending) {
      if (p.status === "rejected") continue;
      const prev = bySpecies.get(p.speciesId);
      // A confirmed entry wins over an in-progress one for the same species.
      if (!prev || (prev.status !== "approved" && p.status === "approved")) bySpecies.set(p.speciesId, p);
    }
    return [...bySpecies.values()];
  }, [pending]);

  const visible = birds.length > 0 && now - pendingAt <= STALE_AFTER_MS;

  // What is drawn: the current birds, or the last ones while the box closes.
  const [shown, setShown] = useState<PendingEntry[]>(birds);
  if (birds.length > 0 && birds !== shown) setShown(birds);

  // Open one frame after mounting collapsed, so the browser has a start state to animate from.
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!visible) {
      setOpen(false);
      return;
    }
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setOpen(true));
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, [visible]);

  if (shown.length === 0) return null;

  return (
    <div
      className={cn(
        "grid transition-[grid-template-rows] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
        open ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
      )}
      aria-hidden={!open || undefined}
      inert={!open}
      data-state={open ? "open" : "closed"}
      onTransitionEnd={(e) => {
        // Fully closed: drop the content so nothing stale lingers in the page.
        if (e.target === e.currentTarget && !visible) setShown([]);
      }}
    >
      <div className="min-h-0 overflow-hidden">
        <section
          aria-labelledby="hearing-heading"
          className={cn(
            "mb-8 rounded-card border border-line bg-surface p-4 shadow-sm",
            "transition-[opacity,translate,scale] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
            open ? "translate-y-0 scale-100 opacity-100" : "-translate-y-2 scale-[0.98] opacity-0",
          )}
        >
          <h2 id="hearing-heading" className="flex items-center gap-2.5 text-lg font-semibold">
            <span className="relative flex size-3" aria-hidden>
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-sage opacity-75 motion-reduce:animate-none" />
              <span className="relative inline-flex size-3 rounded-full bg-primary" />
            </span>
            {t("hearingNowTitle")}
          </h2>
          {/* Announce changes politely to screen readers; the list itself is the content. */}
          <ul className="mt-3 divide-y divide-line" aria-live="polite">
            {shown.map((b) => {
              const name = speciesName(b.names, locale, b.scientificName);
              return (
                <li key={b.speciesId} className="animate-fade-in">
                  <Link to={`/birds/${b.speciesId}`} className="group flex min-h-16 items-center gap-3 rounded-xl py-2">
                    <SpeciesImage src={`/api/v1/species/${b.speciesId}/image`} alt="" className="size-14 shrink-0 rounded-xl" eager />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[1.0625rem] font-semibold group-hover:underline">{name}</span>
                      <span className="mt-0.5 block">
                        {b.status === "approved" ? (
                          <Tag tone="success">{t("hearingNowConfirmed")}</Tag>
                        ) : (
                          <span className="text-[0.9375rem] text-ink-muted">{t("hearingNowListening")}</span>
                        )}
                      </span>
                    </span>
                    <ChevronRight className="size-5 shrink-0 text-ink-muted" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </div>
  );
}
