import { Link, NavLink } from "react-router";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import { useConfig } from "@/app/config";
import { NAV_ITEMS } from "./nav";
import { Logo } from "./Logo";
import { LanguageSwitch } from "./LanguageSwitch";

export function Sidebar() {
  const { t } = useTranslation();
  const cfg = useConfig();
  const items = NAV_ITEMS.filter((i) => (i.key === "statistics" ? cfg.features.statistics : true));
  return (
    <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r border-line bg-surface/60 px-4 py-6 lg:flex">
      <Link to="/" className="mb-8 flex items-center gap-3 rounded-xl px-2 py-1 text-primary-fg">
        <Logo className="size-9" />
        <span className="text-lg leading-tight font-semibold text-ink">{cfg.appName}</span>
      </Link>
      <nav aria-label={t("nav.main")}>
        <ul className="space-y-1">
          {items.map(({ to, key, icon: Icon, end }) => (
            <li key={key}>
              <NavLink
                to={to}
                end={end}
                className={({ isActive }) =>
                  cn(
                    "flex min-h-12 items-center gap-3 rounded-xl px-3 text-[1.0625rem] font-medium transition-colors",
                    isActive ? "bg-surface-2 text-primary-fg" : "text-ink-muted hover:bg-surface-2 hover:text-ink",
                  )
                }
              >
                <Icon className="size-6" strokeWidth={1.9} aria-hidden />
                {t(`nav.${key}`)}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <div className="mt-auto px-1">
        <LanguageSwitch />
      </div>
    </aside>
  );
}
