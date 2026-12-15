import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import marketLocationsJson from "../../data/market-locations.json" with {
  type: "json",
};
import { PageHeader } from "@/components/shell/page-header";
import { SnapshotStatusBadge } from "@/components/shell/snapshot-status";
import { Badge } from "@/components/ui/badge";
import { Callout } from "@/components/ui/callout";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Panel } from "@/components/ui/panel";
import {
  assumptionRegistry,
  type EconomicAssumption,
} from "../../lib/economics/assumptions.ts";
import {
  COMPARISON_OBJECTIVE,
  COMPARISON_TIE_BREAKER_POLICY,
  COMPARE_ENGINE_VERSION,
} from "../../lib/economics/compare.ts";
import {
  HAVERSINE_EARTH_RADIUS_METRES,
  ROUTE_ENGINE_VERSION,
  ROUTE_ROUNDING,
} from "../../lib/economics/route.ts";
import {
  SCENARIO_BREAK_EVEN_FREIGHT_POLICY,
  SCENARIO_BREAK_EVEN_PRICE_POLICY,
  SCENARIO_ENGINE_VERSION,
  SCENARIO_ROUNDING,
} from "../../lib/economics/scenario.ts";
import { marketRepository } from "../../lib/market/repository.ts";
import { ensureRuntimeRepository } from "../../lib/market/runtime-repository.ts";
import { parseMarketLocationRegistry } from "../../lib/geo/market-locations.ts";
import {
  DECISION_ARTIFACT_VERSION,
  DECISION_ID_ALGORITHM,
} from "../../lib/decision/artifact.ts";
import { formatPaiseAsRupees } from "../../lib/format-money";
import { formatCount } from "@/lib/format-money";
import { connection } from "next/server";

export const metadata: Metadata = {
  title: "Sources",
};

const NOT_RECORDED = "Not recorded in validated snapshot";


function evidenceKindLabel(kind: EconomicAssumption["evidenceKind"]): string {
  if (kind === "official_market_schedule") {
    return "Official market schedule";
  }
  if (kind === "official_benchmark") {
    return "Official benchmark";
  }
  return "Model assumption";
}

function costBearerLabel(bearer: EconomicAssumption["costBearer"]): string {
  if (bearer === "buyer_trader") {
    return "Buyer/trader";
  }
  if (bearer === "farmer_seller") {
    return "Farmer seller";
  }
  return "Not applicable";
}

function farmerNetEffectLabel(
  effect: EconomicAssumption["farmerNetEffect"],
): string {
  if (effect === "deduct") {
    return "Deducted from seller net";
  }
  if (effect === "no_deduction") {
    return "Not deducted from seller net";
  }
  return "Not applicable";
}

function basisLabel(basis: EconomicAssumption["basis"]): string | null {
  if (basis === "sale_value") {
    return "of sale value";
  }
  if (basis === "quantity_per_year") {
    return "of quantity per year";
  }
  if (basis === "quantity_per_harvest") {
    return "per harvest-to-sale cycle";
  }
  if (basis === "quantity_per_month") {
    return "of quantity per month";
  }
  return null;
}

function assumptionValue(assumption: EconomicAssumption): string {
  const unitSuffix =
    assumption.unit === "paise_per_tonne_km"
      ? "/tonne-km"
      : assumption.unit === "paise_per_quintal"
        ? "/quintal"
        : assumption.unit === "paise_per_quintal_per_month"
          ? "/quintal/month"
          : "";
  const suffix = basisLabel(assumption.basis);

  if (assumption.unit.startsWith("paise_per")) {
    return `₹${formatPaiseAsRupees(assumption.value)}${unitSuffix}`;
  }
  if (assumption.unit === "basis_points") {
    return `${formatCount(assumption.value)} bps${suffix === null ? "" : ` ${suffix}`}`;
  }
  return `${formatCount(assumption.value)} ${assumption.unit}`;
}

function assumptionUnit(assumption: EconomicAssumption): string {
  if (assumption.unit === "basis_points") {
    return assumption.basis === undefined
      ? "basis_points"
      : `basis_points · ${assumption.basis}`;
  }
  return assumption.unit;
}

function AssumptionDetails({ assumption }: { assumption: EconomicAssumption }) {
  return (
    <details className="rounded-panel border border-border bg-canvas">
      <summary className="cursor-pointer px-4 py-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action">
        <span className="text-[13px] font-medium leading-[18px] text-ink">
          {assumption.label}
        </span>
        <span className="type-meta ml-2 text-muted">
          {evidenceKindLabel(assumption.evidenceKind)}
        </span>
      </summary>
      <div className="border-t border-border px-4 py-3">
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
          <dt className="type-meta text-muted">ID</dt>
          <dd className="break-all font-mono text-[11px] text-ink">
            {assumption.id}
          </dd>
          <dt className="type-meta text-muted">Version</dt>
          <dd className="text-[13px] text-ink">{assumption.version}</dd>
          <dt className="type-meta text-muted">Value</dt>
          <dd className="tnum text-[13px] text-ink">
            {assumptionValue(assumption)}
          </dd>
          <dt className="type-meta text-muted">Unit</dt>
          <dd className="text-[13px] text-ink">
            {assumptionUnit(assumption)}
          </dd>
          <dt className="type-meta text-muted">Source title</dt>
          <dd className="text-[13px] text-ink">
            <a
              href={assumption.sourceUrl}
              className="text-action-strong hover:underline"
              target="_blank"
              rel="noreferrer"
            >
              {assumption.sourceTitle}
            </a>
          </dd>
          <dt className="type-meta text-muted">Source URL</dt>
          <dd className="break-all text-[12px] text-ink">
            <a
              href={assumption.sourceUrl}
              className="text-action-strong hover:underline"
              target="_blank"
              rel="noreferrer"
            >
              {assumption.sourceUrl}
            </a>
          </dd>
          <dt className="type-meta text-muted">Evidence kind</dt>
          <dd className="text-[13px] text-ink">
            {evidenceKindLabel(assumption.evidenceKind)}
          </dd>
          <dt className="type-meta text-muted">Cost bearer</dt>
          <dd className="text-[13px] text-ink">
            {costBearerLabel(assumption.costBearer)}
          </dd>
          <dt className="type-meta text-muted">Farmer net effect</dt>
          <dd className="text-[13px] text-ink">
            {farmerNetEffectLabel(assumption.farmerNetEffect)}
          </dd>
          <dt className="type-meta text-muted">Applies to</dt>
          <dd className="text-[13px] text-ink">{assumption.appliesTo}</dd>
          <dt className="type-meta text-muted">Limitations</dt>
          <dd className="text-[13px] text-ink">{assumption.limitations}</dd>
          <dt className="type-meta text-muted">Range</dt>
          <dd className="text-[13px] text-ink">
            {assumption.range === undefined
              ? "No range recorded"
              : assumption.range.note}
          </dd>
          <dt className="type-meta text-muted">Legal reference</dt>
          <dd className="text-[13px] text-ink">
            {assumption.legalReference ?? "No legal reference recorded"}
          </dd>
          <dt className="type-meta text-muted">Effective date</dt>
          <dd className="tnum text-[13px] text-ink">
            {assumption.effectiveDate}
          </dd>
          <dt className="type-meta text-muted">Source retrieved at</dt>
          <dd className="tnum text-[13px] text-ink">
            {assumption.sourceRetrievedAt}
          </dd>
        </dl>
      </div>
    </details>
  );
}

type AssumptionSummaryRow = {
  id: string;
  label: string;
  value: string;
  evidence: string;
  bearer: string;
  netEffect: string;
  version: string;
};

function compareText(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

export default async function SourcesPage() {
  // Sources renders the active verified snapshot and its observation date, so
  // it is resolved per request rather than baked at build time.
  await connection();
  await ensureRuntimeRepository();

  const snapshot = marketRepository.getSnapshotMetadata();
  const source = marketRepository.getSourceMetadata();
  const markets = marketRepository.listMarkets();
  const commodities = marketRepository.listCommodities();
  const observations = marketRepository.getPriceObservations();
  const locationRegistry = parseMarketLocationRegistry(marketLocationsJson);

  const observedDates = [...new Set(observations.map((row) => row.date))].sort(
    compareText,
  );
  const observedGrades = [
    ...new Set(observations.map((row) => row.grade)),
  ].sort(compareText);
  const observedMarketIds = new Set(observations.map((row) => row.marketId));
  const observedCommodityIds = new Set(
    observations.map((row) => row.commodityId),
  );
  const gradeSets = new Map<string, Set<string>>();
  for (const observation of observations) {
    const key = `${observation.marketId} ${observation.commodityId}`;
    const grades = gradeSets.get(key) ?? new Set<string>();
    grades.add(observation.grade);
    gradeSets.set(key, grades);
  }
  const multiGradeCombinations = [...gradeSets.values()].filter(
    (grades) => grades.size > 1,
  ).length;

  const exampleMarket = marketRepository
    .searchMarkets({ query: "Jamkhed", limit: 20 })
    .find((market) => market.district.length > 0);
  const redGramCandidates = commodities.filter((commodity) =>
    commodity.name.toLowerCase().includes("red gram"),
  );
  const exampleCommodity =
    redGramCandidates.find((candidate) => {
      if (exampleMarket === undefined) {
        return false;
      }
      try {
        return (
          marketRepository
            .getGradesForMarketCommodity(exampleMarket.id, candidate.id)
            .length > 1
        );
      } catch {
        return false;
      }
    }) ?? redGramCandidates[0] ?? commodities[0];

  let exampleRows: Array<{
    observationId: string;
    grade: string;
    minPaisePerQtl: number;
    modalPaisePerQtl: number;
    maxPaisePerQtl: number;
    date: string;
    sourceId: string;
  }> = [];
  if (
    exampleMarket !== undefined &&
    exampleCommodity !== undefined &&
    observedMarketIds.has(exampleMarket.id) &&
    observedCommodityIds.has(exampleCommodity.id)
  ) {
    let grades: string[] = [];
    try {
      grades = marketRepository.getGradesForMarketCommodity(
        exampleMarket.id,
        exampleCommodity.id,
      );
    } catch {
      grades = [];
    }
    exampleRows = grades
      .map((grade) => {
        try {
          return marketRepository.getLatestPriceObservation(
            exampleMarket.id,
            exampleCommodity.id,
            grade,
          );
        } catch {
          return null;
        }
      })
      .filter((row) => row !== null)
      .map((row) => ({
        observationId: row.id,
        grade: row.grade,
        minPaisePerQtl: row.minPaisePerQtl,
        modalPaisePerQtl: row.modalPaisePerQtl,
        maxPaisePerQtl: row.maxPaisePerQtl,
        date: row.date,
        sourceId: row.sourceId,
      }))
      .sort((left, right) => compareText(left.grade, right.grade));
  }

  const assumptions = [...assumptionRegistry.assumptions].sort((left, right) =>
    compareText(left.id, right.id),
  );
  const supervision = assumptions.find(
    (assumption) => assumption.id === "supervision-cost-maharashtra-apmc",
  );
  const lasalgaonScoped = assumptions.filter((assumption) =>
    /lasalgaon/i.test(assumption.appliesTo),
  );

  const assumptionSummaryRows: AssumptionSummaryRow[] = assumptions.map(
    (assumption) => ({
      id: assumption.id,
      label: assumption.label,
      value: assumptionValue(assumption),
      evidence: evidenceKindLabel(assumption.evidenceKind),
      bearer: costBearerLabel(assumption.costBearer),
      netEffect: farmerNetEffectLabel(assumption.farmerNetEffect),
      version: assumption.version,
    }),
  );

  const assumptionColumns: readonly DataTableColumn<AssumptionSummaryRow>[] = [
    {
      id: "assumption",
      header: "Assumption",
      rowHeader: true,
      render: (row) => row.label,
    },
    {
      id: "value",
      header: "Value",
      align: "right",
      render: (row) => row.value,
    },
    {
      id: "evidence",
      header: "Evidence kind",
      render: (row) => row.evidence,
    },
    { id: "bearer", header: "Cost bearer", render: (row) => row.bearer },
    {
      id: "netEffect",
      header: "Farmer net effect",
      render: (row) => row.netEffect,
    },
    { id: "version", header: "Version", render: (row) => row.version },
  ];

  const maharashtraMarkets = markets.filter(
    (market) => market.state === "Maharashtra",
  );
  const resolvedMaharashtra = locationRegistry.locations.filter(
    (location) => location.state === "Maharashtra",
  );
  const unresolvedMaharashtra = locationRegistry.coverage.unresolvedMarkets.filter(
    (market) => market.state === "Maharashtra",
  );
  const sourceMetadata = locationRegistry.sourceMetadata;

  return (
    <>
      <PageHeader
        title="Sources"
        subtitle="Provenance, market snapshot, assumptions, methodology, and limitations."
        support="Every displayed price and calculated value must trace back to validated snapshot evidence or a named, versioned assumption."
        badge={<Suspense fallback={null}><SnapshotStatusBadge className="lg:hidden" /></Suspense>}
      />

      <Panel
        title="Latest available official data"
        description="Fetch the newest published observation date from the official source, validate it, and activate it for the whole application."
        action={<Badge variant="outline">On demand refresh</Badge>}
        className="mb-4"
      >
        <p className="mt-3 text-[12px] leading-4 text-ink-soft">
          Official data is refreshed on a daily schedule. A rate limited public
          refresh check is also available from this page.
        </p>
        <p className="mt-3 text-[12px] leading-4 text-muted">
          A refresh only replaces the active snapshot when the official source
          publishes a different observation date. Every refreshed snapshot is
          validated, content addressed with the same canonical SHA-256 the
          verifier uses, and only served after that verification passes. If the
          official source or storage is unavailable, the application keeps
          serving the last verified snapshot.
        </p>
      </Panel>

      <Panel
        title="Snapshot source"
        description="Validated official market snapshot used by the current application."
        action={<Badge variant="outline">Captured official snapshot</Badge>}
        className="mb-4"
      >
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
          <dt className="type-meta text-muted">Dataset</dt>
          <dd className="text-[13px] text-ink">{source.dataset}</dd>
          <dt className="type-meta text-muted">Publisher</dt>
          <dd className="text-[13px] text-ink">{source.publisher}</dd>
          <dt className="type-meta text-muted">Source ID</dt>
          <dd className="break-all font-mono text-[11px] text-ink">
            {source.id}
          </dd>
          <dt className="type-meta text-muted">Method</dt>
          <dd className="text-[13px] text-ink">{source.method}</dd>
          <dt className="type-meta text-muted">Snapshot capturedAt</dt>
          <dd className="text-[13px] text-ink">{snapshot.capturedAt}</dd>
          <dt className="type-meta text-muted">Source updatedAt</dt>
          <dd className="text-[13px] text-ink">
            {snapshot.sourceUpdatedAt ?? "Not recorded in source metadata"}
          </dd>
          <dt className="type-meta text-muted">Source URL</dt>
          <dd className="break-all text-[13px] text-ink">
            <a
              href={source.url}
              className="text-action-strong hover:underline"
              target="_blank"
              rel="noreferrer"
            >
              {source.url}
            </a>
          </dd>
          <dt className="type-meta text-muted">Snapshot schema version</dt>
          <dd className="text-[13px] text-ink">{snapshot.schemaVersion}</dd>
          <dt className="type-meta text-muted">Snapshot SHA-256</dt>
          <dd className="break-all font-mono text-[11px] text-ink">
            {snapshot.sha256}
          </dd>
          <dt className="type-meta text-muted">Source payload SHA-256</dt>
          <dd className="break-all font-mono text-[11px] text-ink">
            {source.hash}
          </dd>
          <dt className="type-meta text-muted">Observation count</dt>
          <dd className="tnum text-[13px] text-ink">
            {formatCount(observations.length)}
          </dd>
          <dt className="type-meta text-muted">Market count</dt>
          <dd className="tnum text-[13px] text-ink">
            {formatCount(markets.length)}
          </dd>
          <dt className="type-meta text-muted">Commodity count</dt>
          <dd className="tnum text-[13px] text-ink">
            {formatCount(commodities.length)}
          </dd>
          <dt className="type-meta text-muted">Observed grade count</dt>
          <dd className="tnum text-[13px] text-ink">
            {formatCount(observedGrades.length)}
          </dd>
          <dt className="type-meta text-muted">Observation date coverage</dt>
          <dd className="tnum text-[13px] text-ink">
            {observedDates.length === 0
              ? "No observation dates"
              : `${observedDates[0]} → ${observedDates.at(-1)} · ${formatCount(
                  observedDates.length,
                )} date${observedDates.length === 1 ? "" : "s"}`}
          </dd>
        </dl>

        <Callout tone="neutral" className="mt-4" title="Captured snapshot, not a live feed">
          This is a captured official snapshot. It is not a live feed, not real
          time, and not streaming. An operator can refresh it on demand from the
          official source; the observation date shown above is the date the
          official source published, and it is never described as today&apos;s
          data.
        </Callout>
      </Panel>

      <Panel
        title="Data methodology"
        description="The current application consumes the already-validated snapshot written by ingestion or by an on-demand refresh."
        className="mb-4"
      >
        <p className="text-[13px] leading-[18px] text-ink-soft">
          Official source → fetch → validate → normalize → reject invalid rows →
          preserve grade → canonicalize → SHA-256 hash → immutable validated
          snapshot.
        </p>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-[13px]">
            <caption className="sr-only">
              Snapshot ingestion figures and validation authority.
            </caption>
            <thead>
              <tr className="border-b border-border text-left">
                <th scope="col" className="type-meta py-2 pr-3 font-medium text-muted">
                  Figure
                </th>
                <th scope="col" className="type-meta py-2 pr-3 font-medium text-muted">
                  Value
                </th>
                <th scope="col" className="type-meta py-2 pr-3 font-medium text-muted">
                  Authority
                </th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-border">
                <th scope="row" className="py-2 pr-3 text-left font-normal text-ink">
                  Fetched rows
                </th>
                <td className="py-2 pr-3 text-ink">{NOT_RECORDED}</td>
                <td className="py-2 pr-3 text-ink-soft">
                  Ingestion fetch count is not persisted in the validated
                  snapshot.
                </td>
              </tr>
              <tr className="border-b border-border">
                <th scope="row" className="py-2 pr-3 text-left font-normal text-ink">
                  Accepted observations
                </th>
                <td className="tnum py-2 pr-3 text-ink">
                  {formatCount(observations.length)}
                </td>
                <td className="py-2 pr-3 text-ink-soft">
                  Validated snapshot priceObservations and metadata rowCount.
                </td>
              </tr>
              <tr className="border-b border-border">
                <th scope="row" className="py-2 pr-3 text-left font-normal text-ink">
                  Rejected/filtered rows
                </th>
                <td className="py-2 pr-3 text-ink">{NOT_RECORDED}</td>
                <td className="py-2 pr-3 text-ink-soft">
                  Rejection count is not persisted in the validated snapshot.
                </td>
              </tr>
              <tr className="border-b border-border">
                <th scope="row" className="py-2 pr-3 text-left font-normal text-ink">
                  Rejection reasons
                </th>
                <td className="py-2 pr-3 text-ink">{NOT_RECORDED}</td>
                <td className="py-2 pr-3 text-ink-soft">
                  Reason counts are not persisted in the validated snapshot.
                </td>
              </tr>
              <tr className="border-b border-border">
                <th scope="row" className="py-2 pr-3 text-left font-normal text-ink">
                  Unique markets with observations
                </th>
                <td className="tnum py-2 pr-3 text-ink">
                  {formatCount(observedMarketIds.size)}
                </td>
                <td className="py-2 pr-3 text-ink-soft">
                  Derived from validated observations.
                </td>
              </tr>
              <tr className="border-b border-border">
                <th scope="row" className="py-2 pr-3 text-left font-normal text-ink">
                  Unique commodities with observations
                </th>
                <td className="tnum py-2 pr-3 text-ink">
                  {formatCount(observedCommodityIds.size)}
                </td>
                <td className="py-2 pr-3 text-ink-soft">
                  Derived from validated observations.
                </td>
              </tr>
              <tr className="border-b border-border">
                <th scope="row" className="py-2 pr-3 text-left font-normal text-ink">
                  Multi-grade market/commodity combinations
                </th>
                <td className="tnum py-2 pr-3 text-ink">
                  {formatCount(multiGradeCombinations)}
                </td>
                <td className="py-2 pr-3 text-ink-soft">
                  Preserved independently, never averaged.
                </td>
              </tr>
              <tr>
                <th scope="row" className="py-2 pr-3 text-left font-normal text-ink">
                  Hash algorithm
                </th>
                <td className="py-2 pr-3 text-ink">sha256</td>
                <td className="py-2 pr-3 text-ink-soft">
                  Canonical snapshot hashing and source payload hashing.
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <ul className="mt-4 space-y-1 text-[13px] leading-[18px] text-ink-soft">
          <li>
            <strong className="font-medium text-ink">Schema validation:</strong>{" "}
            the snapshot must parse as the validated market snapshot structure.
          </li>
          <li>
            <strong className="font-medium text-ink">Identity validation:</strong>{" "}
            observations must resolve to known market, commodity, grade, and
            source identities.
          </li>
          <li>
            <strong className="font-medium text-ink">Hash verification:</strong>{" "}
            the stored snapshot SHA-256 must match the canonical snapshot.
          </li>
          <li>
            <strong className="font-medium text-ink">Repository validation:</strong>{" "}
            repository load fails on an inconsistent snapshot rather than showing
            partial data.
          </li>
        </ul>
      </Panel>

      <Panel
        title="Price semantics"
        description="Observed snapshot fields, not forecasts."
        className="mb-4"
      >
        <ul className="grid grid-cols-1 gap-3 text-[13px] leading-[18px] text-ink-soft sm:grid-cols-2">
          <li>
            <strong className="font-medium text-ink">Minimum price:</strong>{" "}
            observed lowest recorded price for the observation row.
          </li>
          <li>
            <strong className="font-medium text-ink">Modal price:</strong>{" "}
            observed modal recorded price for the observation row. It is not a
            prediction.
          </li>
          <li>
            <strong className="font-medium text-ink">Maximum price:</strong>{" "}
            observed highest recorded price for the observation row.
          </li>
          <li>
            <strong className="font-medium text-ink">Grade:</strong> preserved
            exactly as reported.
          </li>
          <li>
            <strong className="font-medium text-ink">Observation date:</strong>{" "}
            the snapshot date for the row.
          </li>
          <li>
            <strong className="font-medium text-ink">Multiple grades:</strong>{" "}
            grade records are preserved independently and never collapsed or
            averaged.
          </li>
        </ul>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[860px] border-collapse text-[13px]">
            <caption className="sr-only">
              Real multi-grade observation example with preserved grade rows.
            </caption>
            <thead>
              <tr className="border-b border-border text-left">
                <th scope="col" className="type-meta py-2 pr-3 font-medium text-muted">
                  Market
                </th>
                <th scope="col" className="type-meta py-2 pr-3 font-medium text-muted">
                  Commodity
                </th>
                <th scope="col" className="type-meta py-2 pr-3 font-medium text-muted">
                  Grade
                </th>
                <th scope="col" className="type-meta py-2 pr-3 text-right font-medium text-muted">
                  Min
                </th>
                <th scope="col" className="type-meta py-2 pr-3 text-right font-medium text-muted">
                  Modal
                </th>
                <th scope="col" className="type-meta py-2 pr-3 text-right font-medium text-muted">
                  Max
                </th>
                <th scope="col" className="type-meta py-2 pr-3 font-medium text-muted">
                  Date
                </th>
                <th scope="col" className="type-meta py-2 pr-3 font-medium text-muted">
                  Observation ID
                </th>
                <th scope="col" className="type-meta py-2 pr-3 font-medium text-muted">
                  Source ID
                </th>
              </tr>
            </thead>
            <tbody>
              {exampleRows.map((row) => (
                <tr key={row.observationId} className="border-b border-border last:border-b-0">
                  <td className="py-2 pr-3 text-ink">{exampleMarket?.name}</td>
                  <td className="py-2 pr-3 text-ink">
                    {exampleCommodity?.name}
                    {exampleCommodity?.variety === undefined
                      ? ""
                      : ` · ${exampleCommodity.variety}`}
                  </td>
                  <td className="py-2 pr-3 text-ink-soft">{row.grade}</td>
                  <td className="tnum py-2 pr-3 text-right text-ink">
                    ₹{formatPaiseAsRupees(row.minPaisePerQtl)}
                  </td>
                  <td className="tnum py-2 pr-3 text-right text-ink">
                    ₹{formatPaiseAsRupees(row.modalPaisePerQtl)}
                  </td>
                  <td className="tnum py-2 pr-3 text-right text-ink">
                    ₹{formatPaiseAsRupees(row.maxPaisePerQtl)}
                  </td>
                  <td className="tnum py-2 pr-3 text-muted">{row.date}</td>
                  <td className="break-all py-2 pr-3 font-mono text-[11px] text-ink">
                    {row.observationId}
                  </td>
                  <td className="break-all py-2 pr-3 font-mono text-[11px] text-ink">
                    {row.sourceId}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel
        title="Assumption registry"
        description={`All ${formatCount(assumptions.length)} validated economic assumptions with source evidence and limitations.`}
        action={<Badge variant="outline">Registry {assumptionRegistry.registryVersion}</Badge>}
        flush
        className="mb-4"
      >
        <DataTable
          caption="Economic assumptions"
          columns={assumptionColumns}
          rows={assumptionSummaryRows}
          getRowKey={(row) => row.id}
          emptyTitle="No assumptions"
          emptyDescription="Assumption registry is empty."
          minWidthClassName="min-w-[1040px]"
        />
        <div className="space-y-3 p-4">
          {assumptions.map((assumption) => (
            <AssumptionDetails
              key={assumption.id}
              assumption={assumption}
            />
          ))}
        </div>
      </Panel>

      <Panel
        title="Assumption classifications"
        description="Evidence kind is shown as text; no classification is color-only."
        className="mb-4"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Badge variant="outline">Official market schedule</Badge>
          <Badge variant="outline">Official benchmark</Badge>
          <Badge variant="outline">Model assumption</Badge>
        </div>

        {supervision === undefined ? (
          <Callout tone="neutral" className="mt-4" title="Supervision assumption absent">
            Maharashtra supervision assumption is not present in the current
            registry.
          </Callout>
        ) : (
          <div className="mt-4 rounded-panel border border-border bg-canvas p-4">
            <h3 className="type-meta text-muted">Maharashtra APMC supervision</h3>
            <p className="mt-1 text-[13px] text-ink">
              Applied model rate: {formatCount(supervision.value)} bps
            </p>
            <p className="mt-1 text-[13px] text-ink">
              Statutory ceiling:{" "}
              {formatCount(supervision.range?.max ?? 0)} bps
            </p>
            <p className="mt-2 text-[13px] text-ink-soft">
              {supervision.limitations}
            </p>
            <p className="mt-2 text-[12px] leading-4 text-ink-soft">
              {supervision.legalReference ?? "No legal reference recorded"}
            </p>
            <p className="mt-2 text-[12px] leading-4 text-muted">
              Source: {supervision.sourceTitle}
            </p>
          </div>
        )}
      </Panel>

      <Panel
        title="Market schedule scope"
        description="Reused commercial cost schedules are model assumptions, not destination-specific observations."
        className="mb-4"
      >
        <p className="text-[13px] leading-[18px] text-ink-soft">
          Several commercial cost assumptions are based on the Lasalgaon APMC
          market schedule and are reused as model assumptions where
          destination-specific commercial cost data is unavailable.
        </p>
        <ul className="mt-3 space-y-2">
          {lasalgaonScoped.map((assumption) => (
            <li
              key={assumption.id}
              className="text-[12px] leading-4 text-ink-soft"
            >
              <span className="font-medium text-ink">{assumption.label}</span> ·{" "}
              <span className="break-all font-mono text-[11px]">
                {assumption.id}
              </span>{" "}
              · {assumption.appliesTo} · {assumption.limitations}
            </li>
          ))}
        </ul>
        <Callout tone="neutral" className="mt-4" title="Explicit exclusions">
          This does not imply that Sinner&apos;s 4% commission is an observed
          Sinner charge, that Chandwad has observed Lasalgaon hamali, that every
          market charges identical rates, or that the snapshot contains
          destination-specific commercial cost schedules.
        </Callout>
      </Panel>

      <Panel
        title="Freight and distance methodology"
        description="Distance is an estimate, not road routing."
        className="mb-4"
      >
        <ul className="space-y-2 text-[13px] leading-[18px] text-ink-soft">
          <li>
            Freight rate is a benchmark assumption, not a quoted route rate.
          </li>
          <li>
            Route distance uses validated market coordinates from the cached
            location registry.
          </li>
          <li>
            Current route distance is Haversine great-circle distance. It is an
            estimate of straight-line distance, not a road routing distance.
          </li>
          <li>No runtime routing API is called.</li>
          <li>
            Haversine earth radius used by the engine:{" "}
            <span className="tnum">{formatCount(HAVERSINE_EARTH_RADIUS_METRES)}</span> m.
          </li>
        </ul>
        <p className="mt-3">
          <Badge variant="outline">Estimated distance</Badge>
        </p>
      </Panel>

      <Panel
        title="Economic model methodology"
        description="Versioned deterministic engine, not an agent-generated calculation."
        className="mb-4"
      >
        <dl className="space-y-2 text-[13px] leading-[18px] text-ink-soft">
          <div>
            <dt className="font-medium text-ink">Gross sale value</dt>
            <dd>= observed selected price × quantity</dd>
          </div>
          <div>
            <dt className="font-medium text-ink">Seller net realization</dt>
            <dd>= gross sale value − seller borne costs</dd>
          </div>
          <div>
            <dt className="font-medium text-ink">Buyer borne costs</dt>
            <dd>
              = tracked separately and excluded from seller net realization
            </dd>
          </div>
        </dl>
        <ul className="mt-4 space-y-1 text-[13px] leading-[18px] text-ink-soft">
          <li>Monetary authority is integer paise arithmetic.</li>
          <li>Percentage charges are integer basis points.</li>
          <li>
            Route engine version: {ROUTE_ENGINE_VERSION} · rounding{" "}
            {ROUTE_ROUNDING}
          </li>
          <li>
            Comparison engine version: {COMPARE_ENGINE_VERSION} · objective{" "}
            {COMPARISON_OBJECTIVE}
          </li>
          <li>
            Scenario engine version: {SCENARIO_ENGINE_VERSION} · delta rounding{" "}
            {SCENARIO_ROUNDING}
          </li>
          <li>
            Scenario break-even price policy:{" "}
            {SCENARIO_BREAK_EVEN_PRICE_POLICY}
          </li>
          <li>
            Scenario break-even freight policy:{" "}
            {SCENARIO_BREAK_EVEN_FREIGHT_POLICY}
          </li>
        </ul>
      </Panel>

      <Panel
        title="Evidence and verification"
        description="A result is considered verified only when deterministic checks pass."
        className="mb-4"
      >
        <ul className="grid grid-cols-1 gap-2 text-[13px] leading-[18px] text-ink-soft sm:grid-cols-2">
          <li>Referenced observations exist in the validated snapshot.</li>
          <li>Prices come from validated snapshot observations.</li>
          <li>Coordinates are validated location-registry records.</li>
          <li>Arithmetic invariants pass.</li>
          <li>Recommendation exists in the ranked candidates.</li>
          <li>Ranking policy matches the declared comparison policy.</li>
          <li>Provenance references exist and match validated registries.</li>
          <li>Decision Artifact ID recomputes correctly.</li>
          <li>Scenario verification passes where a scenario is returned.</li>
        </ul>
      </Panel>

      <Panel
        title="Decision Artifact identity"
        description="Content-addressed deterministic decision identity."
        className="mb-4"
      >
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
          <dt className="type-meta text-muted">Artifact version</dt>
          <dd className="text-[13px] text-ink">{DECISION_ARTIFACT_VERSION}</dd>
          <dt className="type-meta text-muted">ID algorithm</dt>
          <dd className="text-[13px] text-ink">{DECISION_ID_ALGORITHM}</dd>
          <dt className="type-meta text-muted">Objective</dt>
          <dd className="text-[13px] text-ink">{COMPARISON_OBJECTIVE}</dd>
          <dt className="type-meta text-muted">Tie breaker policy</dt>
          <dd className="break-all text-[13px] text-ink">
            {COMPARISON_TIE_BREAKER_POLICY.join(" → ")}
          </dd>
        </dl>
        <ul className="mt-4 space-y-1 text-[13px] leading-[18px] text-ink-soft">
          <li>The Decision Artifact is content addressed and SHA-256 based.</li>
          <li>It is versioned, deterministic, and uses a URL-safe id.</li>
          <li>
            Objective and tie breaker policy are identity bound, so policy changes
            produce a different id.
          </li>
          <li>
            Observed values and derived values are distinguished, and tampering
            causes verification failure.
          </li>
          <li>
            Artifact schema {DECISION_ARTIFACT_VERSION} does not silently migrate
            an older schema.
          </li>
        </ul>
      </Panel>

      <Panel
        title="Coordinates and coverage"
        description="Unresolved markets remain unresolved; no coordinates are guessed."
        className="mb-4"
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-[13px]">
            <caption className="sr-only">Coordinate coverage counts.</caption>
            <thead>
              <tr className="border-b border-border text-left">
                <th scope="col" className="type-meta py-2 pr-3 font-medium text-muted">
                  Coverage
                </th>
                <th scope="col" className="type-meta py-2 pr-3 text-right font-medium text-muted">
                  Markets
                </th>
                <th scope="col" className="type-meta py-2 pr-3 text-right font-medium text-muted">
                  Resolved
                </th>
                <th scope="col" className="type-meta py-2 pr-3 text-right font-medium text-muted">
                  Unresolved
                </th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-border">
                <th scope="row" className="py-2 pr-3 text-left font-normal text-ink">
                  Full snapshot
                </th>
                <td className="tnum py-2 pr-3 text-right text-ink">
                  {formatCount(locationRegistry.coverage.snapshotMarketCount)}
                </td>
                <td className="tnum py-2 pr-3 text-right text-ink">
                  {formatCount(locationRegistry.coverage.resolvedMarketCount)}
                </td>
                <td className="tnum py-2 pr-3 text-right text-ink">
                  {formatCount(locationRegistry.coverage.unresolvedMarketCount)}
                </td>
              </tr>
              <tr>
                <th scope="row" className="py-2 pr-3 text-left font-normal text-ink">
                  Maharashtra scope
                </th>
                <td className="tnum py-2 pr-3 text-right text-ink">
                  {formatCount(maharashtraMarkets.length)}
                </td>
                <td className="tnum py-2 pr-3 text-right text-ink">
                  {formatCount(resolvedMaharashtra.length)}
                </td>
                <td className="tnum py-2 pr-3 text-right text-ink">
                  {formatCount(unresolvedMaharashtra.length)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <p className="mt-4 text-[13px] leading-[18px] text-ink-soft">
          Scope: {locationRegistry.coverage.scope}
        </p>
        <p className="mt-2 text-[13px] leading-[18px] text-ink-soft">
          Geocoding attribution: {sourceMetadata.publisher} ·{" "}
          {sourceMetadata.geocoder} · {sourceMetadata.license}. Runtime geocoding
          is disabled.
        </p>
        <p className="mt-2 text-[12px] leading-4 text-muted">
          {sourceMetadata.note}
        </p>

        <details className="mt-4 rounded-panel border border-border bg-canvas">
          <summary className="cursor-pointer px-4 py-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action">
            Unresolved Maharashtra markets ({formatCount(unresolvedMaharashtra.length)})
          </summary>
          <ul className="border-t border-border px-4 py-3">
            {unresolvedMaharashtra.map((market) => (
              <li
                key={market.marketId}
                className="py-1 text-[12px] leading-4 text-ink-soft"
              >
                {market.canonicalMarketName} · {market.district} ·{" "}
                {market.reason}
              </li>
            ))}
          </ul>
        </details>
      </Panel>

      <Panel title="Known limitations" className="mb-4">
        <ul className="grid grid-cols-1 gap-2 text-[13px] leading-[18px] text-ink-soft sm:grid-cols-2">
          <li>The captured snapshot is not live or continuously updated.</li>
          <li>
            Price coverage is limited to the captured observation dates.
          </li>
          <li>
            Route coverage is much smaller than price-market coverage.
          </li>
          <li>Haversine distance is not road routing.</li>
          <li>
            Some commercial cost assumptions are benchmark or model rates.
          </li>
          <li>
            Lasalgaon schedule rates are reused where destination-specific costs
            are unavailable.
          </li>
          <li>
            The applied supervision model rate is separate from the statutory
            ceiling.
          </li>
          <li>
            Storage sentinel may mean storage cost is not quantified.
          </li>
          <li>There is no predictive price forecasting.</li>
          <li>There is no guaranteed future realization.</li>
          <li>
            There is no destination-specific commercial fee verification unless
            explicitly sourced.
          </li>
        </ul>
      </Panel>

      <Panel title="Provenance identifiers">
        <ul className="space-y-2 text-[12px] leading-4 text-ink-soft">
          <li className="break-all">
            <strong className="font-medium text-ink">Snapshot SHA-256:</strong>{" "}
            {snapshot.sha256}
          </li>
          <li className="break-all">
            <strong className="font-medium text-ink">Source payload SHA-256:</strong>{" "}
            {source.hash}
          </li>
          <li className="break-all">
            <strong className="font-medium text-ink">Source ID:</strong>{" "}
            {source.id}
          </li>
          <li className="break-all">
            <strong className="font-medium text-ink">Location source:</strong>{" "}
            {sourceMetadata.id} · {sourceMetadata.publisher}
          </li>
          <li className="break-all">
            <strong className="font-medium text-ink">Assumption registry:</strong>{" "}
            {assumptionRegistry.registryVersion} · {assumptions.length} entries
          </li>
        </ul>
        <p className="mt-4 text-[12px] leading-4 text-muted">
          Full methodology source payloads are not duplicated. The canonical
          methodology references remain on the linked official source pages.
        </p>
        <p className="mt-2">
          <Link href="/decision" className="text-[13px] text-action-strong hover:underline">
            Decision reports
          </Link>
        </p>
      </Panel>
    </>
  );
}