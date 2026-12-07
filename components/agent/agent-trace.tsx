import {
  AlertCircleIcon,
  CheckIcon,
} from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Panel } from "@/components/ui/panel";
import { cn } from "@/lib/cn";

export type AgentTraceStatus = "pending" | "active" | "done" | "failed";

export type AgentTraceItem = {
  id: string;
  label: string;
  status: AgentTraceStatus;
  detail?: string;
  duration?: string;
};

const statusLabels: Record<AgentTraceStatus, string> = {
  pending: "Pending",
  active: "In progress",
  done: "Complete",
  failed: "Failed",
};

function TraceStep({ item }: { item: AgentTraceItem }) {
  return (
    <li className="flex gap-3">
      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center">
        {item.status === "done" ? (
          <CheckIcon className="text-success" />
        ) : item.status === "failed" ? (
          <AlertCircleIcon className="text-danger" />
        ) : (
          <span
            aria-hidden="true"
            className={cn(
              "block h-2 w-2 rounded-full",
              item.status === "active"
                ? "bg-action"
                : "border border-border bg-surface",
            )}
          />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-[13px] leading-[18px] text-ink">
            {item.label}
            <span className="sr-only">: {statusLabels[item.status]}</span>
          </p>
          {item.duration ? (
            <span className="tnum text-[12px] leading-4 text-muted">
              {item.duration}
            </span>
          ) : null}
        </div>
        {item.detail ? (
          <p className="mt-0.5 text-[12px] leading-4 text-muted">
            {item.detail}
          </p>
        ) : null}
      </div>
    </li>
  );
}

type AgentTraceProps = {
  items?: readonly AgentTraceItem[];
  status?: "idle" | "running" | "complete" | "failed";
};

const statusBadges = {
  idle: "Idle",
  running: "Running",
  complete: "Complete",
  failed: "Failed",
} as const;

export function AgentTrace({ items = [], status = "idle" }: AgentTraceProps) {
  return (
    <Panel
      title="Agent activity"
      description="Observable system actions only. Internal reasoning is never exposed."
      action={<Badge variant="outline">{statusBadges[status]}</Badge>}
    >
      {items.length === 0 ? (
        <EmptyState
          title="No activity yet"
          description="Market search, route calculation and evidence checks will appear here during a run."
        />
      ) : (
        <ol aria-live="polite" className="space-y-3">
          {items.map((item) => (
            <TraceStep key={item.id} item={item} />
          ))}
        </ol>
      )}
    </Panel>
  );
}
