import { ClockIcon } from "@/components/icons";
import { cn } from "@/lib/cn";

type SnapshotState = "fresh" | "aging" | "stale" | "loading" | "unavailable";

const labels: Record<SnapshotState, string> = {
  fresh: "Snapshot current",
  aging: "Snapshot aging",
  stale: "Snapshot stale",
  loading: "Loading snapshot",
  unavailable: "Snapshot not loaded",
};

const dotStyles: Record<SnapshotState, string> = {
  fresh: "bg-success",
  aging: "bg-muted",
  stale: "bg-danger",
  loading: "bg-disabled-text",
  unavailable: "bg-disabled-text",
};

type SnapshotBadgeProps = {
  state?: SnapshotState;
  detail?: string;
  className?: string;
};

export function SnapshotBadge({
  state = "unavailable",
  detail,
  className,
}: SnapshotBadgeProps) {
  const label = labels[state];

  return (
    <span
      role="status"
      title={detail}
      className={cn(
        "inline-flex h-[22px] max-w-full items-center gap-1.5 rounded-chip border border-border bg-surface px-2.5 text-[12px] leading-none text-muted",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn("h-1.5 w-1.5 shrink-0 rounded-full", dotStyles[state])}
      />
      <ClockIcon className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">{label}</span>
    </span>
  );
}
