import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "@/lib/cn";

export function SectionHeader({
  title,
  subtitle,
  action,
  as: Tag = "h2",
  className,
  id,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  action?: { to: string; label: string };
  as?: "h1" | "h2" | "h3";
  className?: string;
  id?: string;
}) {
  return (
    <div className={cn("mb-4 flex items-end justify-between gap-4", className)}>
      <div className="min-w-0">
        <Tag id={id} className={cn("font-semibold text-ink", Tag === "h1" ? "text-[2rem] leading-tight" : Tag === "h2" ? "text-[1.625rem] leading-tight" : "text-xl")}>
          {title}
        </Tag>
        {subtitle && <p className="mt-1 text-ink-muted tabular">{subtitle}</p>}
      </div>
      {action && (
        <Link
          to={action.to}
          className="-mr-2 inline-flex min-h-12 shrink-0 items-center gap-0.5 rounded-xl px-2 font-medium text-primary-fg hover:bg-surface-2"
        >
          {action.label}
          <ChevronRight className="size-5" aria-hidden />
        </Link>
      )}
    </div>
  );
}
