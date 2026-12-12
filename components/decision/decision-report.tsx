"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Panel } from "@/components/ui/panel";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/cn";
import {
  formatCount,
  formatKilometres,
  formatPaiseAsRupees,
  formatPaisePerKgAsRupees,
} from "@/lib/format-money";
import {
  readDecisionArtifactById,
} from "@/components/decision/artifact-storage";
import {
  verifyStoredDecisionArtifact,
  type VerifiedDecisionOutcome,
} from "@/components/decision/verify-artifact-action";
import { CopyDecisionArtifactButton } from "@/components/decision/copy-artifact-action";
import { RouteComparison } from "@/components/decision/route-comparison";
import { CostComposition } from "@/components/decision/cost-composition";
import { ScenarioLab } from "@/components/decision/scenario-lab";
import { EmptyState } from "@/components/ui/empty-state";
import {
  assumptionRegistry,
  type EconomicAssumption,
} from "../../lib/economics/assumptions.ts";
import type { ComparisonCandidate } from "../../lib/economics/compare.ts";
import type { DecisionArtifact } from "../../lib/decision/artifact.ts";

type VerifiedDecisionResult = Extract<
  VerifiedDecisionOutcome,
  { status: "verified" }
>;

type DecisionReportProps = {
  id: string;
  headerBadge?: ReactNode;
  className?: string;
};

type ResolutionState =
  | {
      kind: "loading";
    }
  | {
      kind: "not_found";
    }
  | {
      kind: "invalid";
      failedCheckIds: readonly string[];
    }
  | {
      kind: "verified";
      outcome: VerifiedDecisionResult;
    };

function findCandidate(
  artifact: DecisionArtifact,
  destinationMarketId: string,
): ComparisonCandidate | undefined {
  return artifact.rankedCandidates.find(
    (candidate) => candidate.route.destination.id === destinationMarketId,
  );
}

function distanceMethodLabel(method: string): string {
  if (method === "haversine_great_circle_estimated") {
    return "Haversine great-circle estimate";
  }
  return "Directly sourced distance";
}

function assumptionById(id: string): EconomicAssumption | undefined {
  return assumptionRegistry.assumptions.find((assumption) => assumption.id === id);
}

function dedupeAssumptions(artifact: DecisionArtifact) {
  const seen = new Set<string>();
  const entries: Array<{
    id: string;
    version: string;
    appliesTo: string;
  }> = [];

  for (const candidate of artifact.rankedCandidates) {
    for (const assumption of candidate.route.assumptions.used) {
      const key = `${assumption.id}@${assumption.version}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      entries.push({
        id: assumption.id,
        version: assumption.version,
        appliesTo: assumption.appliesTo,
      });
    }
  }

  return entries.sort((left, right) => left.id.localeCompare(right.id));
}

function CopyDecisionIdButton({ id }: { id: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(id);
      setState("copied");
    } catch {
      setState("failed");
    }
  }

  return (
    <span className="flex items-center gap-2">
      <Button
        variant="secondary"
        size="sm"
        onClick={copy}
        aria-label={`Copy decision artifact id ${id}`}
      >
        Copy ID
      </Button>
      <span role="status" aria-live="polite" className="text-[12px] leading-4">
        {state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : ""}
      </span>
    </span>
  );
}

function ProvenanceDetails({ artifact }: { artifact: DecisionArtifact }) {
  const snapshot = artifact.provenance.snapshot;
  const locations = artifact.provenance.marketLocations;
  const assumptions = artifact.provenance.assumptions;
  const calculation = artifact.economicsSummary.calculation;

  return (
    <details className="rounded-panel border border-border bg-surface">
      <summary className="cursor-pointer px-5 py-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action">
        <span className="type-section text-ink">Evidence and provenance</span>
        <span className="type-meta ml-2 text-muted">
          Source, assumptions, and calculation identity
        </span>
      </summary>
      <div className="border-t border-border px-5 py-4">
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
          <dt className="type-meta text-muted">Snapshot date</dt>
          <dd className="text-[13px] leading-[18px] text-ink">
            {snapshot.capturedAt}
          </dd>
          <dt className="type-meta text-muted">Snapshot SHA-256</dt>
          <dd className="break-all font-mono text-[11px] text-ink">
            {snapshot.sha256}
          </dd>
          <dt className="type-meta text-muted">Source id</dt>
          <dd className="break-all text-[13px] text-ink">{snapshot.sourceId}</dd>
          <dt className="type-meta text-muted">Source dataset</dt>
          <dd className="text-[13px] leading-[18px] text-ink">
            {snapshot.sourceDataset}
          </dd>
          <dt className="type-meta text-muted">Source URL</dt>
          <dd className="break-all text-[13px] leading-[18px] text-ink">
            <a
              href={snapshot.sourceUrl}
              className="text-action-strong hover:underline"
              target="_blank"
              rel="noreferrer"
            >
              {snapshot.sourceUrl}
            </a>
          </dd>
          <dt className="type-meta text-muted">Market location publisher</dt>
          <dd className="text-[13px] leading-[18px] text-ink">
            {locations.publisher}
          </dd>
          <dt className="type-meta text-muted">Market location registry</dt>
          <dd className="break-all text-[13px] leading-[18px] text-ink">
            {locations.sourceId} · {locations.schemaVersion}
          </dd>
          <dt className="type-meta text-muted">Assumption registry</dt>
          <dd className="text-[13px] leading-[18px] text-ink">
            {assumptions.registryVersion} · {assumptions.publishedAt}
          </dd>
          <dt className="type-meta text-muted">Route engine version</dt>
          <dd className="text-[13px] leading-[18px] text-ink">
            {calculation.routeEngineVersion}
          </dd>
          <dt className="type-meta text-muted">Comparison engine version</dt>
          <dd className="text-[13px] leading-[18px] text-ink">
            {calculation.comparisonEngineVersion}
          </dd>
          <dt className="type-meta text-muted">Scenario engine version</dt>
          <dd className="text-[13px] leading-[18px] text-ink">
            {calculation.scenarioEngineVersion}
          </dd>
          <dt className="type-meta text-muted">Route monetary rounding</dt>
          <dd className="text-[13px] leading-[18px] text-ink">
            {calculation.rounding.routeMonetaryRounding}
          </dd>
          <dt className="type-meta text-muted">Comparison ordering rounding</dt>
          <dd className="text-[13px] leading-[18px] text-ink">
            {calculation.rounding.comparisonOrderingRounding}
          </dd>
          <dt className="type-meta text-muted">Scenario delta rounding</dt>
          <dd className="text-[13px] leading-[18px] text-ink">
            {calculation.rounding.scenarioDeltaRounding}
          </dd>
          <dt className="type-meta text-muted">
            Scenario break-even price policy
          </dt>
          <dd className="text-[13px] leading-[18px] text-ink">
            {calculation.rounding.scenarioBreakEvenPricePolicy}
          </dd>
          <dt className="type-meta text-muted">
            Scenario break-even freight policy
          </dt>
          <dd className="text-[13px] leading-[18px] text-ink">
            {calculation.rounding.scenarioBreakEvenFreightPolicy}
          </dd>
        </dl>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <h3 className="type-meta text-muted">Observation IDs</h3>
            <ul className="mt-1 space-y-1">
              {artifact.rankedCandidates.map((candidate) => (
                <li
                  key={candidate.route.price.observationId}
                  className="break-all font-mono text-[11px] text-ink"
                >
                  {candidate.route.price.observationId}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="type-meta text-muted">Source IDs</h3>
            <ul className="mt-1 space-y-1">
              {artifact.rankedCandidates.map((candidate) => (
                <li
                  key={candidate.route.price.sourceId}
                  className="break-all font-mono text-[11px] text-ink"
                >
                  {candidate.route.price.sourceId}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="type-meta text-muted">Assumption IDs and versions</h3>
            <ul className="mt-1 space-y-1">
              {dedupeAssumptions(artifact).map((assumption) => (
                <li
                  key={`${assumption.id}@${assumption.version}`}
                  className="break-all font-mono text-[11px] text-ink"
                >
                  {assumption.id} · {assumption.version}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </details>
  );
}

function VerifiedReport({
  outcome,
  headerBadge,
  className,
}: {
  outcome: VerifiedDecisionResult;
  headerBadge?: ReactNode;
  className?: string;
}) {
  const { artifact } = outcome;
  const recommended = findCandidate(
    artifact,
    artifact.recommendation.destinationMarketId,
  );
  const assumptions = dedupeAssumptions(artifact);
  const supervisionAssumption = assumptionById(
    "supervision-cost-maharashtra-apmc",
  );
  const freightAssumption = assumptionById("road-freight-national-benchmark");
  const conservationCheck = outcome.verification.checks.find(
    (check) => check.id === "economics_invariants",
  );
  const conservationVerified =
    outcome.verification.passed && conservationCheck?.passed === true;

  if (recommended === undefined) {
    return (
      <section
        className={cn(
          "rounded-panel border border-border bg-surface px-5 py-4",
          className,
        )}
      >
        <p role="status" className="text-[13px] leading-[18px] text-muted">
          No recommendation is present in the verified artifact
        </p>
      </section>
    );
  }

  const recommendationRoute = recommended.route;
  const destinationPoolSize = artifact.request.destinationMarketIds.length;

  return (
    <>
      <PageHeader
        title="Decision report"
        subtitle="Verified deterministic route decision"
        support="Rendered from the verified Decision Artifact. No recommendation, ranking, or economics is recalculated in this view."
        badge={headerBadge}
        meta={
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            Decision artifact ID
            <span className="break-all font-mono text-[12px] leading-4 text-ink-soft">
              {artifact.decisionId}
            </span>
            <CopyDecisionIdButton id={artifact.decisionId} />
          </span>
        }
        actions={
          <>
            <Badge variant="success" aria-label="Verification passed">
              Verified
            </Badge>
            <CopyDecisionArtifactButton artifact={artifact} />
          </>
        }
      />

      <Panel
        title="Recommended route"
        description="Highest seller net realization in this candidate set."
        action={
          <Badge variant="outline">
            {formatCount(artifact.economicsSummary.candidateCount)} candidates
          </Badge>
        }
        className={cn("mb-4", className)}
      >
        <p className="type-kpi text-ink">
          {artifact.recommendation.destinationMarketName}
        </p>
        <p className="mt-1 break-all text-[12px] leading-4 text-muted">
          {artifact.recommendation.destinationMarketId}
        </p>

        <dl
          aria-label="Recommendation summary"
          className="mt-4 grid grid-cols-1 gap-x-6 gap-y-4 border-t border-border pt-4 sm:grid-cols-2 lg:grid-cols-4"
        >
          <div>
            <dt className="type-meta text-muted">Rank</dt>
            <dd className="tnum type-metric mt-1 text-ink">
              {artifact.recommendation.rank}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Observed price</dt>
            <dd className="tnum type-metric mt-1 text-ink">
              ₹{formatPaiseAsRupees(artifact.recommendation.pricePaisePerQtl)}
              <span className="ml-1 text-[12px] text-muted">/quintal</span>
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Grade</dt>
            <dd className="type-metric mt-1 text-ink">
              {recommendationRoute.price.grade}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Quantity</dt>
            <dd className="tnum type-metric mt-1 text-ink">
              {formatCount(artifact.economicsSummary.requestedKg)}
              <span className="ml-1 text-[12px] text-muted">kg</span>
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Distance</dt>
            <dd className="tnum type-metric mt-1 text-ink">
              {formatKilometres(artifact.recommendation.distanceMetres)} km
              <span className="ml-1 block text-[12px] text-muted">
                {distanceMethodLabel(recommendationRoute.distance.method)}
              </span>
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Seller borne costs</dt>
            <dd className="tnum type-metric mt-1 text-ink">
              ₹
              {formatPaiseAsRupees(
                artifact.recommendation.totalSellerBorneCostPaise,
              )}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Net realization</dt>
            <dd className="tnum type-metric mt-1 text-ink">
              ₹
              {formatPaiseAsRupees(artifact.recommendation.netRealizationPaise)}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Net per kg</dt>
            <dd className="tnum type-metric mt-1 text-ink">
              ₹{formatPaisePerKgAsRupees(artifact.recommendation.netPerKgPaise)}
              <span className="ml-1 text-[12px] text-muted">/kg</span>
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Observation date</dt>
            <dd className="tnum type-metric mt-1 text-ink">
              {recommendationRoute.price.date}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Evidence grade</dt>
            <dd className="type-metric mt-1 text-ink">
              {artifact.evidence.level}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Selection basis</dt>
            <dd className="type-metric mt-1 text-ink">
              {artifact.recommendation.selectionBasis === "tie_breaker"
                ? "Rank 1 selected by tie breaker"
                : "Rank 1 selected by highest net realization"}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Candidate scope</dt>
            <dd className="type-metric mt-1 text-ink">
              {formatCount(artifact.economicsSummary.candidateCount)} of{" "}
              {formatCount(destinationPoolSize)}
              <span className="ml-1 block text-[12px] text-muted">
                Bounded candidate set. Not a global optimization claim.
              </span>
            </dd>
          </div>
        </dl>
      </Panel>

      <Panel
        title="Candidate scope and objective"
        description="Scope is read from the artifact. A bounded set is never upgraded to a global claim."
        action={<Badge variant="outline">Deterministic</Badge>}
        className="mb-4"
      >
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <dt className="type-meta text-muted">Destination count</dt>
            <dd className="tnum text-[13px] text-ink">
              {formatCount(destinationPoolSize)}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Ranked candidate count</dt>
            <dd className="tnum text-[13px] text-ink">
              {formatCount(artifact.rankedCandidates.length)}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Selection policy</dt>
            <dd className="text-[13px] text-ink">
              {artifact.recommendation.selectionBasis}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Objective</dt>
            <dd className="text-[13px] text-ink">
              {artifact.objective}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Tie breaker policy</dt>
            <dd className="break-all text-[13px] text-ink">
              {artifact.tieBreakerPolicy.join(" → ")}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Price selection</dt>
            <dd className="text-[13px] text-ink">
              {artifact.request.priceSelection?.field ?? "modal"}
              {artifact.request.priceSelection?.grade === undefined
                ? ""
                : ` · grade ${artifact.request.priceSelection.grade}`}
              {artifact.request.priceSelection?.date === undefined
                ? ""
                : ` · ${artifact.request.priceSelection.date}`}
            </dd>
          </div>
        </dl>
      </Panel>

      <Panel
        title="Route comparison"
        description="Every candidate row is read from the verified artifact."
        action={
          <Badge variant="outline">
            Rank 1 is {artifact.recommendation.destinationMarketName}
          </Badge>
        }
        flush
        className="mb-4"
      >
        <RouteComparison candidates={artifact.rankedCandidates} />
      </Panel>

      <CostComposition
        route={recommendationRoute}
        conservationVerified={conservationVerified}
        className="mb-4"
      />

      <Panel
        title="Evidence grade"
        description="Reasons are read from the artifact; no explanation is generated here."
        action={<Badge variant="outline">{artifact.evidence.level}</Badge>}
        className="mb-4"
      >
        <ul className="space-y-2">
          {artifact.evidence.reasons.map((reason) => (
            <li
              key={reason.code}
              className="border-b border-border pb-2 last:border-b-0 last:pb-0"
            >
              <p className="text-[13px] leading-[18px] text-ink">{reason.code}</p>
              <p className="mt-1 text-[12px] leading-4 text-muted">
                {reason.detail}
              </p>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel
        title="Assumptions used"
        description="Scope entries are read from the verified artifact and referenced assumption registry."
        action={
          <Badge variant="outline">{formatCount(assumptions.length)} entries</Badge>
        }
        className="mb-4"
      >
        <ul className="divide-y divide-border">
          {assumptions.map((assumption) => (
            <li
              key={`${assumption.id}@${assumption.version}`}
              className="py-2.5 first:pt-0 last:pb-0"
            >
              <p className="break-all font-mono text-[11px] text-ink">
                {assumption.id} · {assumption.version}
              </p>
              <p className="mt-1 text-[12px] leading-4 text-ink-soft">
                {assumption.appliesTo}
              </p>
            </li>
          ))}
        </ul>

        <div className="mt-4 grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
          <div>
            <h3 className="type-meta text-muted">Freight assumption scope</h3>
            {freightAssumption === undefined ? (
              <p className="mt-1 text-[12px] leading-4 text-muted">
                Road freight national benchmark assumption not used by this
                artifact.
              </p>
            ) : (
              <p className="mt-1 text-[12px] leading-4 text-ink-soft">
                {freightAssumption.label}. {freightAssumption.appliesTo}{" "}
                {freightAssumption.limitations}
              </p>
            )}
          </div>
          <div>
            <h3 className="type-meta text-muted">Supervision rates</h3>
            {supervisionAssumption === undefined ? (
              <p className="mt-1 text-[12px] leading-4 text-muted">
                Maharashtra APMC supervision assumption not used by this artifact.
              </p>
            ) : (
              <div className="mt-1 space-y-1 text-[12px] leading-4 text-ink-soft">
                <p>
                  <span className="tnum">
                    {formatCount(supervisionAssumption.value)}
                  </span>{" "}
                  bps model rate applied
                </p>
                <p>
                  <span className="tnum">
                    {formatCount(supervisionAssumption.range?.max ?? 0)}
                  </span>{" "}
                  bps statutory ceiling disclosed
                </p>
                <p>{supervisionAssumption.range?.note}</p>
                <p>{supervisionAssumption.limitations}</p>
              </div>
            )}
          </div>
        </div>
      </Panel>

      <ProvenanceDetails artifact={artifact} />

      <ScenarioLab
        artifact={artifact}
        route={recommendationRoute}
        className="mb-4"
      />
    </>
  );
}

export function DecisionReport({
  id,
  headerBadge,
  className,
}: DecisionReportProps) {
  const [state, setState] = useState<ResolutionState>({ kind: "loading" });

  useEffect(() => {
    let active = true;

    void (async () => {
      try {
        if (typeof window === "undefined" || window.localStorage === undefined) {
          setState({ kind: "not_found" });
          return;
        }

        const stored = readDecisionArtifactById(id, window.localStorage);
        if (stored.status === "not_found") {
          setState({ kind: "not_found" });
          return;
        }
        if (stored.status === "invalid") {
          setState({
            kind: "invalid",
            failedCheckIds: ["artifact_storage_invalid"],
          });
          return;
        }

        const outcome = await verifyStoredDecisionArtifact({
          requestedId: id,
          artifact: stored.artifact,
        });

        if (!active) {
          return;
        }

        setState(
          outcome.status === "verified"
            ? { kind: "verified", outcome }
            : { kind: "invalid", failedCheckIds: outcome.failedCheckIds },
        );
      } catch {
        if (active) {
          setState({
            kind: "invalid",
            failedCheckIds: ["artifact_resolution_failed"],
          });
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [id]);

  if (state.kind === "loading") {
    return (
      <section className={className} aria-busy="true" aria-label="Loading decision report">
        <PageHeader
          title="Decision report"
          subtitle="Resolving local decision artifact"
          support="No economics is shown before the artifact passes verification."
        />
        <p role="status" className="text-[13px] leading-[18px] text-muted">
          Verifying the stored Decision Artifact.
        </p>
      </section>
    );
  }

  if (state.kind === "not_found") {
    return (
      <section className={className}>
        <PageHeader
          title="Decision report"
          subtitle="Local decision artifact unavailable"
        />
        <EmptyState
          title="Decision artifact not found"
          description="This browser's local history does not contain the requested decision. Decisions stay on the device that created them; clearing browser storage removes them."
        />
      </section>
    );
  }

  if (state.kind === "invalid") {
    return (
      <section className={className}>
        <PageHeader
          title="Decision report"
          subtitle="Decision artifact verification failed"
        />
        <Callout
          role="alert"
          tone="danger"
          title="Decision artifact verification failed"
        >
          The artifact was rejected before rendering. No recommendation, route
          rank, or economics value is shown.
          {state.failedCheckIds.length > 0 ? (
            <span className="mt-2 block break-all">
              Failed checks: {state.failedCheckIds.join(", ")}
            </span>
          ) : null}
        </Callout>
      </section>
    );
  }

  return (
    <VerifiedReport
      outcome={state.outcome}
      headerBadge={headerBadge}
      className={className}
    />
  );
}