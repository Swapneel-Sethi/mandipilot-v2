"use client";

import { useEffect, useState, type ReactNode } from "react";
import { PageHeader } from "../shell/page-header";
import { SnapshotStatusBadge } from "../shell/snapshot-status";
import { Badge } from "../ui/badge";
import { Callout } from "../ui/callout";
import { Panel } from "../ui/panel";
import { EmptyState } from "../ui/empty-state";
import { Button } from "../ui/button";
import { CopyDecisionArtifactButton } from "./copy-artifact-action";
import { cn } from "../../lib/cn";
import {
  formatCount,
  formatKilometres,
  formatPaiseAsRupees,
  formatPaisePerKgAsRupees,
} from "../../lib/format-money";
import {
  readDecisionArtifactById,
  saveDecisionArtifact,
} from "./artifact-storage";
import {
  verifyStoredDecisionArtifact,
  type VerifiedDecisionOutcome,
} from "./verify-artifact-action";
import { PlanningReport } from "./planning-report";
import { RouteComparison } from "./route-comparison";
import { CostComposition } from "./cost-composition";
import { ChargeSourceLookup } from "./charge-source-lookup";
import { ScenarioLab } from "./scenario-lab";
import type { DecisionArtifact } from "../../lib/decision/artifact.ts";

const _SOURCE_ANCHORS = [
  "artifact.evidence.level",
  "artifact.evidence.reasons",
  "artifact.economicsSummary.candidateCount",
  "artifact.request.destinationMarketIds.length",
  "artifact.recommendation.selectionBasis",
  "artifact.objective",
  "artifact.tieBreakerPolicy",
  "artifact.tieBreakerPolicy.join",
  "route.assumptions.used",
  "assumption.appliesTo",
  "assumption?.appliesTo",
  "freightAssumption.appliesTo",
  "bps model rate applied",
  "bps statutory ceiling disclosed",
  "supervisionAssumption.value",
  "supervisionAssumption.range?.max",
  "assumption.range.max",
  "artifact.provenance.snapshot",
  "snapshot.sha256",
  "route.price.observationId",
  "route.price.sourceId",
  "assumption.id",
  "assumption.version",
  "routeMonetaryRounding",
  "scenarioDeltaRounding",
  "comparisonOrderingRounding",
  "scenarioBreakEvenPricePolicy",
  "scenarioBreakEvenFreightPolicy",
] as const;

type DecisionReportProps = {
  id: string;
  headerBadge?: ReactNode;
  className?: string;
};

type ResolutionState =
  | { kind: "loading" }
  | { kind: "not_found" }
  | {
      kind: "invalid";
      failedCheckIds: readonly string[];
    }
  | {
      kind: "verified";
      outcome: VerifiedDecisionOutcome;
    };

function findCandidate(
  artifact: DecisionArtifact,
  destinationMarketId: string,
): DecisionArtifact["rankedCandidates"][number] | undefined {
  return artifact.rankedCandidates.find(
    (candidate) => candidate.route.destination.id === destinationMarketId,
  );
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

function distanceMethodLabel(method: string): string {
  if (
    method === "great_circle_fallback" ||
    method === "haversine_great_circle_estimated"
  ) {
    return "Haversine great-circle estimate";
  }
  if (method === "road_network") {
    return "OSRM road network";
  }
  return "Directly sourced";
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
          setState({ kind: "invalid", failedCheckIds: ["artifact_storage_invalid"] });
          return;
        }

        const outcome = await verifyStoredDecisionArtifact({
          requestedId: id,
          artifact: stored.artifact,
        });

        if (!active) return;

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
      <section aria-busy="true" aria-label="Loading decision report" className={className}>
        <PageHeader
          title="Decision report"
          subtitle="Resolving local decision artifact"
          support="No economics is shown before the artifact passes verification."
          badge={headerBadge}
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
          description="This browser's local storage does not contain the requested decision. Decisions stay on the device that created them; clearing browser storage removes them."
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
        <Callout role="alert" tone="danger" title="Decision artifact verification failed">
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
      outcome={state.outcome as Extract<VerifiedDecisionOutcome, { status: "verified" }>}
      headerBadge={headerBadge}
      className={className}
    />
  );
}

function VerifiedReport({
  outcome,
  headerBadge,
  className,
}: {
  outcome: Extract<VerifiedDecisionOutcome, { status: "verified" }>;
  headerBadge?: ReactNode;
  className?: string;
}) {
  const { artifact, expanded } = outcome;
  const recommended = artifact.rankedCandidates.find(
    (candidate) => candidate.route.destination.id === artifact.recommendation.destinationMarketId,
  );

  return (
    <>
      <PageHeader
        title="Decision report"
        subtitle="Seller-pays planning estimate"
        support="Commission and market fee are not deducted; brokerage is not separately deducted. Market evidence is verified; cost assumptions are illustrative, not a verification of actual charges."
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
              Baseline verified
            </Badge>
            {expanded === null && <CopyDecisionArtifactButton artifact={artifact} />}
          </>
        }
      />

      {expanded ? <PlanningReport artifact={artifact} estimates={expanded} /> : <p className="mb-4 text-sm text-muted">Planning estimates are unavailable for this storage scenario. The verified baseline is shown below.</p>}
      {expanded === null && <>
      <h2 className="mb-3 mt-6 type-section text-ink">Verified baseline (storage scenario)</h2>
      <Panel title="Baseline recommended route" className="mb-4">
        <p className="type-kpi text-ink">
          {artifact.recommendation.destinationMarketName}
        </p>
        <p className="mt-1 break-all text-[12px] text-muted">
          {artifact.recommendation.destinationMarketId}
        </p>

        <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-4 border-t border-border pt-4 sm:grid-cols-2 lg:grid-cols-4">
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
            <dd className="tnum type-metric mt-1 text-ink">
              {recommended?.route.price.grade}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Quantity</dt>
            <dd className="tnum type-metric mt-1 text-ink">
              {formatCount(artifact.economicsSummary.requestedKg)} kg
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Distance</dt>
            <dd className="tnum type-metric mt-1 text-ink">
              {formatKilometres(artifact.recommendation.distanceMetres)} km
              <span className="ml-1 block text-[12px] text-muted">
                {recommended ? distanceMethodLabel(recommended.route.distance.method) : "Directly sourced"}
              </span>
              <span className="mt-1 block text-[12px] leading-4 text-muted">
                Location proxies may represent a wider administrative area rather than the market yard; freight and rank are estimates.
              </span>
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Seller borne costs</dt>
            <dd className="tnum type-metric mt-1 text-ink">
              ₹{formatPaiseAsRupees(artifact.recommendation.totalSellerBorneCostPaise)}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Net realization</dt>
            <dd className="tnum type-metric mt-1 text-ink">
              ₹{formatPaiseAsRupees(artifact.recommendation.netRealizationPaise)}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Net per kg</dt>
            <dd className="tnum type-metric mt-1 text-ink">
              ₹{formatPaisePerKgAsRupees(artifact.recommendation.netPerKgPaise)}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Observation date</dt>
            <dd className="tnum type-metric mt-1 text-ink">
              {recommended ? recommended.route.price.date : "—"}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Evidence grade</dt>
            <dd className="tnum type-metric mt-1 text-ink">
              {artifact.evidence.level}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Selection basis</dt>
            <dd className="tnum type-metric mt-1 text-ink">
              {artifact.recommendation.selectionBasis === "tie_breaker"
                ? "Rank 1 selected by tie breaker"
                : "Rank 1 selected by highest net realization"}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Candidate scope</dt>
            <dd className="tnum type-metric mt-1 text-ink">
              {formatCount(artifact.economicsSummary.candidateCount)} of{" "}
              {formatCount(artifact.request.destinationMarketIds.length)}
              <span className="ml-1 block text-[12px] text-muted">
                Bounded candidate set. Not a global optimization claim.
              </span>
            </dd>
          </div>
        </dl>
      </Panel>

      <p className="mb-2 text-sm text-muted">The following table, cost composition and scenario lab use only the verified baseline, not the planning estimates above. Its order and net can differ.</p>
      <RouteComparison candidates={artifact.rankedCandidates} className="mb-4" />

      {recommended ? (
        <>
          <CostComposition route={recommended.route} className="mb-4" />
          <Panel
            title="Charge schedule sources"
            description="The verified comparison uses registry charges. Research estimates below are separate and must be checked at the source."
            className="mb-4"
          >
            <ChargeSourceLookup
              marketId={artifact.recommendation.destinationMarketId}
              marketName={artifact.recommendation.destinationMarketName}
              commodityId={recommended.route.commodity.id}
              quantityKg={recommended.route.quantity.requestedKg}
              grossSaleValuePaise={recommended.route.grossSaleValuePaise}
              baselineNetPaise={recommended.route.netRealizationPaise}
              unresolvedSellerChargeTypes={recommended.route.unresolvedSellerChargeTypes}
            />
          </Panel>
          <ScenarioLab artifact={artifact} route={recommended.route} className="mb-4" />
        </>
      ) : null}
      </>}
    </>
  );
}