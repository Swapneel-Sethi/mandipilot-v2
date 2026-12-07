import type { Metadata } from "next";
import { ExampleCommands } from "@/components/overview/example-commands";
import { BasisBar } from "@/components/overview/basis-bar";
import { KpiStrip } from "@/components/overview/kpi-strip";
import { OpportunityTable } from "@/components/overview/opportunity-table";
import { PriceSpreadPanel } from "@/components/overview/price-spread-panel";
import { SnapshotContext } from "@/components/overview/snapshot-context";
import { PageHeader } from "@/components/shell/page-header";
import { SnapshotBadge } from "@/components/shell/snapshot-badge";

export const metadata: Metadata = {
  title: { absolute: "Overview · MandiPilot v2" },
};

export default function OverviewPage() {
  return (
    <>
      <PageHeader
        title="MandiPilot"
        subtitle="Agricultural commerce intelligence"
        support="Compare market routes on net realization, not headline price."
        badge={<SnapshotBadge state="unavailable" className="lg:hidden" />}
      />

      <BasisBar />
      <KpiStrip />

      <div className="grid gap-4 min-[1200px]:grid-cols-12">
        <div className="min-[1200px]:col-span-8">
          <PriceSpreadPanel />
        </div>
        <div className="min-[1200px]:col-span-4">
          <SnapshotContext />
        </div>
      </div>

      <div className="mt-6">
        <OpportunityTable />
      </div>

      <ExampleCommands />
    </>
  );
}
