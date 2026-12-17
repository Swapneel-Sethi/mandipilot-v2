"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

type RefreshPayload = {
  status?: string;
  code?: string;
  message?: string;
  observationDate?: string;
  capturedAt?: string;
  latestAvailableDate?: string;
  rowCount?: number;
};

/**
 * The one place refresh outcomes become user-facing text. Every branch reports
 * what the server actually said, so a missing key, an unreachable source and a
 * materially thinner feed stay distinguishable.
 */
function statusText(state: RefreshState): string {
  switch (state.kind) {
    case "idle":
      return "";
    case "refreshing":
      return "Refreshing";
    case "updated":
      return `Updated · observation date ${state.observationDate ?? "not reported"}. Prices only; charges not refreshed. Run a new comparison to use the new snapshot.`;
    case "unchanged":
      return `No newer market data available · observation date ${state.observationDate ?? "not reported"}. Charges were not refreshed.`;
    case "unavailable":
      return state.message;
  }
}

type RefreshState =
  | { kind: "idle" }
  | { kind: "refreshing" }
  | {
      kind: "updated";
      observationDate: string | null;
      capturedAt: string | null;
      rowCount: number | null;
    }
  | { kind: "unchanged"; observationDate: string | null }
  | { kind: "unavailable"; message: string };

type RefreshMarketDataProps = {
  currentObservationDate: string | null;
  /**
   * `panel` is the Sources page layout. `compact` is the single global header
   * control, so the same behaviour is never implemented twice.
   */
  variant?: "panel" | "compact";
};

/**
 * Triggers the server-side official refresh and reports exactly what the server
 * returned. The observation date is always the date the server reported, never
 * the browser's idea of today.
 */
export function RefreshMarketData({
  currentObservationDate,
  variant = "panel",
}: RefreshMarketDataProps) {
  const router = useRouter();
  const [state, setState] = useState<RefreshState>({ kind: "idle" });

  async function refresh() {
    setState({ kind: "refreshing" });

    try {
      // The public refresh endpoint is rate limited and does not require an
      // API key. It calls the same server side refresh service and applies the
      // same validation, coverage and activation guards.
      const response = await fetch("/api/market-data/check-refresh", {
        method: "POST",
      });

      const payload = (await response.json()) as RefreshPayload;

      if (payload.status === "updated") {
        setState({
          kind: "updated",
          observationDate: payload.observationDate ?? null,
          capturedAt: payload.capturedAt ?? null,
          rowCount: typeof payload.rowCount === "number" ? payload.rowCount : null,
        });
        // Re-render the server components so every panel reads the snapshot
        // that was just activated.
        router.refresh();
        return;
      }

      if (payload.code === "UNCHANGED") {
        setState({
          kind: "unchanged",
          observationDate:
            payload.observationDate ?? payload.latestAvailableDate ?? null,
        });
        return;
      }

      // Report the server's own reason, so a missing key, an unreachable
      // source and a thinner feed are not collapsed into one vague message.
      setState({
        kind: "unavailable",
        message: payload.message ?? "Refresh unavailable",
      });
    } catch {
      setState({ kind: "unavailable", message: "Refresh unavailable" });
    }
  }

  const busy = state.kind === "refreshing";

  if (variant === "compact") {
    return (
      <span className="flex items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={refresh}
          disabled={busy}
          aria-label="Refresh latest market data"
        >
          {busy ? "Refreshing" : "Refresh data"}
        </Button>
        <span className="max-w-[17ch] text-[11px] leading-4 text-ink-soft">
          Prices only; charges not refreshed.
        </span>
        <span
          role="status"
          aria-live="polite"
          className="max-w-[24ch] text-[11px] leading-4 text-ink-soft"
        >
          {statusText(state)}
        </span>
      </span>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="secondary"
          size="sm"
          onClick={refresh}
          disabled={busy}
          aria-label="Refresh latest market data"
        >
          {busy ? "Refreshing" : "Refresh latest market data"}
        </Button>
        <span className="type-meta text-muted">
          {currentObservationDate === null
            ? "Latest available market data"
            : `Latest available market data · observation date ${currentObservationDate}`}
        </span>
      </div>

      <p
        role="status"
        aria-live="polite"
        className="min-h-[18px] text-[13px] leading-[18px] text-ink-soft"
      >
        {state.kind === "idle" ? "" : null}
        {state.kind === "refreshing" ? "Refreshing" : null}
        {state.kind === "updated" ? (
          <>
            Updated · observation date{" "}
            {state.observationDate ?? "not reported"}
            {state.capturedAt === null ? "" : ` · captured at ${state.capturedAt}`}
            {state.rowCount === null
              ? ""
              : ` · ${state.rowCount.toLocaleString("en-IN")} observations`}
            . Prices only; charges not refreshed. Run a new comparison to use the new snapshot.
          </>
        ) : null}
        {state.kind === "unchanged" ? (
          <>
            No newer market data available · observation date{" "}
            {state.observationDate ?? "not reported"}. Charges were not refreshed.
          </>
        ) : null}
        {state.kind === "unavailable" ? state.message : null}
      </p>
    </div>
  );
}
