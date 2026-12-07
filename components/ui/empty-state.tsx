import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

type EmptyStateProps = {
  title: string;
  description: string;
  action?: ReactNode;
  compact?: boolean;
  className?: string;
};

export function EmptyState({
  title,
  description,
  action,
  compact = false,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex max-w-[56ch] flex-col items-start",
        compact ? "py-3" : "py-7",
        className,
      )}
    >
      <p className="font-display text-[15px] font-medium leading-5 text-ink">
        {title}
      </p>
      <p className="mt-1 text-[13px] leading-[18px] text-muted">
        {description}
      </p>
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}
