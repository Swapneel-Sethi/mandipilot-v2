"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { CostCoverage } from "./cost-coverage";
import { saveDecisionArtifact } from "@/components/decision/artifact-storage";
import { formatPaiseAsRupees } from "@/lib/format-money";
import type { ExpandedCostItem } from "@/lib/guided/expanded-estimate";
import type { DecisionArtifact } from "@/lib/decision/artifact";

type Options = { commodities: { id: string; label: string }[]; origins: { id: string; district: string; reference: string }[]; snapshotCapturedAt: string; snapshotSha256: string; source: { method: "official_api" | "official_csv" | "official_download" | "official_fallback"; publisher: string; url: string } };
type Result = { artifact: DecisionArtifact; expanded: { destinationMarketId: string; baselineNetPaise: number; additionalCostPaise: number; planningNetPaise: number; items: ExpandedCostItem[] }[]; selection: { scope: "district" | "maharashtra"; candidatePoolSize: number; date: string; grade: string; district: string; originReference: string } };

const fieldClass = "mt-2 h-12 w-full rounded-control border border-border bg-surface px-3 text-[15px] text-ink focus:outline-none focus:ring-2 focus:ring-action";

export function GuidedForm() {
  const [options, setOptions] = useState<Options | null>(null);
  const [commodity, setCommodity] = useState("");
  const [quantity, setQuantity] = useState("");
  const [origin, setOrigin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/guided-compare", { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw new Error("Could not load the market list. Please reload the page.");
        setOptions(await response.json() as Options);
      })
      .catch(err => { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Could not load the market list."); });
    return () => controller.abort();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!options) return;
    setBusy(true); setError(""); setResult(null); setSaved(false);
    try {
      const response = await fetch("/api/guided-compare", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ commodityId: commodity, originId: origin, quantityQuintals: quantity, snapshotSha256: options.snapshotSha256 }) });
      const data = await response.json();
      if (response.status === 409 && data.error?.code === "SNAPSHOT_CHANGED") {
        const refreshed = await fetch("/api/guided-compare", { cache: "no-store" });
        if (!refreshed.ok) throw new Error("Market data changed and the list could not be refreshed. Please reload the page.");
        setOptions(await refreshed.json() as Options);
        setCommodity("");
        throw new Error("Market data changed. Please choose a commodity from the updated list.");
      }
      if (!response.ok) throw new Error(data.error?.message ?? "Could not compare these markets.");
      const next = data as Result;
      setResult(next);
      try { saveDecisionArtifact(next.artifact, window.localStorage); setSaved(true); } catch { setSaved(false); }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not compare these markets. Please try again.");
    } finally { setBusy(false); }
  }

  return (
    <div className="space-y-6">
      <form onSubmit={submit} className="rounded-panel border border-border bg-surface p-5 sm:p-6">
        <div>
          <label htmlFor="commodity" className="text-sm font-medium text-ink">Commodity</label>
          <select id="commodity" required value={commodity} onChange={event => (setCommodity(event.target.value), setResult(null))} disabled={!options || options.commodities.length === 0 || busy} className={fieldClass}>
            <option value="">{!options ? "Loading commodities…" : options.commodities.length === 0 ? "No comparable commodities available" : "Select commodity"}</option>
            {options?.commodities.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </div>
        <div className="mt-5 grid gap-5 sm:grid-cols-2">
          <div>
            <label htmlFor="quantity" className="text-sm font-medium text-ink">Quantity (quintal)</label>
            <input id="quantity" required type="number" inputMode="decimal" min="0.01" max="1000000" step="0.01" placeholder="Enter quantity" value={quantity} onChange={event => (setQuantity(event.target.value), setResult(null))} disabled={busy} className={fieldClass} />
          </div>
          <div>
            <label htmlFor="origin" className="text-sm font-medium text-ink">Origin district</label>
            <select id="origin" required value={origin} onChange={event => (setOrigin(event.target.value), setResult(null))} disabled={!options || busy} className={fieldClass}>
              <option value="">Select district</option>
              {options?.origins.map(item => <option key={item.id} value={item.id}>{item.district}</option>)}
            </select>
          </div>
        </div>
        <p className="mt-3 text-xs leading-5 text-muted">Only commodities with comparable market prices are listed. Distances use a mapped district reference locality, not your farm. Only districts with a verified reference are listed.</p>
        {options && <p className="mt-2 text-xs leading-5 text-muted">Price source: {options.source.method === "official_fallback" ? "third-party mirror of AGMARKNET" : options.source.publisher}. <a href={options.source.url} target="_blank" rel="noreferrer" className="underline">Source details</a> · snapshot captured {options.snapshotCapturedAt.slice(0, 10)}.</p>}
        <button type="submit" disabled={!options || options.commodities.length === 0 || busy} className="mt-5 h-12 w-full rounded-control bg-action px-4 text-sm font-semibold text-white hover:bg-action-strong disabled:cursor-not-allowed disabled:opacity-60">{busy ? "Comparing markets…" : "Compare markets"}</button>
        {error && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}
      </form>
      {result && <section aria-live="polite" className="rounded-panel border border-border bg-surface p-5 sm:p-6">
        <h2 className="type-section text-ink">Market comparison</h2>
        <p className="mt-2 text-sm leading-6 text-muted">
          {result.selection.scope === "district" ? `Markets in ${result.selection.district}` : "No comparable pair was available in your district; showing Maharashtra markets"}. Showing the {Math.min(4, result.selection.candidatePoolSize)} closest of {result.selection.candidatePoolSize} eligible markets, by straight-line distance from {result.selection.originReference}. This is not a ranking of all markets.
        </p>
        <p className="mt-2 text-sm text-muted">Observed {result.selection.date} · Grade: {result.selection.grade}. Prices are not live; check the date before deciding.</p>
        <ol className="mt-4 divide-y divide-border border-y border-border">
          {result.expanded.map((estimate, index) => {
            const candidate = result.artifact.rankedCandidates.find(item => item.route.destination.id === estimate.destinationMarketId)!;
            return <li key={candidate.route.destination.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
              <div><p className="font-medium text-ink">{index + 1}. {candidate.route.destination.name}</p><p className="text-xs text-muted">{candidate.route.destination.district} · {candidate.route.distance.kilometres.toFixed(1)} km straight-line</p><p className="mt-1 text-xs text-muted">Observed price ₹{formatPaiseAsRupees(candidate.route.price.paisePerQtl)} / quintal · Baseline costs ₹{formatPaiseAsRupees(candidate.route.totalSellerBorneCostPaise)} + planning proxies ₹{formatPaiseAsRupees(estimate.additionalCostPaise)}</p></div>
              <div className="text-right"><p className="font-semibold text-ink">{estimate.planningNetPaise < 0 ? "−₹" : "₹"}{formatPaiseAsRupees(Math.abs(estimate.planningNetPaise))}</p><p className="text-xs text-muted">{estimate.planningNetPaise < 0 ? "illustrative planning loss" : "illustrative planning net"}</p></div>
              <CostCoverage items={estimate.items} />
            </li>;
          })}
        </ol>
        <p className="mt-4 text-sm leading-6 text-muted">Planning net adds broad, historical cross-crop proxies to the verified baseline. Ranking is based on this illustrative scenario, not a quote. Conditional costs, buyer charges and unknowns are not deducted; some services may overlap or not occur. Actual proceeds can differ substantially. Cultivation costs are not included.</p>
        {saved ? <Link href={`/decision/${encodeURIComponent(result.artifact.decisionId)}`} className="mt-4 inline-flex text-sm font-medium text-action-strong underline">View verified baseline costs and evidence (excludes planning proxies)</Link> : <p className="mt-4 text-sm text-muted">Full evidence could not be saved in this browser.</p>}
      </section>}
    </div>
  );
}
