import type { Metadata } from "next";
import { ExampleCommands } from "@/components/overview/example-commands";
import { BasisBar } from "@/components/overview/basis-bar";
import { KpiStrip } from "@/components/overview/kpi-strip";
import { OpportunityTable } from "@/components/overview/opportunity-table";
import {
  OVERVIEW_DEFAULT_COMMODITY_ID,
  loadOverviewKpis,
  loadOverviewOpportunities,
  loadOverviewPriceSpread,
} from "@/components/overview/overview-data";
import { PriceSpreadPanel } from "@/components/overview/price-spread-panel";
import { SnapshotContext } from "@/components/overview/snapshot-context";
import { PageHeader } from "@/components/shell/page-header";
import { SnapshotStatusBadge } from "@/components/shell/snapshot-status";
import { marketRepository } from "@/lib/market/repository.ts";
import { ensureRuntimeRepository } from "@/lib/market/runtime-repository.ts";
import { connection } from "next/server";

export const metadata: Metadata = {
  title: { absolute: "Overview · MandiPilot v2" },
};

export default async function OverviewPage() {
  // The overview renders the active verified snapshot, which a refresh can
  // change, so it is resolved per request rather than baked at build time.
  await connection();
  await ensureRuntimeRepository();


  // Server-side data boundary: the repository is read here and only
  // serialisable validated objects are passed to the presentational
  // components. No client component touches the snapshot file.
  const kpiResult = loadOverviewKpis();
  const priceData = loadOverviewPriceSpread(OVERVIEW_DEFAULT_COMMODITY_ID);
  const opportunities = loadOverviewOpportunities();
  const commodity = marketRepository.getCommodityById(
    OVERVIEW_DEFAULT_COMMODITY_ID,
  );
  const metadata = marketRepository.getSnapshotMetadata();
  const commodityLabel = `${commodity.name}${
    commodity.variety ? ` · ${commodity.variety}` : ""
  }`;

  const kpiItems =
    kpiResult.status === "available"
      ? [
          {
            label: "Price observations",
            value: kpiResult.kpis.priceObservations.toLocaleString("en-IN"),
            provenance: "Validated official snapshot rows",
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
        badge={<SnapshotStatusBadge className="lg:hidden" />}
      />

      <BasisBar
        data={opportunities}
        snapshotDate={
          kpiResult.status === "available"
            ? kpiResult.kpis.latestObservationDate
            : null
        }
      />
      <KpiStrip items={kpiItems} />

      <div className="grid gap-4 min-[1200px]:grid-cols-12">
        <div className="min-[1200px]:col-span-8">
          <PriceSpreadPanel data={priceData} commodityLabel={commodityLabel} />
        </div>
        <div className="min-[1200px]:col-span-4">
          <SnapshotContext
            data={opportunities}
            capturedAt={metadata.capturedAt}
            sourceUpdatedAt={metadata.sourceUpdatedAt}
            snapshotDate={
              kpiResult.status === "available"
                ? kpiResult.kpis.latestObservationDate
                : null
            }
          />
        </div>
      </div>

      <div className="mt-6">
        <OpportunityTable data={opportunities} />
      </div>

      <ExampleCommands />
    </>
  );
}