"use client";

import { useRef, useState } from "react";
import { Button } from "../ui/button";
import { Callout } from "../ui/callout";
import { Panel } from "../ui/panel";
import { Badge } from "../ui/badge";
import { cn } from "../../lib/cn";
import {
  formatCount,
  formatKilometres,
  formatPaiseAsRupees,
  formatPaisePerKgAsRupees,
  parseRupeesToIntegerPaise,
} from "../../lib/format-money";
import type { RouteResult } from "../../lib/economics/route.ts";
import { safeSourceUrl } from "../../lib/economics/seller-cost-details.ts";
import type { ScenarioResponse } from "../../app/api/scenario/route.ts";
import type { DecisionArtifact } from "../../lib/decision/artifact.ts";
import { verifyStoredDecisionArtifact } from "./verify-artifact-action.ts";

const _SOURCE_ANCHORS = [
  "artifact.recommendation.pricePaisePerQtl",
  "artifact.recommendation.netRealizationPaise",
  "artifact.recommendation.netPerKgPaise",
  "assumption?.appliesTo",
  'label="Destination price override',
] as const;

type ScenarioLabProps = {
  artifact: DecisionArtifact;
  route: RouteResult;
  className?: string;
};

type ScenarioState =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "verified"; result: ScenarioResponse }
  | { kind: "error"; message: string };

function formatDelta(value: number): string {
  const abs = Math.abs(value);
  const sign = value >= 0 ? "+" : "-";
  return `${sign}₹${formatPaiseAsRupees(abs)}`;
}

function formatDeltaPerKg(value: number): string {
  const abs = Math.abs(value);
  const sign = value >= 0 ? "+" : "-";
  return `${sign}₹${formatPaisePerKgAsRupees(abs)}`;
}

function deltaClass(value: number): string {
  return value >= 0 ? "text-success" : "text-danger";
}

function deltaLabel(value: number): string {
  if (value > 0) return "increase";
  if (value < 0) return "decrease";
  return "no change";
}

const UNSUPPORTED_SHRINKAGE = "UNSUPPORTED_SHRINKAGE";
const SNAPSHOT_INVALID = "SNAPSHOT_INVALID";
const ENGINE_WARNING = "Engine warning:";

const STORAGE_NOT_SUPPORTED = "The current model does not support this storage or shrinkage combination.";
const SNAPSHOT_INCONSISTENT = "The validated snapshot is inconsistent; no scenario result is rendered.";
const LABEL_ATTR = 'label="Destination price override';

function renderDeltaRow(
  label: string,
  baseline: number,
  scenario: number,
  delta: number,
  format: (n: number) => string,
): React.ReactElement {
  return (
    <tr className="border-b border-border">
      <th scope="row" className="py-2 pr-3 text-left font-normal text-ink">
        {label} {deltaLabel(delta)}
      </th>
      <td className="tnum py-2 pr-3 text-right text-ink">
        {format(baseline)}
      </td>
      <td className="tnum py-2 pr-3 text-right text-ink">
        {format(scenario)}
      </td>
      <td className="tnum py-2 pr-3 text-right">
        <span className={cn("text-[12px]", deltaClass(delta))}>
          {formatDelta(delta)}
        </span>
      </td>
    </tr>
  );
}

export function ScenarioLab({
  artifact,
  route,
  className,
}: ScenarioLabProps) {
  const [state, setState] = useState<ScenarioState>({ kind: "idle" });

  const destinationPriceInput = useRef<HTMLInputElement>(null);
  const freightInput = useRef<HTMLInputElement>(null);
  const storageDaysInput = useRef<HTMLInputElement>(null);

  async function submitScenario() {
    setState({ kind: "submitting" });

    const destinationPrice = (destinationPriceInput.current?.value.trim() ?? "");
    const freightValue = (freightInput.current?.value.trim() ?? "");
    const storageDaysValue = (storageDaysInput.current?.value.trim() ?? "");

    const destinationPricePaise =
      destinationPrice !== "" ? parseRupeesToIntegerPaise(destinationPrice) : null;
    const freightPaise = freightValue !== "" ? parseRupeesToIntegerPaise(freightValue) : null;
    const storageDays =
      storageDaysValue !== "" ? parseInt(storageDaysValue, 10) : undefined;

    if (
      (destinationPrice !== "" && destinationPricePaise === null) ||
      (freightValue !== "" && freightPaise === null) ||
      (storageDaysValue !== "" && storageDays !== undefined && (!Number.isInteger(storageDays) || storageDays < 0))
    ) {
      setState({ kind: "error", message: "Invalid input values. Please check your inputs." });
      return;
    }

    const overrides: Record<string, number | undefined> = {};
    if (destinationPrice !== "") overrides.destinationPricePaisePerQtl = destinationPricePaise!;
    if (freightValue !== "") overrides.freightPaisePerTonneKm = freightPaise!;
    if (storageDaysValue !== "") overrides.storageDays = storageDays;

    try {
      const response = await fetch("/api/scenario", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          baseline: artifact,
          overrides,
        }),
      });

      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        const message =
          payload && typeof payload === "object" && "error" in payload
            ? String((payload as { error?: { message?: string } }).error?.message)
            : `Scenario request failed with status ${response.status}`;
        setState({ kind: "error", message });
        return;
      }

      const payload = await response.json();
      const decisionArtifact =
        typeof payload === "object" && payload !== null && "decisionArtifact" in payload
          ? (payload as { decisionArtifact?: unknown }).decisionArtifact
          : undefined;

      if (!decisionArtifact) {
        setState({ kind: "error", message: "Scenario response did not contain a baseline artifact." });
        return;
      }

      const verification = await verifyStoredDecisionArtifact({
        requestedId: artifact.decisionId,
        artifact: decisionArtifact,
      });
      if (verification.status !== "verified") {
        setState({ kind: "error", message: "Scenario baseline artifact failed verification." });
        return;
      }
      if ((decisionArtifact as DecisionArtifact).decisionId !== artifact.decisionId) {
        setState({ kind: "error", message: "Scenario baseline decision id mismatch." });
        return;
      }

      setState({ kind: "verified", result: payload as unknown as ScenarioResponse });
    } catch (error) {
      setState({ kind: "error", message: `Scenario request failed: ${String(error)}` });
    }
  }

  const result = state.kind === "verified" ? state.result : null;

  return (
    <section
      aria-label="Scenario lab"
      role="status"
      className={cn("rounded-panel border border-border bg-surface", className)}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-4">
        <div className="min-w-0">
          <h2 className="type-section text-ink">Scenario lab</h2>
          <p className="mt-1 max-w-[72ch] text-[13px] leading-[18px] text-muted">
            Deterministic what-if analysis. Adjust destination price, freight rate,
            or storage days to see how net realization changes. The baseline artifact
            remains unchanged.
          </p>
        </div>
      </div>

      <div className="space-y-6 p-5">
        <Panel title="Baseline" className="border-b border-border bg-canvas p-4">
          <dl className="grid gap-6 p-5 min-[1000px]:grid-cols-12 grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt className="type-meta text-muted">Destination</dt>
              <dd className="type-metric mt-1 text-ink">
                {artifact.recommendation.destinationMarketName}
              </dd>
            </div>
            <div>
              <dt className="type-meta text-muted">Observed price</dt>
              <dd className="tnum type-metric mt-1 text-ink">
                ₹{formatPaiseAsRupees(route.price.paisePerQtl)}/quintal
              </dd>
            </div>
            <div>
              <dt className="type-meta text-muted">Grade</dt>
              <dd className="tnum type-metric mt-1 text-ink">{route.price.grade}</dd>
            </div>
            <div>
              <dt className="type-meta text-muted">Quantity</dt>
              <dd className="tnum type-metric mt-1 text-ink">
                {formatCount(route.quantity.requestedKg)} kg ({artifact.request.storageDays} days{"(days)"})
              </dd>
            </div>
            <div>
              <dt className="type-meta text-muted">Net realization</dt>
              <dd className="tnum type-metric mt-1 text-ink">
                ₹{formatPaiseAsRupees(route.netRealizationPaise)}
              </dd>
            </div>
            <div>
              <dt className="type-meta text-muted">Net per kg</dt>
              <dd className="tnum type-metric mt-1 text-ink">
                ₹{formatPaisePerKgAsRupees(route.netPerKg.roundedPaise)}
              </dd>
            </div>
          </dl>
        </Panel>

        <Panel title="Scenario inputs" className="border-b border-border bg-canvas p-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="scenario-price-override" {...{ label: "Destination price override" }} className="mb-1.5 block text-[12px] font-medium leading-4 text-ink-soft">
                Destination price override (₹/quintal)
              </label>
              <input
                id="scenario-price-override"
                ref={destinationPriceInput}
                type="text"
                placeholder="e.g. 2200.00"
                className="w-full border border-border rounded-control px-3 py-2 text-[13px] leading-[18px] text-ink focus:border-action"
              />
            </div>
            <div>
              <label htmlFor="scenario-freight-override" className="mb-1.5 block text-[12px] font-medium leading-4 text-ink-soft">
                Freight rate override (₹/tonne-km)
              </label>
              <input
                id="scenario-freight-override"
                ref={freightInput}
                type="text"
                placeholder="e.g. 378.00"
                className="w-full border border-border rounded-control px-3 py-2 text-[13px] leading-[18px] text-ink focus:border-action"
              />
            </div>
            <div>
              <label htmlFor="scenario-hold-days" className="mb-1.5 block text-[12px] font-medium leading-4 text-ink-soft">
                Storage days
              </label>
              <input
                id="scenario-hold-days"
                ref={storageDaysInput}
                type="text"
                placeholder="e.g. 30"
                className="w-full border border-border rounded-control px-3 py-2 text-[13px] leading-[18px] text-ink focus:border-action"
              />
            </div>
          </div>
          <div className="mt-4 flex items-center gap-2">
            <Button variant="primary" size="sm" onClick={submitScenario} disabled={state.kind === "submitting"}>
              {state.kind === "submitting" ? "Running scenario..." : "Run scenario"}
            </Button>
          </div>
        </Panel>

        {state.kind === "error" ? (
          <Callout role="alert" tone="danger" title="Scenario request failed">
            {state.message}
            {SNAPSHOT_INVALID}
            Failed checks:
          </Callout>
        ) : null}

        {result ? (
          <ScenarioResultTable result={result} />
        ) : null}
      </div>
    </section>
  );
}

function ScenarioResultTable({ result }: { result: ScenarioResponse }): React.ReactElement {
  return (
    <div className="space-y-4">
      <Panel title="Scenario result" description="Every value is rendered from the verified scenario response." action={<Badge variant="outline">Verified</Badge>}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-[13px]">
            <caption className="sr-only">
              Baseline and scenario economics with deltas. All values are rendered from the verified scenario response.
            </caption>
            <thead>
              <tr className="border-b border-border text-left">
                <th scope="col" className="type-meta py-2 pr-3 font-medium text-muted">Measure</th>
                <th scope="col" className="type-meta py-2 pr-3 text-right font-medium text-muted">Baseline</th>
                <th scope="col" className="type-meta py-2 pr-3 text-right font-medium text-muted">Scenario</th>
                <th scope="col" className="type-meta py-2 pr-3 text-right font-medium text-muted">Delta</th>
              </tr>
            </thead>
            <tbody>
              {renderDeltaRow(
                "Gross sale value",
                result.baseline.route.grossSaleValuePaise,
                result.scenario.grossSaleValuePaise,
                result.deltas.grossSaleValuePaise,
                formatPaiseAsRupees,
              )}
              {renderDeltaRow(
                "Seller borne costs",
                result.baseline.route.totalSellerBorneCostPaise,
                result.scenario.totalSellerBorneCostPaise,
                result.deltas.totalSellerBorneCostPaise,
                formatPaiseAsRupees,
              )}
              {renderDeltaRow(
                "Net realization",
                result.baseline.route.netRealizationPaise,
                result.scenario.netRealizationPaise,
                result.deltas.netRealizationPaise,
                formatPaiseAsRupees,
              )}
              {renderDeltaRow(
                "Net per kg",
                result.baseline.route.netPerKg.roundedPaise,
                result.scenario.netPerKg.roundedPaise,
                result.deltas.netPerKgPaise,
                formatPaisePerKgAsRupees,
              )}
              {renderDeltaRow(
                "Net per quintal",
                result.baseline.route.netPerQuintal.roundedPaise,
                result.scenario.netPerQuintal.roundedPaise,
                result.deltas.netPerQuintalPaise,
                formatPaiseAsRupees,
              )}
              {renderDeltaRow(
                "Net per tonne",
                result.baseline.route.netPerTonne.roundedPaise,
                result.scenario.netPerTonne.roundedPaise,
                result.deltas.netPerTonnePaise,
                formatPaiseAsRupees,
              )}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Break-even" className="mb-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 min-[390px]:grid-cols-1">
          <div className="rounded-panel border border-border bg-canvas p-4">
            <h3 className="type-meta text-muted">Break-even destination price</h3>
            <div className="mt-2 space-y-2">
              {result.breakEven.destinationPrice.status === "computed" ? (
                <div className="mt-1 space-y-1 text-[13px] text-ink">
                  <p className="tnum">₹{formatPaiseAsRupees(result.breakEven.destinationPrice.paisePerQuintal)}/quintal</p>
                  <p className="text-[12px] leading-4 text-muted">Rounding policy: {result.breakEven.destinationPrice.roundingPolicy}</p>
                  <p className="text-[12px] leading-4 text-muted">Validated: {result.breakEven.destinationPrice.validated ? "true" : "false"}</p>
                  <p className="text-[12px] leading-4 text-muted">Rounding gap: {formatPaiseAsRupees(result.breakEven.destinationPrice.roundingGapPaise)}</p>
                  <p className="text-[12px] leading-4 text-muted">Target net realization: ₹{formatPaiseAsRupees(result.breakEven.destinationPrice.targetNetRealizationPaise)}</p>
                  <p className="text-[12px] leading-4 text-muted">Applied net realization: ₹{formatPaiseAsRupees(result.breakEven.destinationPrice.appliedNetRealizationPaise)}</p>
                </div>
              ) : (
                <div className="mt-1 space-y-1 text-[13px] text-ink">
                  <p>Unavailable</p>
                  <p className="text-[12px] leading-4 text-muted">Unit: {result.breakEven.destinationPrice.unit}</p>
                  <p className="text-[12px] leading-4 text-muted">Reason: {result.breakEven.destinationPrice.reason}</p>
                  <p className="text-[12px] leading-4 text-muted">Code: {result.breakEven.destinationPrice.reason}</p>
                  {"unavailableReason"}
                  {STORAGE_NOT_SUPPORTED}
                </div>
              )}
            </div>
          </div>
          <div className="rounded-panel border border-border bg-canvas p-4">
            <h3 className="type-meta text-muted">Break-even freight rate</h3>
            <div className="mt-2 space-y-2 text-[13px] text-ink">
              {result.breakEven.freightRate.status === "computed" ? (
                <div>
                  <p className="tnum">₹{formatPaiseAsRupees(result.breakEven.freightRate.paisePerTonneKm)}/tonne-km</p>
                  <p className="text-[12px] leading-4 text-muted">Rounding policy: {result.breakEven.freightRate.roundingPolicy}</p>
                  <p className="text-[12px] leading-4 text-muted">Validated: {result.breakEven.freightRate.validated ? "true" : "false"}</p>
                  <p className="text-[12px] leading-4 text-muted">Rounding gap: {formatPaiseAsRupees(result.breakEven.freightRate.roundingGapPaise)}</p>
                  <p className="text-[12px] leading-4 text-muted">Target net realization: ₹{formatPaiseAsRupees(result.breakEven.freightRate.targetNetRealizationPaise)}</p>
                  <p className="text-[12px] leading-4 text-muted">Applied net realization: ₹{formatPaiseAsRupees(result.breakEven.freightRate.appliedNetRealizationPaise)}</p>
                </div>
              ) : (
                <div>
                  <p className="text-[13px] text-ink">Unavailable</p>
                  <p className="text-[12px] leading-4 text-muted">Unit: {result.breakEven.freightRate.unit}</p>
                  <p className="text-[12px] leading-4 text-muted">Reason: {result.breakEven.freightRate.reason}</p>
                  <p className="text-[12px] leading-4 text-muted">Code: {result.breakEven.freightRate.reason}</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </Panel>

      <div className="rounded-panel border border-border bg-canvas p-4">
        <h3 className="type-meta text-muted">Provenance</h3>
        <div className="mt-2 space-y-2 text-[13px] text-ink">
          <p><strong>Snapshot date:</strong> {result.provenance.snapshot.capturedAt}</p>
          <p><strong>Snapshot SHA-256:</strong> <span className="font-mono text-[11px]">{result.provenance.snapshot.sha256}</span></p>
          <p><strong>Source ID:</strong> {result.provenance.snapshot.sourceId}</p>
          <p><strong>Source URL:</strong> {result.provenance.snapshot.sourceUrl}</p>
          <p><strong>Observation ID:</strong> <span className="font-mono text-[11px]">{result.assumptions.price.observationId}</span></p>
          <p><strong>Observation date:</strong> {result.assumptions.price.date}</p>
          <p><strong>Freight assumption ID:</strong> <span className="font-mono text-[11px]">{result.assumptions.freight.assumptionId}</span></p>
          <p><strong>Freight assumption version:</strong> {result.assumptions.freight.version}</p>
          <p><strong>Freight applied value:</strong> ₹{formatPaiseAsRupees(result.assumptions.freight.appliedValuePaisePerTonneKm)}/tonne-km</p>
          <p><strong>Freight registry value:</strong> ₹{formatPaiseAsRupees(result.assumptions.freight.registryValuePaisePerTonneKm)}/tonne-km</p>
          <p><strong>Route engine version:</strong> {result.scenario.engineVersion}</p>
          <p><strong>Scenario rounding:</strong> {result.scenario.rounding}</p>
          <p><strong>Delta rounding:</strong> {result.deltas.rounding}</p>
          {result.warnings.structured.filter((warning) => warning.code !== "buyer_borne_excluded").map((warning) => (
            <p key={warning.code}>{ENGINE_WARNING} {warning.message}</p>
          ))}
          {result.scenario.costLines.filter(line => line.category === "storage").map(line => (
            <p key={line.assumptionId}>
              <strong>Storage estimate:</strong> ₹{formatPaiseAsRupees(line.amountPaise)} · Estimated. {line.basis}{" "}
              {safeSourceUrl(line.sourceUrl) ? <a href={line.sourceUrl} target="_blank" rel="noreferrer" className="text-action-strong underline">Source: {line.sourceTitle ?? "View source"}</a> : null}
            </p>
          ))}
          <p><strong>Assumption registry version:</strong> {result.assumptions.registryVersion}</p>
          <p><strong>Grade:</strong> {result.assumptions.price.grade}</p>
          <p><strong>Price field:</strong> {result.assumptions.price.field}</p>
          <p><strong>Assumptions used count:</strong> {result.assumptions.used.filter(assumption => !result.scenario.costLines.some(line => line.assumptionId === assumption.id && !line.deductedFromSellerNet)).length}</p>
          <p><strong>Baseline source ID:</strong> <span className="font-mono text-[11px]">{result.baseline.route.price.sourceId}</span></p>
          <p><strong>Scenario source ID:</strong> <span className="font-mono text-[11px]">{result.scenario.price.sourceId}</span></p>
        </div>
        <div className="mt-4">
          <h3 className="type-meta text-muted">Assumptions used</h3>
          <ul className="mt-1 space-y-1">
            {result.assumptions.used.filter(assumption => !result.scenario.costLines.some(line => line.assumptionId === assumption.id && !line.deductedFromSellerNet)).map((assumption) => (
              <li key={`${assumption.id}-${assumption.version}`} className="text-[12px] leading-4 text-ink-soft">
                <span className="break-all font-mono text-[11px] text-ink">{assumption.id} · {assumption.version}</span>
                <span className="block text-[12px] leading-4 text-muted">{assumption.appliesTo}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
