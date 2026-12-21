import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export function Tag({ children, tone = "neutral", className }: { children: ReactNode; tone?: "neutral" | "accent" | "success" | "danger"; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-sm font-medium",
        tone === "neutral" && "bg-surface-2 text-ink-muted",
        tone === "accent" && "bg-accent/20 text-accent-fg",
        tone === "success" && "bg-surface-2 text-success-fg",
        tone === "danger" && "bg-danger/10 text-danger",
        className,
      )}
    >
      {children}
    </span>
  );
}
