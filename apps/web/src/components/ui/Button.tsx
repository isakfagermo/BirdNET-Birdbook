import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

type Variant = "primary" | "secondary" | "subtle" | "ghost";
type Size = "md" | "sm";

const variants: Record<Variant, string> = {
  primary: "bg-primary text-primary-ink hover:bg-primary-hover active:scale-[0.98]",
  secondary: "bg-surface text-ink border border-line hover:bg-surface-2",
  subtle: "bg-surface-2 text-ink hover:bg-surface-3",
  ghost: "text-primary-fg hover:bg-surface-2",
};
const sizes: Record<Size, string> = {
  md: "min-h-12 px-5 text-[1.0625rem] gap-2",
  sm: "min-h-10 px-4 text-base gap-1.5",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", className, type = "button", ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        "inline-flex items-center justify-center rounded-xl font-medium transition-[background-color,transform,color] duration-150 disabled:opacity-50 disabled:pointer-events-none select-none",
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    />
  );
});

export const IconButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { label: string; tone?: "plain" | "primary" | "subtle" }>(
  function IconButton({ label, tone = "plain", className, type = "button", children, ...props }, ref) {
    return (
      <button
        ref={ref}
        type={type}
        aria-label={label}
        title={label}
        className={cn(
          "inline-flex size-12 shrink-0 items-center justify-center rounded-full transition-colors duration-150 disabled:opacity-50",
          tone === "primary" && "bg-primary text-primary-ink hover:bg-primary-hover",
          tone === "subtle" && "bg-surface-2 text-ink hover:bg-surface-3",
          tone === "plain" && "text-ink hover:bg-surface-2",
          className,
        )}
        {...props}
      >
        {children}
      </button>
    );
  },
);
