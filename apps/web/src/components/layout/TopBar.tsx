import { Link } from "react-router";
import { useConfig } from "@/app/config";
import { Logo } from "./Logo";

/** Mobile top bar: home mark. (The language selector lives at the bottom of Home.) */
export function TopBar() {
  const cfg = useConfig();
  return (
    <header className="flex items-center justify-between pt-safe lg:hidden">
      <Link to="/" aria-label={cfg.appName} className="-ml-2 inline-flex size-12 items-center justify-center rounded-xl text-primary-fg">
        <Logo className="size-8" />
      </Link>
    </header>
  );
}
