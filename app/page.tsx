import { Suspense } from "react";
import type { Metadata } from "next";
import { OverviewNarrative } from "@/components/overview/overview-narrative";
import { BasisBar } from "@/components/overview/basis-bar";
import { KpiStrip } from "@/components/overview/kpi-strip";
import { OpportunityTable } from "@/components/overview/opportunity-table";
import {
  loadOverviewKpis,
  loadOverviewOpportunities,
} from "@/components/overview/overview-data";
import { PageHeader } from "@/components/shell/page-header";
import { SnapshotStatusBadge } from "@/components/shell/snapshot-status";
import { economicsContext, withEconomicsContext } from "@/lib/economics/context.ts";
import { ensureRuntimeRepository } from "@/lib/market/runtime-repository.ts";
import { connection } from "next/server";

export const metadata: Metadata = {
  title: { absolute: "Overview · MandiPilot v2" },
};

export default async function OverviewPage() {
  // The overview renders the active verified snapshot, which a refresh can
  // change, so it is resolved per request rather than baked at build time.
  await connection();
  const repository = await ensureRuntimeRepository();
  return withEconomicsContext(repository, renderOverview);
}

async function renderOverview() {
  const { repository: marketRepository, locationByMarketId } = economicsContext();
  // Server-side data boundary: the repository is read here and only
  // serialisable validated objects are passed to the presentational
  // components. No client component touches the snapshot file.
  const kpiResult = loadOverviewKpis();
  const opportunities = await loadOverviewOpportunities();
  const metadata = marketRepository.getSnapshotMetadata();
  const source = marketRepository.getSourceMetadata();
  const markets = marketRepository.listMarkets();

  // Geographic coverage is computed from the validated location registry, so the
  // overview reports the real numbers instead of a hand-written claim.
  const resolvedMarketIds = new Set(locationByMarketId.keys());
  const maharashtraMarkets = markets.filter(
    (market) => market.state === "Maharashtra",
  );
  const maharashtraResolved = maharashtraMarkets.filter((market) =>
    resolvedMarketIds.has(market.id),
  ).length;

  const kpiItems =
    kpiResult.status === "available"
      ? [
          {
            label: "Price observations",
            value: kpiResult.kpis.priceObservations.toLocaleString("en-IN"),
            provenance: "Validated snapshot rows; check source method",
          },
          {
            label: "Markets covered",
            value: kpiResult.kpis.marketsCovered.toLocaleString("en-IN"),
            provenance: "Snapshot market registry",
          },
          {
            label: "Commodities covered",
            value: kpiResult.kpis.commoditiesCovered.toLocaleString("en-IN"),
            provenance: "Snapshot commodity registry",
          },
          {
            label: "Observed grades",
            value: kpiResult.kpis.observedGrades.toLocaleString("en-IN"),
            provenance: "Distinct grades in observations",
          },
          {
            label: "Latest observation date",
            value: kpiResult.kpis.latestObservationDate ?? "Not available",
            provenance: "Newest observation date in snapshot",
          },
        ]
      : [
          {
            label: "Snapshot metrics",
            value: "Not available",
            provenance: kpiResult.reason,
          },
        ];

  return (
    <>
      <PageHeader
        title="MandiPilot"
        subtitle="Agricultural commerce intelligence"
        support="Compare market routes on net realization, not headline price."
        badge={<Suspense fallback={null}><SnapshotStatusBadge className="lg:hidden" /></Suspense>}
      />

      <OverviewNarrative
        snapshot={{
          capturedAt: metadata.capturedAt,
          sourceUpdatedAt: source.publishedOrUpdatedAt,
          rowCount: metadata.rowCount,
          marketCount: metadata.marketCount,
          commodityCount: metadata.commodityCount,
          sha256: metadata.sha256,
          sourceTitle: source.dataset,
          publisher: source.publisher,
          sourceUrl: source.url,
          latestObservationDate:
            kpiResult.status === "available"
              ? kpiResult.kpis.latestObservationDate
              : null,
        }}
        coordinateCoverage={{
          resolved: resolvedMarketIds.size,
          maharashtraResolved,
          maharashtraTotal: maharashtraMarkets.length,
        }}
      />

      <div className="mt-4">
        <KpiStrip items={kpiItems} />
      </div>

      <p className="mt-6 text-sm text-muted">The sample below uses the older verified baseline, not the 12-cost seller-pays scenario. For the current 12-cost net, use Compare markets.</p>
      <BasisBar
        data={opportunities}
        snapshotDate={
          kpiResult.status === "available"
            ? kpiResult.kpis.latestObservationDate
            : null
        }
      />

      <div className="mt-6">
        <OpportunityTable data={opportunities} />
      </div>
    </>
  );
}
