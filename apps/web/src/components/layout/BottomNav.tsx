import { NavLink } from "react-router";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import { useConfig } from "@/app/config";
import { NAV_ITEMS } from "./nav";

export function BottomNav() {
  const { t } = useTranslation();
  const cfg = useConfig();
  const items = NAV_ITEMS.filter((i) => (i.key === "statistics" ? cfg.features.statistics : true));
  return (
    <nav
      aria-label={t("nav.main")}
      className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 pb-safe backdrop-blur-md lg:hidden"
    >
      <ul className="mx-auto flex max-w-xl items-stretch justify-around pl-[max(0.25rem,env(safe-area-inset-left))] pr-[max(0.25rem,env(safe-area-inset-right))]">
        {items.map(({ to, key, icon: Icon, end }) => (
          <li key={key} className="flex-1">
            <NavLink
              to={to}
              end={end}
              className={({ isActive }) =>
                cn(
                  "flex min-h-16 flex-col items-center justify-center gap-1 rounded-xl px-1 pt-1.5 pb-1 text-[0.8125rem] font-medium transition-colors",
                  isActive ? "text-primary-fg" : "text-ink-muted hover:text-ink",
                )
              }
            >
              {({ isActive }) => (
                <>
                  <span className={cn("flex h-8 w-14 items-center justify-center rounded-full transition-colors", isActive && "bg-surface-2")}>
                    <Icon className="size-6" strokeWidth={isActive ? 2.2 : 1.8} aria-hidden />
                  </span>
                  <span className="leading-none">{t(`nav.${key}`)}</span>
                </>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
