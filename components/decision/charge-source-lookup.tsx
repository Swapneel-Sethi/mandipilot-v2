"use client";

import { useState } from "react";
import { indicativeSellerOverlay } from "@/lib/search/indicative-math";
import { formatPaiseAsRupees } from "@/lib/format-money";
import { Button } from "@/components/ui/button";

type Estimate = { chargeType: string; rate: string; payer: "seller" | "buyer" | "unknown"; approximateAmountPaise: number; quote: string; source: Source };
type Source = { title: string; url: string; snippet: string; sourceType?: "government" | "unverified" | "published" };

type LookupState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "done"; message: string; sources: Source[]; estimates: Estimate[]; searchedAt?: string };

type ChargeSourceLookupProps = {
  marketId: string;
  marketName: string;
  commodityId: string;
  quantityKg: number;
  grossSaleValuePaise: number;
  baselineNetPaise: number;
  unresolvedSellerChargeTypes: string[];
};

/**
 * Offers published charge-schedule sources for one destination market.
 *
 * Research estimates remain separate from the verified artifact, cost lines and recommendation.
 */
export function ChargeSourceLookup({
  marketId,
  marketName,
  commodityId,
  quantityKg,
  grossSaleValuePaise,
  baselineNetPaise,
  unresolvedSellerChargeTypes,
}: ChargeSourceLookupProps) {
  const [state, setState] = useState<LookupState>({ kind: "idle" });

  async function lookup() {
    setState({ kind: "loading" });
    try {
      const response = await fetch("/api/market-charges", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ marketId, commodityId, quantityKg, grossSaleValuePaise }),
      });
      const body = (await response.json()) as {
        message?: string;
        sources?: Source[];
        estimates?: Estimate[];
        searchedAt?: string;
      };
      setState({
        kind: "done",
        message: body.message ?? "No sources returned.",
        sources: Array.isArray(body.sources) ? body.sources : [],
        estimates: Array.isArray(body.estimates) ? body.estimates.filter(estimate => estimate.payer !== "buyer") : [],
        searchedAt: body.searchedAt,
      });
    } catch {
      setState({
        kind: "done",
        message:
          "Source lookup failed. The charges shown above are unchanged and still sourced from the assumption registry.",
        sources: [],
        estimates: [],
      });
    }
  }

  const overlay = state.kind === "done" ? indicativeSellerOverlay(baselineNetPaise, unresolvedSellerChargeTypes, state.estimates) : null;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={lookup}
          disabled={state.kind === "loading"}
          aria-label={`Find published charge schedule for ${marketName}`}
        >
          {state.kind === "loading"
            ? "Searching sources"
            : "Search for missing charges"}
        </Button>
        <span className="text-[12px] leading-4 text-muted">
          Search this destination’s published sources for possible rates. Results are unverified and do not change the comparison.
        </span>
      </div>

      {state.kind === "done" ? (
        <div className="mt-2" role="status" aria-live="polite">
          <p className="text-[12px] leading-[18px] text-muted">{state.message}</p>
          {state.estimates.length === 0 ? <p className="mt-1 text-[12px] text-muted">No usable numerical estimates were extracted. The missing charges remain unknown; the displayed total is incomplete.</p> : null}
          {state.estimates.length > 0 ? (
            <div className="mt-3 rounded-panel border border-border p-3">
              <p className="text-[12px] text-ink">Indicative research only · AI-assisted, unverified · payer and current applicability must be checked. Not included in the comparison, net realization or ranking.</p>
              <ul className="mt-2 space-y-2">
                {state.estimates.map((estimate, index) => (
                  <li key={`${estimate.source.url}-${index}`} className="text-[12px] text-muted">
                    <span className="font-medium text-ink">{estimate.chargeType.replaceAll("_", " ")} · {estimate.rate} · approximately ₹{formatPaiseAsRupees(estimate.approximateAmountPaise)}</span>
                    <span className="block">“{estimate.quote}”</span>
                    <a className="break-all text-action-strong hover:underline" href={estimate.source.url} target="_blank" rel="noreferrer">{estimate.source.title}</a>
                    <span> · {estimate.source.sourceType === "government" ? "Government domain" : "Unofficial source"}; payer {estimate.payer}; publication date unconfirmed</span>
                  </li>
                ))}
              </ul>
              {overlay ? <p className="mt-3 text-[12px] text-ink">Indicative what-if: ₹{formatPaiseAsRupees(baselineNetPaise)} baseline less ₹{formatPaiseAsRupees(overlay.totalPaise)} in unverified seller charges ≈ ₹{formatPaiseAsRupees(overlay.netPaise)}. {overlay.remaining.length ? `Still unknown: ${overlay.remaining.join(", ")}.` : "Verify all rates and applicability."} This does not change the verified result or ranking.</p> : null}
              {state.searchedAt ? <p className="mt-2 text-[12px] text-muted">Searched {state.searchedAt}</p> : null}
            </div>
          ) : null}
          {state.sources.length > 0 ? (
            <ul className="mt-2 space-y-1.5">
              {state.sources.map((source) => (
                <li key={source.url} className="text-[12px] leading-4">
                  <a
                    className="break-all font-medium text-action-strong hover:underline"
                    href={source.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {source.title}
                  </a>
                  {source.sourceType ? (
                    <span className="ml-2 text-muted">{source.sourceType === "government" ? "Government domain · verify applicability" : source.sourceType === "published" ? "Published schedule · verify applicability" : "Unverified source · verify before use"}</span>
                  ) : null}
                  {source.snippet.length > 0 ? (
                    <span className="block text-muted">{source.snippet}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
