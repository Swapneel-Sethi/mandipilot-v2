"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/ui/panel";
import { cn } from "@/lib/cn";
import {
  formatCount,
  formatKilometres,
  formatPaiseAsRupees,
  formatPaisePerKgAsRupees,
  formatSignedPaiseAsRupees,
  parseRupeesToIntegerPaise,
} from "@/lib/format-money";
import {
  assumptionRegistry,
  type EconomicAssumption,
} from "../../lib/economics/assumptions.ts";
import type { DecisionArtifact } from "../../lib/decision/artifact.ts";
import type { RouteResult } from "../../lib/economics/route.ts";
import type { ScenarioResponse } from "../../app/api/scenario/route.ts";
import {
  verifyScenarioResponse,
  type VerifiedScenarioOutcome,
} from "@/components/decision/verify-scenario-action";

type ScenarioLabProps = {
  artifact: DecisionArtifact;
  route: RouteResult;
  className?: string;
};

type ScenarioState =
  | {
      kind: "idle";
    }
  | {
      kind: "pending";
    }
  | {
      kind: "verified";
      result: ScenarioResponse;
    }
  | {
      kind: "failed";
      title: string;
      message: string;
      code?: string;
      failedCheckIds?: readonly string[];
    };

function parseNonNegativeInteger(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function assumptionById(id: string): EconomicAssumption | undefined {
  return assumptionRegistry.assumptions.find(
    (assumption) => assumption.id === id,
  );
}

function deltaClass(paise: number): string {
  if (paise > 0) {
    return "text-success";
  }
  if (paise < 0) {
    return "text-danger";
  }
  return "text-muted";
}

function deltaText(paise: number): string {
  if (paise > 0) {
    return "increase";
  }
  if (paise < 0) {
    return "decrease";
  }
  return "no change";
}

function DeltaValue({
  paise,
  unitLabel,
}: {
  paise: number;
  unitLabel: string;
}) {
  return (
    <span className={cn("tnum", deltaClass(paise))}>
      ₹{formatSignedPaiseAsRupees(paise)} {unitLabel}
      <span className="ml-1 text-muted">({deltaText(paise)})</span>
    </span>
  );
}

function unavailableReason(reason: string): string {
  switch (reason) {
    case "search_bound_exceeded":
      return "Search bound exceeded";
    case "no_feasible_price":
      return "No feasible break-even price within the supported search bound";
    case "target_exceeds_zero_freight_net":
      return "Target net realization exceeds the zero-freight net realization";
    case "freight_assumption_not_applied":
      return "Freight assumption is not applied to this route";
    default:
      return reason;
  }
}

export function ScenarioLab({ artifact, route, className }: ScenarioLabProps) {
  const [priceInput, setPriceInput] = useState("");
  const [freightInput, setFreightInput] = useState("");
  const [holdInput, setHoldInput] = useState("");
  const [state, setState] = useState<ScenarioState>({ kind: "idle" });

  const baselinePricePaise = artifact.recommendation.pricePaisePerQtl;
  const baselineSellerCostPaise =
    artifact.recommendation.totalSellerBorneCostPaise;
  const baselineNetPaise = artifact.recommendation.netRealizationPaise;
  const baselineNetPerKgPaise = artifact.recommendation.netPerKgPaise;
  const baselineHoldDays = artifact.request.storageDays ?? 0;
  const baselinePriceSelection = artifact.request.priceSelection;
  const freightAssumption =
    assumptionById("road-freight-national-benchmark");
  const scenarioHoldsDays = holdInput.trim() !== "";

  const pricePaise =
    priceInput.trim() === ""
      ? null
      : parseRupeesToIntegerPaise(priceInput);
  const freightPaise =
    freightInput.trim() === ""
      ? null
      : parseRupeesToIntegerPaise(freightInput);
  const holdDays =
    holdInput.trim() === "" ? null : parseNonNegativeInteger(holdInput);

  const priceError =
    pricePaise === null
      ? priceInput.trim() === ""
        ? undefined
        : "Enter a non-negative rupee amount with up to two decimal places"
      : pricePaise <= 0
        ? "Price override must be greater than zero"
        : undefined;
  const freightError =
    freightPaise === null
      ? freightInput.trim() === ""
        ? undefined
        : "Enter a non-negative rupee amount with up to two decimal places"
      : undefined;
  const holdError =
    holdDays === null
      ? holdInput.trim() === ""
        ? undefined
        : "Enter a non-negative whole number of days"
      : undefined;

  const hasOverride =
    pricePaise !== null || freightPaise !== null || holdDays !== null;
  const canSubmit =
    !hasOverride ||
    priceError !== undefined ||
    freightError !== undefined ||
    holdError !== undefined
      ? false
      : state.kind !== "pending";

  function failApiError(payload: unknown) {
    if (
      typeof payload === "object" &&
      payload !== null &&
      "error" in payload &&
      typeof (payload as { error?: unknown }).error === "object" &&
      (payload as { error?: unknown }).error !== null
    ) {
      const error = (payload as { error: Record<string, unknown> }).error;
      const code = typeof error.code === "string" ? error.code : undefined;
      const message =
        typeof error.message === "string"
          ? error.message
          : "Scenario request failed";
      const details = error.details;
      const failedCheckIds =
        typeof details === "object" &&
        details !== null &&
        "failedCheckIds" in details &&
        Array.isArray((details as { failedCheckIds?: unknown }).failedCheckIds)
          ? ((details as { failedCheckIds: unknown[] }).failedCheckIds.filter(
              (item): item is string => typeof item === "string",
            ) as string[])
          : undefined;

      let extraMessage = "";
      if (code === "UNSUPPORTED_SHRINKAGE") {
        extraMessage =
          " The current model does not support this storage or shrinkage combination.";
      }
      if (code === "SNAPSHOT_INVALID") {
        extraMessage =
          " The validated snapshot is inconsistent; no scenario result is rendered.";
      }

      setState({
        kind: "failed",
        title: "Scenario request failed",
        message: `${message}${extraMessage}`,
        ...(code === undefined ? {} : { code }),
        ...(failedCheckIds === undefined ? {} : { failedCheckIds }),
      });
      return;
    }

    setState({
      kind: "failed",
      title: "Scenario request failed",
      message: "Scenario API returned an error without a structured message.",
    });
  }

  async function submit() {
    if (!canSubmit || !hasOverride) {
      setState({
        kind: "failed",
        title: "Scenario input is invalid",
        message: "Add at least one valid scenario override before submitting.",
      });
      return;
    }

    const overrides: Record<string, number> = {};
    if (pricePaise !== null) {
      overrides.destinationPricePaisePerQtl = pricePaise;
    }
    if (freightPaise !== null) {
      overrides.freightPaisePerTonneKm = freightPaise;
    }
    if (holdDays !== null) {
      overrides.storageDays = holdDays;
    }

    setState({ kind: "pending" });

    try {
      const response = await fetch("/api/scenario", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          baseline: artifact,
          overrides,
        }),
      });

      const payload = (await response.json().catch(() => null)) as unknown;
      if (!response.ok) {
        failApiError(payload);
        return;
      }

      const outcome: VerifiedScenarioOutcome = await verifyScenarioResponse({
        response: payload,
        baselineArtifact: artifact,
      });

      if (outcome.status === "verified") {
        setState({ kind: "verified", result: outcome.result });
        return;
      }

      setState({
        kind: "failed",
        title: "Scenario response failed verification",
        message: outcome.reason,
        failedCheckIds: outcome.failedCheckIds,
      });
    } catch (submitError) {
      setState({
        kind: "failed",
        title: "Scenario request failed",
        message: String(submitError),
      });
    }
  }

  const result = state.kind === "verified" ? state.result : null;
  const zeroStorageWarning =
    result?.warnings.structured.filter(
      (warning) => warning.code === "zero_storage_sentinel",
    ) ?? [];
  const storageAssumption = result?.assumptions.storage ?? null;
  const storageCostLines =
    result?.scenario.costLines.filter(
      (line) => line.category === "storage",
    ) ?? [];

  return (
    <section
      aria-label="Scenario lab"
      className={cn(
        "rounded-panel border border-border bg-surface",
        className,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-4">
        <div className="min-w-0">
          <h2 className="type-section text-ink">Scenario lab</h2>
          <p className="mt-1 max-w-[72ch] text-[13px] leading-[18px] text-muted">
            Deterministic sensitivity only. The baseline Decision Artifact is never
            rewritten and no economics is calculated in this component.
          </p>
        </div>
        <Badge variant="outline">Temporary what-if</Badge>
      </div>

      <div className="grid gap-6 p-5 min-[1000px]:grid-cols-12">
        <div className="space-y-5 min-[1000px]:col-span-4">
          <Panel title="Baseline" className="border-border bg-canvas">
            <dl className="space-y-3">
              <div>
                <dt className="type-meta text-muted">Destination</dt>
                <dd className="text-[13px] text-ink">
                  {artifact.recommendation.destinationMarketName}
                </dd>
              </div>
              <div>
                <dt className="type-meta text-muted">Observed price</dt>
                <dd className="tnum text-[13px] text-ink">
                  ₹{formatPaiseAsRupees(baselinePricePaise)}/quintal
                </dd>
              </div>
              <div>
                <dt className="type-meta text-muted">Freight assumption</dt>
                <dd className="text-[13px] text-ink">
                  {freightAssumption === undefined
                    ? "Not recorded in artifact"
                    : `₹${formatPaiseAsRupees(
                        freightAssumption.value,
                      )}/tonne-km · ${freightAssumption.id} ${freightAssumption.version}`}
                </dd>
              </div>
              <div>
                <dt className="type-meta text-muted">Hold/storage days</dt>
                <dd className="tnum text-[13px] text-ink">
                  {formatCount(baselineHoldDays)} days
                </dd>
              </div>
              <div>
                <dt className="type-meta text-muted">Seller net realization</dt>
                <dd className="tnum text-[13px] text-ink">
                  ₹{formatPaiseAsRupees(baselineNetPaise)}
                </dd>
              </div>
              <div>
                <dt className="type-meta text-muted">Net per kg</dt>
                <dd className="tnum text-[13px] text-ink">
                  ₹{formatPaisePerKgAsRupees(baselineNetPerKgPaise)}/kg
                </dd>
              </div>
              <div>
                <dt className="type-meta text-muted">Baseline seller borne costs</dt>
                <dd className="tnum text-[13px] text-ink">
                  ₹{formatPaiseAsRupees(baselineSellerCostPaise)}
                </dd>
              </div>
            </dl>
          </Panel>

          <Panel title="Scenario inputs" className="border-border bg-canvas">
            <div className="grid grid-cols-1 gap-4 min-[390px]:grid-cols-1">
              <Input
                id="scenario-price-override"
                label="Destination price override (₹/quintal)"
                inputMode="decimal"
                autoComplete="off"
                placeholder="2200.00"
                value={priceInput}
                onChange={(event) => setPriceInput(event.target.value)}
                error={priceError}
                hint="Leave blank for no override. Values are converted to integer paise."
              />
              <Input
                id="scenario-freight-override"
                label="Freight rate override (₹/tonne-km)"
                inputMode="decimal"
                autoComplete="off"
                placeholder="4.00"
                value={freightInput}
                onChange={(event) => setFreightInput(event.target.value)}
                error={freightError}
                hint="Leave blank for no override. Values are converted to integer paise."
              />
              <Input
                id="scenario-hold-days"
                label="Hold/storage days (days)"
                inputMode="numeric"
                autoComplete="off"
                placeholder="30"
                value={holdInput}
                onChange={(event) => setHoldInput(event.target.value)}
                error={holdError}
                hint="Leave blank for no override. Whole days only."
              />
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                onClick={submit}
                disabled={!canSubmit}
                aria-describedby="scenario-status"
              >
                {state.kind === "pending" ? "Running scenario" : "Run scenario"}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setPriceInput("");
                  setFreightInput("");
                  setHoldInput("");
                  setState({ kind: "idle" });
                }}
              >
                Reset
              </Button>
            </div>

            <p
              id="scenario-status"
              role="status"
              aria-live="polite"
              className="mt-3 text-[12px] leading-4 text-muted"
            >
              {state.kind === "pending"
                ? "Running deterministic scenario through the existing engine."
                : state.kind === "verified"
                  ? "Scenario response verified through the existing scenario response schema."
                  : state.kind === "failed"
                    ? `${state.title}. ${state.message}`
                    : "Enter one or more overrides, then run the scenario."}
            </p>
          </Panel>
        </div>

        <div className="min-[1000px]:col-span-8">
          {state.kind === "failed" ? (
            <Callout role="alert" tone="danger" title={state.title}>
              {state.message}
              {state.code === undefined ? null : (
                <span className="mt-2 block break-all">
                  Failure code: {state.code}
                </span>
              )}
              {state.failedCheckIds === undefined ||
              state.failedCheckIds.length === 0 ? null : (
                <span className="mt-2 block break-all">
                  Failed checks: {state.failedCheckIds.join(", ")}
                </span>
              )}
              <span className="mt-2 block">
                The verified baseline remains displayed unchanged.
              </span>
            </Callout>
          ) : null}

          {result === null ? (
            <Panel
              title="Scenario result"
              description="Scenario output appears only after the response verifies."
              className="h-full"
            >
              <p className="text-[13px] leading-[18px] text-muted">
                No scenario output is rendered. The baseline artifact remains the
                only authoritative decision.
              </p>
            </Panel>
          ) : (
            <div className="space-y-4">
              <Panel
                title="Scenario result"
                description="Every value is rendered from the verified scenario response."
                action={
                  <Badge variant="success" >
                    Verified
                  </Badge>
                }
              >
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[720px] border-collapse text-[13px]">
                    <caption className="sr-only">
                      Baseline and scenario economics with signed deltas. Deltas
                      include text direction, not color alone.
                    </caption>
                    <thead>
                      <tr className="border-b border-border text-left">
                        <th scope="col" className="type-meta py-2 pr-3 font-medium text-muted">
                          Measure
                        </th>
                        <th scope="col" className="type-meta py-2 pr-3 text-right font-medium text-muted">
                          Baseline
                        </th>
                        <th scope="col" className="type-meta py-2 pr-3 text-right font-medium text-muted">
                          Scenario
                        </th>
                        <th scope="col" className="type-meta py-2 pr-3 text-right font-medium text-muted">
                          Delta
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-b border-border">
                        <th scope="row" className="py-2 pr-3 text-left font-normal text-ink">
                          Gross sale value
                        </th>
                        <td className="tnum py-2 pr-3 text-right text-ink">
                          ₹{formatPaiseAsRupees(result.baseline.route.grossSaleValuePaise)}
                        </td>
                        <td className="tnum py-2 pr-3 text-right text-ink">
                          ₹{formatPaiseAsRupees(result.scenario.grossSaleValuePaise)}
                        </td>
                        <td className="py-2 pr-3 text-right">
                          <DeltaValue
                            paise={result.deltas.grossSaleValuePaise}
                            unitLabel=""
                          />
                        </td>
                      </tr>
                      <tr className="border-b border-border">
                        <th scope="row" className="py-2 pr-3 text-left font-normal text-ink">
                          Seller borne costs
                        </th>
                        <td className="tnum py-2 pr-3 text-right text-ink">
                          ₹{formatPaiseAsRupees(result.baseline.route.totalSellerBorneCostPaise)}
                        </td>
                        <td className="tnum py-2 pr-3 text-right text-ink">
                          ₹{formatPaiseAsRupees(result.scenario.totalSellerBorneCostPaise)}
                        </td>
                        <td className="py-2 pr-3 text-right">
                          <DeltaValue
                            paise={result.deltas.totalSellerBorneCostPaise}
                            unitLabel=""
                          />
                        </td>
                      </tr>
                      <tr className="border-b border-border">
                        <th scope="row" className="py-2 pr-3 text-left font-normal text-ink">
                          Net realization
                        </th>
                        <td className="tnum py-2 pr-3 text-right text-ink">
                          ₹{formatPaiseAsRupees(result.baseline.route.netRealizationPaise)}
                        </td>
                        <td className="tnum py-2 pr-3 text-right text-ink">
                          ₹{formatPaiseAsRupees(result.scenario.netRealizationPaise)}
                        </td>
                        <td className="py-2 pr-3 text-right">
                          <DeltaValue
                            paise={result.deltas.netRealizationPaise}
                            unitLabel=""
                          />
                        </td>
                      </tr>
                      <tr className="border-b border-border last:border-b-0">
                        <th scope="row" className="py-2 pr-3 text-left font-normal text-ink">
                          Net per kg
                        </th>
                        <td className="tnum py-2 pr-3 text-right text-ink">
                          ₹{formatPaisePerKgAsRupees(result.baseline.route.netPerKg.roundedPaise)}/kg
                        </td>
                        <td className="tnum py-2 pr-3 text-right text-ink">
                          ₹{formatPaisePerKgAsRupees(result.scenario.netPerKg.roundedPaise)}/kg
                        </td>
                        <td className="py-2 pr-3 text-right">
                          <DeltaValue
                            paise={result.deltas.netPerKgPaise}
                            unitLabel="/kg"
                          />
                        </td>
                      </tr>
                      <tr className="border-b border-border last:border-b-0">
                        <th scope="row" className="py-2 pr-3 text-left font-normal text-ink">
                          Net per quintal
                        </th>
                        <td className="tnum py-2 pr-3 text-right text-ink">
                          ₹{formatPaiseAsRupees(result.baseline.route.netPerQuintal.roundedPaise)}/quintal
                        </td>
                        <td className="tnum py-2 pr-3 text-right text-ink">
                          ₹{formatPaiseAsRupees(result.scenario.netPerQuintal.roundedPaise)}/quintal
                        </td>
                        <td className="py-2 pr-3 text-right">
                          <DeltaValue
                            paise={result.deltas.netPerQuintalPaise}
                            unitLabel="/quintal"
                          />
                        </td>
                      </tr>
                      <tr>
                        <th scope="row" className="py-2 pr-3 text-left font-normal text-ink">
                          Net per tonne
                        </th>
                        <td className="tnum py-2 pr-3 text-right text-ink">
                          ₹{formatPaiseAsRupees(result.baseline.route.netPerTonne.roundedPaise)}/tonne
                        </td>
                        <td className="tnum py-2 pr-3 text-right text-ink">
                          ₹{formatPaiseAsRupees(result.scenario.netPerTonne.roundedPaise)}/tonne
                        </td>
                        <td className="py-2 pr-3 text-right">
                          <DeltaValue
                            paise={result.deltas.netPerTonnePaise}
                            unitLabel="/tonne"
                          />
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </Panel>

              {zeroStorageWarning.length > 0 ? (
                <Callout role="status" tone="neutral" title="Storage sentinel">
                  Storage cost not quantified in the current model. Scenario
                  excludes a storage charge.
                  <span className="mt-2 block">
                    Engine warning: {zeroStorageWarning[0]?.message}
                  </span>
                </Callout>
              ) : storageCostLines.length > 0 ? (
                <Panel
                  title="Modelled storage"
                  description="Only the returned modelled cost is shown."
                >
                  <ul className="space-y-2">
                    {storageCostLines.map((line) => (
                      <li
                        key={`storage-${line.assumptionId}`}
                        className="text-[13px] leading-[18px] text-ink-soft"
                      >
                        {line.label} · ₹
                        {formatPaiseAsRupees(line.amountPaise)} ·{" "}
                        {line.evidenceKind}
                        {storageAssumption === null
                          ? ""
                          : ` · ${storageAssumption.assumptionId} ${storageAssumption.version} · ${storageAssumption.storageDays} days`}
                      </li>
                    ))}
                  </ul>
                </Panel>
              ) : null}

              <Panel
                title="Break-even"
                description="Break-even values are returned by the deterministic engine; they are not derived here."
              >
                <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="rounded-panel border border-border bg-canvas p-4">
                    <h3 className="type-meta text-muted">
                      Break-even destination price
                    </h3>
                    {result.breakEven.destinationPrice.status === "computed" ? (
                      <div className="mt-1 space-y-1 text-[13px] text-ink">
                        <p className="tnum">
                          ₹
                          {formatPaiseAsRupees(
                            result.breakEven.destinationPrice.paisePerQuintal,
                          )}
                          /quintal
                        </p>
                        <p className="text-[12px] text-muted">
                          Rounding policy:{" "}
                          {result.breakEven.destinationPrice.roundingPolicy}
                        </p>
                        <p className="text-[12px] text-muted">
                          Validated:{" "}
                          {result.breakEven.destinationPrice.validated
                            ? "true"
                            : "false"}
                        </p>
                        <p className="text-[12px] text-muted">
                          Rounding gap: ₹
                          {formatPaiseAsRupees(
                            result.breakEven.destinationPrice.roundingGapPaise,
                          )}
                        </p>
                        <p className="text-[12px] text-muted">
                          Target net realization: ₹
                          {formatPaiseAsRupees(
                            result.breakEven.destinationPrice
                              .targetNetRealizationPaise,
                          )}
                        </p>
                        <p className="text-[12px] text-muted">
                          Applied net realization: ₹
                          {formatPaiseAsRupees(
                            result.breakEven.destinationPrice
                              .appliedNetRealizationPaise,
                          )}
                        </p>
                      </div>
                    ) : (
                      <div className="mt-1 space-y-1 text-[13px] text-ink">
                        <p>Unavailable</p>
                        <p className="text-[12px] text-muted">
                          Unit: {result.breakEven.destinationPrice.unit}
                        </p>
                        <p className="text-[12px] text-muted">
                          Reason:{" "}
                          {unavailableReason(
                            result.breakEven.destinationPrice.reason,
                          )}
                        </p>
                        <p className="text-[12px] text-muted">
                          Code: {result.breakEven.destinationPrice.reason}
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="rounded-panel border border-border bg-canvas p-4">
                    <h3 className="type-meta text-muted">Break-even freight</h3>
                    {result.breakEven.freightRate.status === "computed" ? (
                      <div className="mt-1 space-y-1 text-[13px] text-ink">
                        <p className="tnum">
                          ₹
                          {formatPaiseAsRupees(
                            result.breakEven.freightRate.paisePerTonneKm,
                          )}
                          /tonne-km
                        </p>
                        <p className="text-[12px] text-muted">
                          Rounding policy:{" "}
                          {result.breakEven.freightRate.roundingPolicy}
                        </p>
                        <p className="text-[12px] text-muted">
                          Validated:{" "}
                          {result.breakEven.freightRate.validated
                            ? "true"
                            : "false"}
                        </p>
                        <p className="text-[12px] text-muted">
                          Rounding gap:{" "}
                          {result.breakEven.freightRate.roundingGapPaise}
                        </p>
                        <p className="text-[12px] text-muted">
                          Target net realization: ₹
                          {formatPaiseAsRupees(
                            result.breakEven.freightRate
                              .targetNetRealizationPaise,
                          )}
                        </p>
                        <p className="text-[12px] text-muted">
                          Applied net realization: ₹
                          {formatPaiseAsRupees(
                            result.breakEven.freightRate.appliedNetRealizationPaise,
                          )}
                        </p>
                      </div>
                    ) : (
                      <div className="mt-1 space-y-1 text-[13px] text-ink">
                        <p>Unavailable</p>
                        <p className="text-[12px] text-muted">
                          Unit: {result.breakEven.freightRate.unit}
                        </p>
                        <p className="text-[12px] text-muted">
                          Reason:{" "}
                          {unavailableReason(
                            result.breakEven.freightRate.reason,
                          )}
                        </p>
                        <p className="text-[12px] text-muted">
                          Code: {result.breakEven.freightRate.reason}
                        </p>
                      </div>
                    )}
                  </div>
                </dl>
              </Panel>

              <details className="rounded-panel border border-border bg-surface">
                <summary className="cursor-pointer px-5 py-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action">
                  <span className="type-section text-ink">Scenario provenance</span>
                  <span className="type-meta ml-2 text-muted">
                    Snapshot, assumptions, engine and rounding identity
                  </span>
                </summary>
                <div className="border-t border-border px-5 py-4">
                  <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
                    <dt className="type-meta text-muted">Baseline decision ID</dt>
                    <dd className="break-all font-mono text-[11px] text-ink">
                      {result.baseline.decisionId}
                    </dd>
                    <dt className="type-meta text-muted">Snapshot date</dt>
                    <dd className="text-[13px] text-ink">
                      {result.provenance.snapshot.capturedAt}
                    </dd>
                    <dt className="type-meta text-muted">Snapshot SHA-256</dt>
                    <dd className="break-all font-mono text-[11px] text-ink">
                      {result.provenance.snapshot.sha256}
                    </dd>
                    <dt className="type-meta text-muted">Source ID and URL</dt>
                    <dd className="break-all text-[13px] text-ink">
                      {result.provenance.snapshot.sourceId} ·{" "}
                      {result.provenance.snapshot.sourceUrl}
                    </dd>
                    <dt className="type-meta text-muted">Market location provenance</dt>
                    <dd className="text-[13px] text-ink">
                      {result.provenance.marketLocations.publisher} ·{" "}
                      {result.provenance.marketLocations.sourceId} ·{" "}
                      {result.provenance.marketLocations.license}
                    </dd>
                    <dt className="type-meta text-muted">Assumption registry</dt>
                    <dd className="text-[13px] text-ink">
                      {result.provenance.assumptions.registryVersion} ·{" "}
                      {result.provenance.assumptions.publishedAt}
                    </dd>
                    <dt className="type-meta text-muted">Scenario engine version</dt>
                    <dd className="text-[13px] text-ink">
                      {result.engineVersion}
                    </dd>
                    <dt className="type-meta text-muted">Route engine version</dt>
                    <dd className="text-[13px] text-ink">
                      {result.scenario.engineVersion}
                    </dd>
                    <dt className="type-meta text-muted">Scenario delta rounding</dt>
                    <dd className="text-[13px] text-ink">
                      {result.deltas.rounding}
                    </dd>
                    <dt className="type-meta text-muted">Route monetary rounding</dt>
                    <dd className="text-[13px] text-ink">
                      {result.scenario.rounding}
                    </dd>
                    <dt className="type-meta text-muted">Observation ID</dt>
                    <dd className="break-all font-mono text-[11px] text-ink">
                      {result.assumptions.price.observationId}
                    </dd>
                    <dt className="type-meta text-muted">Source IDs</dt>
                    <dd className="break-all font-mono text-[11px] text-ink">
                      {result.baseline.route.price.sourceId} ·{" "}
                      {result.scenario.price.sourceId}
                    </dd>
                    <dt className="type-meta text-muted">Freight assumption</dt>
                    <dd className="text-[13px] text-ink">
                      {result.assumptions.freight.assumptionId}{" "}
                      {result.assumptions.freight.version} · applied ₹
                      {formatPaiseAsRupees(
                        result.assumptions.freight.appliedValuePaisePerTonneKm,
                      )}
                      /tonne-km
                    </dd>
                    <dt className="type-meta text-muted">Price observation</dt>
                    <dd className="text-[13px] text-ink">
                      {result.assumptions.price.observationId} ·{" "}
                      {result.assumptions.price.date} · grade{" "}
                      {result.assumptions.price.grade} ·{" "}
                      {result.assumptions.price.field}
                    </dd>
                  </dl>

                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <div>
                      <h3 className="type-meta text-muted">Assumptions used</h3>
                      <ul className="mt-1 space-y-1">
                        {result.assumptions.used.map((assumption) => (
                          <li
                            key={`${assumption.id}@${assumption.version}`}
                            className="text-[12px] leading-4 text-ink-soft"
                          >
                            <span className="break-all font-mono text-[11px] text-ink">
                              {assumption.id} · {assumption.version}
                            </span>
                            <span className="block">{assumption.appliesTo}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <h3 className="type-meta text-muted">Scenario warnings</h3>
                      <ul className="mt-1 space-y-1">
                        {result.warnings.scenario.map((warning) => (
                          <li
                            key={warning}
                            className="text-[12px] leading-4 text-ink-soft"
                          >
                            {warning}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              </details>
            </div>
          )}
        </div>
      </div>

      <div className="border-t border-border px-5 py-4">
        <p className="text-[12px] leading-4 text-muted">
          Baseline destination {artifact.recommendation.destinationMarketName} ·
          baseline route distance {formatKilometres(route.distance.metres)} km ·
          baseline decision ID {artifact.decisionId}
          {baselinePriceSelection === undefined
            ? ""
            : ` · baseline price selection ${baselinePriceSelection.field}${
                baselinePriceSelection.grade === undefined
                  ? ""
                  : ` grade ${baselinePriceSelection.grade}`
              }`}
          {scenarioHoldsDays
            ? ""
            : " · leave hold/storage blank for no hold override."}
        </p>
      </div>
    </section>
  );
}