import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

type BadgeVariant = "neutral" | "outline" | "action" | "success" | "danger";

const variantStyles: Record<BadgeVariant, string> = {
  neutral: "border-border bg-subtle-surface text-ink-soft",
  outline: "border-border bg-surface text-ink-soft",
  action: "border-action bg-action-tint text-action-strong",
  success: "border-border bg-surface text-success",
  danger: "border-border bg-surface text-danger",
};

type BadgeProps = {
  children: ReactNode;
  variant?: BadgeVariant;
  icon?: ReactNode;
  className?: string;
};

export function Badge({
  children,
  variant = "neutral",
  icon,
  className,
}: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] max-w-full items-center gap-1 rounded-chip border px-2.5 text-[12px] leading-none",
        variantStyles[variant],
        className,
      )}
    >
      {icon ? <span className="shrink-0">{icon}</span> : null}
      <span className="truncate">{children}</span>
    </span>
  );
}
