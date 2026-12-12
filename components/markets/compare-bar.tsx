"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { saveDecisionArtifact } from "@/components/decision/artifact-storage";
import { cn } from "@/lib/cn";
import type { DecisionArtifact } from "../../lib/decision/artifact.ts";
import type { CompareSelection } from "./market-filter-model.ts";

type CompareBarProps = {
  status:
    | "ready"
    | "too_few"
    | "too_many"
    | "ambiguous_grade"
    | "ineligible_market";
  reason: string | null;
  selections: readonly CompareSelection[];
  originMarketId?: string;
  commodityId?: string;
  commodityName?: string;
  quantityKg?: number;
  holdDays?: number;
  priceField?: "modal" | "min" | "max";
  /** Resolved single canonical grade, or null when none applies. */
  grade?: string;
  ambiguousGrades: Record<string, string[]>;
  ineligibleMarketIds: readonly string[];
  onClear: () => void;
  onReset: () => void;
  /** Canonical request body built from validated ids only. */
  compareRequest: Record<string, unknown>;
};

function formatCount(value: number): string {
  return value.toLocaleString("en-IN");
}

const MAX_DESTINATIONS = 4;

/** Fields the compare API accepts; everything else is never sent. */
const COMPARE_ALLOWED_KEYS = [
  "originMarketId",
  "commodityId",
  "quantityKg",
  "quantityUnit",
  "destinationMarketIds",
  "storageDays",
  "priceSelection",
] as const;

function toApiBody(request: Record<string, unknown>): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const key of COMPARE_ALLOWED_KEYS) {
    if (request[key] !== undefined) {
      body[key] = request[key];
    }
  }
  return body;
}

export function CompareBar({
  status,
  reason,
  selections,
  originMarketId,
  commodityId,
  commodityName,
  quantityKg,
  holdDays,
  priceField,
  grade,
  ambiguousGrades,
  ineligibleMarketIds,
  onClear,
  onReset,
  compareRequest,
}: CompareBarProps) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (selections.length === 0) {
    return null;
  }

  const ready = status === "ready";
  const tooMany = status === "too_many";
  const tooFew = status === "too_few";
  const ambiguous = status === "ambiguous_grade";
  const ineligible = status === "ineligible_market";

  async function submit() {
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch("/api/compare", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(toApiBody(compareRequest)),
      });

      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        const message =
          payload && typeof payload === "object" && "error" in payload
            ? String((payload as { error?: { message?: string } }).error?.message)
            : `Compare request failed with status ${response.status}`;
        setError(message);
        return;
      }

      const payload = await response.json();
      const decisionId =
        typeof payload === "object" && payload !== null && "decisionId" in payload
          ? String((payload as { decisionId?: string }).decisionId)
          : null;
      const decisionArtifact =
        typeof payload === "object" &&
        payload !== null &&
        "decisionArtifact" in payload
          ? (payload as { decisionArtifact?: unknown }).decisionArtifact
          : undefined;

      if (decisionId === null || decisionId.length === 0) {
        setError("The compare response did not contain a decision id.");
        return;
      }

      if (typeof window !== "undefined") {
        try {
          saveDecisionArtifact(
            decisionArtifact as DecisionArtifact,
            window.localStorage,
          );
        } catch (saveError) {
          setError(`Decision artifact could not be stored locally: ${String(saveError)}`);
          return;
        }
      } else {
        setError("Local decision artifact storage is unavailable in this browser.");
        return;
      }

      router.push(`/decision/${decisionId}`);
    } catch (submitError) {
      setError(`Compare request failed: ${String(submitError)}`);
    } finally {
      setSubmitting(false);
    }
  }

  const countStatus = tooMany
    ? "limit reached"
    : tooFew
      ? "minimum not met"
      : ambiguous
        ? "grade required"
        : ineligible
          ? "coordinates missing"
          : "ready";

  return (
    <section
      aria-label="Compare selection"
      className={cn(
        "sticky bottom-0 z-30 mt-4 border border-border bg-surface px-4 py-3 sm:px-5",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
          <p aria-live="polite" className="text-[13px] leading-[18px] text-ink">
            <span className="tnum font-medium">{formatCount(selections.length)}</span>{" "}
            of {MAX_DESTINATIONS} selected
            <span className="ml-2">
              <Badge variant={ready ? "success" : "neutral"}>
                {countStatus}
              </Badge>
            </span>
          </p>
          <p className="min-w-0 text-[12px] leading-4 text-muted">
            {selections.map((row) => row.marketName).join(", ")}
          </p>
          <p className="text-[12px] leading-4 text-muted">
            {commodityName ?? commodityId ?? "No commodity"} ·{" "}
            {formatCount(quantityKg ?? 0)} kg · {priceField ?? "modal"} price
            {grade === undefined ? "" : ` · grade ${grade}`}
            {holdDays === undefined || holdDays === 0
              ? ""
              : ` · ${formatCount(holdDays)} hold days`}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={onClear}>
            Clear selection
          </Button>
          <Button variant="secondary" size="sm" onClick={onReset}>
            Reset
          </Button>
          <Button
            size="sm"
            disabled={!ready || submitting}
            onClick={submit}
            aria-describedby="compare-status"
          >
            {submitting ? "Comparing" : "Compare routes"}
          </Button>
        </div>
      </div>

      <p
        id="compare-status"
        className={cn(
          "mt-2 text-[12px] leading-4",
          ready ? "text-muted" : "text-danger",
        )}
        role="status"
      >
        {ready
          ? `${formatCount(selections.length)} destinations selected${grade === undefined ? "" : ` at grade ${grade}`}. The request sends canonical market and commodity ids only; prices are read from the validated snapshot.`
          : (reason ?? "")}
      </p>

      {ineligible && ineligibleMarketIds.length > 0 ? (
        <p className="mt-1 text-[12px] leading-4 text-danger">
          {ineligibleMarketIds.length} selected market
          {ineligibleMarketIds.length === 1 ? "" : "s"} lack validated
          coordinates and cannot be compared:{" "}
          {ineligibleMarketIds.join(", ")}. Select markets with validated
          coordinates.
        </p>
      ) : null}

      {ambiguous && Object.keys(ambiguousGrades).length > 0 ? (
        <ul className="mt-1 space-y-0.5">
          {Object.entries(ambiguousGrades).map(([marketId, grades]) => (
            <li
              key={marketId}
              className="text-[12px] leading-4 text-danger"
            >
              {marketId} reports more than one grade: {grades.join(", ")}. Choose
              one grade for this market.
            </li>
          ))}
        </ul>
      ) : null}

      {error !== null ? (
        <p role="alert" className="mt-1 text-[12px] leading-4 text-danger">
          {error}
        </p>
      ) : null}

      {originMarketId === undefined || commodityId === undefined ? (
        <p className="mt-1 text-[12px] leading-4 text-danger">
          A canonical origin market and commodity are required before comparing.
        </p>
      ) : null}
    </section>
  );
}