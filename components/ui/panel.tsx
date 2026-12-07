import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

type PanelProps = {
  title?: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
  flush?: boolean;
  className?: string;
  bodyClassName?: string;
};

export function Panel({
  title,
  description,
  action,
  children,
  flush = false,
  className,
  bodyClassName,
}: PanelProps) {
  const hasHeader = Boolean(title || description || action);

  return (
    <section
      className={cn(
        "rounded-panel border border-border bg-surface",
        className,
      )}
    >
      {hasHeader ? (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            {title ? (
              <h2 className="type-section text-ink">{title}</h2>
            ) : null}
            {description ? (
              <p className="mt-1 max-w-[72ch] text-[13px] leading-[18px] text-muted">
                {description}
              </p>
            ) : null}
          </div>
          {action ? <div className="shrink-0">{action}</div> : null}
        </div>
      ) : null}
      <div className={cn(!flush && "p-5", bodyClassName)}>{children}</div>
    </section>
  );
}
