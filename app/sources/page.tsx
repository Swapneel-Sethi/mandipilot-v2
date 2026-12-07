import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { SnapshotBadge } from "@/components/shell/snapshot-badge";
import { Badge } from "@/components/ui/badge";
import { Callout } from "@/components/ui/callout";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Panel } from "@/components/ui/panel";

export const metadata: Metadata = {
  title: "Sources",
};

type SourceRow = {
  id: string;
  source: string;
  dataset: string;
  url: string;
  captured: string;
  method: string;
  usedFor: string;
  freshness: string;
};

type AssumptionRow = {
  id: string;
  assumption: string;
  value: string;
  unit: string;
  note: string;
  version: string;
};

const snapshotRows = [
  { label: "Dataset", value: "—" },
  { label: "Publisher", value: "—" },
  { label: "Source URL", value: "—" },
  { label: "Captured", value: "—" },
  { label: "Method", value: "—" },
  { label: "Snapshot hash", value: "—", mono: true },
  { label: "Freshness", value: "No snapshot loaded" },
];

const sourceRows: SourceRow[] = [];
const assumptionRows: AssumptionRow[] = [];

const sourceColumns: readonly DataTableColumn<SourceRow>[] = [
  {
    id: "source",
    header: "Source",
    rowHeader: true,
    render: (row) => row.source,
  },
  { id: "dataset", header: "Dataset", render: (row) => row.dataset },
  { id: "url", header: "URL", render: (row) => row.url },
  { id: "captured", header: "Captured", render: (row) => row.captured },
  { id: "method", header: "Method", render: (row) => row.method },
  { id: "used", header: "Used for", render: (row) => row.usedFor },
  {
    id: "freshness",
    header: "Freshness",
    render: (row) => row.freshness,
  },
];

const assumptionColumns: readonly DataTableColumn<AssumptionRow>[] = [
  {
    id: "assumption",
    header: "Assumption",
    rowHeader: true,
    render: (row) => row.assumption,
  },
  {
    id: "value",
    header: "Value",
    align: "right",
    render: (row) => row.value,
  },
  { id: "unit", header: "Unit", render: (row) => row.unit },
  { id: "note", header: "Source note", render: (row) => row.note },
  { id: "version", header: "Version", render: (row) => row.version },
];

export default function SourcesPage() {
  return (
    <>
      <PageHeader
        title="Sources"
        subtitle="Provenance, economic assumptions and methodology."
        support="Every displayed price and calculated value must trace back to a source row or a named assumption."
        badge={<SnapshotBadge state="unavailable" className="lg:hidden" />}
      />

      <Panel
        title="Current snapshot"
        action={<Badge variant="outline">Not loaded</Badge>}
        className="mb-4"
      >
        <dl className="divide-y divide-border">
          {snapshotRows.map((row) => (
            <div
              key={row.label}
              className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-6"
            >
              <dt className="text-[12px] leading-4 text-muted">{row.label}</dt>
              <dd
                className={
                  row.mono
                    ? "break-all font-mono text-[12px] leading-4 text-ink-soft"
                    : "text-[13px] leading-[18px] text-ink-soft sm:text-right"
                }
              >
                {row.value}
              </dd>
            </div>
          ))}
        </dl>
        <Callout tone="neutral" className="mt-4">
          No official dataset has been ingested yet. This page will show the
          capture timestamp, source URL and snapshot hash once ingestion runs.
        </Callout>
      </Panel>

      <Panel
        title="Source registry"
        description="Official observations, routing data and documented assumptions."
        action={<Badge variant="outline">No sources</Badge>}
        flush
        className="mb-4"
      >
        <DataTable
          caption="Source registry"
          columns={sourceColumns}
          rows={sourceRows}
          getRowKey={(row) => row.id}
          emptyTitle="No source records"
          emptyDescription="Source rows will appear after a verified market snapshot is ingested."
          minWidthClassName="min-w-[1040px]"
        />
      </Panel>

      <Panel
        title="Economic assumptions"
        description="Values used by the deterministic route calculation."
        action={<Badge variant="outline">Not loaded</Badge>}
        flush
        className="mb-4"
      >
        <DataTable
          caption="Economic assumptions"
          columns={assumptionColumns}
          rows={assumptionRows}
          getRowKey={(row) => row.id}
          emptyTitle="No assumptions registered"
          emptyDescription="Freight rates, market charges and other cost assumptions will be listed with their source notes and version."
          minWidthClassName="min-w-[900px]"
        />
      </Panel>

      <Panel title="Methodology" className="mb-4">
        <div className="max-w-[80ch] space-y-3 text-[13px] leading-[18px] text-ink-soft">
          <p>
            Gross value uses an observed modal market price and the entered
            quantity. Net realization subtracts freight, loading, market
            charges, handling, storage and shrinkage.
          </p>
          <p>
            Distances are routed or estimated, and the method is shown for every
            route. Cost assumptions remain visible and versioned rather than
            hidden inside a recommendation.
          </p>
          <p>
            The agent selects tools and explains results. It does not calculate
            authoritative figures and its narrative cannot introduce numeric
            claims. Economic values are rendered from structured evidence.
          </p>
          <p>
            If verified data is missing, MandiPilot states what is unavailable.
            It does not fill gaps with invented prices or recommendations.
          </p>
        </div>
      </Panel>

      <Panel title="Limitations">
        <Callout tone="neutral" title="No market data is currently displayed">
          Prices, mandi names, distances and cost values remain unavailable
          until a verified snapshot is present. Scenario results are
          hypothetical and are never presented as forecasts.
        </Callout>
      </Panel>
    </>
  );
}
