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
};

/**
 * Triggers the server-side official refresh and reports exactly what the server
 * returned. The observation date is always the date the server reported, never
 * the browser's idea of today.
 */
export function RefreshMarketData({
  currentObservationDate,
}: RefreshMarketDataProps) {
  const router = useRouter();
  const [state, setState] = useState<RefreshState>({ kind: "idle" });

  async function refresh() {
    setState({ kind: "refreshing" });

    try {
      const response = await fetch("/api/market-data/refresh", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ force: false }),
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
            ? "Latest available official data"
            : `Latest available official data · observation date ${currentObservationDate}`}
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
          </>
        ) : null}
        {state.kind === "unchanged" ? (
          <>
            No newer official data available · observation date{" "}
            {state.observationDate ?? "not reported"}
          </>
        ) : null}
        {state.kind === "unavailable" ? state.message : null}
      </p>
    </div>
  );
}
