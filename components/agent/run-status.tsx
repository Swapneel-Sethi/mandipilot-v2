import { cn } from "@/lib/cn";

type RunState = "idle" | "running" | "verifying" | "complete" | "failed" | "manual";

const stateStyles: Record<RunState, { dot: string; label: string }> = {
  idle: { dot: "bg-disabled-text", label: "Idle" },
  running: { dot: "bg-action", label: "Analysis running" },
  verifying: { dot: "bg-action", label: "Checking evidence" },
  complete: { dot: "bg-success", label: "Analysis complete" },
  failed: { dot: "bg-danger", label: "Analysis failed" },
  manual: { dot: "bg-muted", label: "Manual analysis" },
};

type RunStatusProps = {
  state?: RunState;
  message?: string;
  className?: string;
};

export function RunStatus({
  state = "idle",
  message,
  className,
}: RunStatusProps) {
  const current = stateStyles[state];

  return (
    <p
      role="status"
      aria-live="polite"
      className={cn(
        "flex items-center gap-2 text-[12px] leading-4 text-muted",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn("h-1.5 w-1.5 shrink-0 rounded-full", current.dot)}
      />
      <span>{current.label}</span>
      {message ? <span className="text-muted">· {message}</span> : null}
    </p>
  );
}
