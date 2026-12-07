import type { ReactNode } from "react";
import { AlertCircleIcon } from "@/components/icons";
import { cn } from "@/lib/cn";

type ErrorStateProps = {
  title?: string;
  message: string;
  action?: ReactNode;
  compact?: boolean;
  className?: string;
};

export function ErrorState({
  title = "Something went wrong",
  message,
  action,
  compact = false,
  className,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        "border border-border border-l-2 border-l-danger bg-surface px-4",
        compact ? "py-3" : "py-4",
        className,
      )}
    >
      <div className="flex gap-2.5">
        <AlertCircleIcon className="mt-0.5 shrink-0 text-danger" />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium leading-[18px] text-ink">
            {title}
          </p>
          <p className="mt-0.5 text-[13px] leading-[18px] text-muted">
            {message}
          </p>
          {action ? <div className="mt-2">{action}</div> : null}
        </div>
      </div>
    </div>
  );
}
