import { CloudOff, Download, ServerCrash } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useConnectionStore } from "@/stores/connection";
import { useLocale } from "@/hooks/useLocale";
import { formatRelative } from "@/lib/format";
import { Button } from "@/components/ui/Button";

export function ConnectionBanner() {
  const { t } = useTranslation();
  const locale = useLocale();
  const online = useConnectionStore((s) => s.online);
  const fromCache = useConnectionStore((s) => s.servedFromCache);
  const lastServedAt = useConnectionStore((s) => s.lastServedAt);
  const upstreamDown = useConnectionStore((s) => s.upstreamDown);
  const setOnline = useConnectionStore((s) => s.setOnline);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, [setOnline]);

  if (!online || fromCache) {
    return (
      <div role="status" className="mb-4 flex items-start gap-3 rounded-2xl bg-surface-2 p-4">
        <CloudOff className="mt-0.5 size-5 shrink-0 text-ink-muted" aria-hidden />
        <p>
          {lastServedAt
            ? t("status.offline", { time: formatRelative(new Date(lastServedAt).toISOString(), locale) })
            : t("status.offlineNoTime")}
        </p>
      </div>
    );
  }
  if (upstreamDown) {
    return (
      <div role="status" className="mb-4 flex items-start gap-3 rounded-2xl bg-surface-2 p-4">
        <ServerCrash className="mt-0.5 size-5 shrink-0 text-ink-muted" aria-hidden />
        <p>{t("status.upstreamDown")}</p>
      </div>
    );
  }
  return null;
}

export function UpdateBanner({ onUpdate, onDismiss }: { onUpdate: () => void; onDismiss: () => void }) {
  const { t } = useTranslation();
  return (
    <div role="status" className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-surface p-4 shadow-card">
      <Download className="size-5 shrink-0 text-primary-fg" aria-hidden />
      <p className="min-w-0 flex-1">{t("update.available")}</p>
      <div className="flex gap-2">
        <Button size="sm" variant="ghost" onClick={onDismiss}>
          {t("update.later")}
        </Button>
        <Button size="sm" onClick={onUpdate}>
          {t("update.apply")}
        </Button>
      </div>
    </div>
  );
}
