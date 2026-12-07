import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { SnapshotBadge } from "@/components/shell/snapshot-badge";
import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Panel } from "@/components/ui/panel";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";

export const metadata: Metadata = {
  title: "Markets",
};

type MarketRow = {
  id: string;
  mandi: string;
  commodity: string;
  modalPrice: string;
  date: string;
  distance: string;
  netRealization: string;
  evidence: string;
};

const rows: MarketRow[] = [];

const columns: readonly DataTableColumn<MarketRow>[] = [
  {
    id: "mandi",
    header: "Mandi",
    rowHeader: true,
    render: (row) => row.mandi,
  },
  {
    id: "commodity",
    header: "Commodity",
    render: (row) => row.commodity,
  },
  {
    id: "modal-price",
    header: "Modal price",
    align: "right",
    render: (row) => row.modalPrice,
  },
  {
    id: "date",
    header: "Date",
    align: "right",
    render: (row) => row.date,
  },
  {
    id: "distance",
    header: "Distance",
    align: "right",
    render: (row) => row.distance,
  },
  {
    id: "net",
    header: "Net realization",
    align: "right",
    render: (row) => row.netRealization,
  },
  {
    id: "evidence",
    header: "Evidence",
    render: (row) => row.evidence,
  },
  {
    id: "action",
    header: "Action",
    align: "right",
    render: (row) => (
      <span className="font-medium text-action-strong" data-market={row.id}>
        Analyze
      </span>
    ),
  },
];

function MarketFilters() {
  return (
    <section
      aria-label="Market filters"
      className="mb-4 rounded-panel border border-border bg-surface px-5 py-4"
    >
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Select
          id="market-commodity"
          label="Commodity"
          options={[]}
          placeholder="No snapshot loaded"
          disabled
          defaultValue=""
        />
        <Select
          id="market-state"
          label="State"
          options={[]}
          placeholder="No snapshot loaded"
          disabled
          defaultValue=""
        />
        <Select
          id="market-origin"
          label="Origin"
          options={[]}
          placeholder="No snapshot loaded"
          disabled
          defaultValue=""
        />
        <Select
          id="market-distance"
          label="Max distance"
          options={[]}
          placeholder="No snapshot loaded"
          disabled
          defaultValue=""
        />
        <div className="flex items-end">
          <Button variant="ghost" size="sm" disabled>
            Reset filters
          </Button>
        </div>
      </div>
    </section>
  );
}

function CompareBar() {
  return (
    <section
      aria-label="Market comparison"
      className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-panel border border-border bg-surface px-5 py-3"
    >
      <p aria-live="polite" className="text-[13px] leading-[18px] text-muted">
        <span className="tnum text-ink">0</span> markets selected · Select at
        least two to compare.
      </p>
      <div className="flex items-center gap-2">
        <Button variant="secondary" size="sm" disabled>
          Clear
        </Button>
        <Button size="sm" disabled>
          Compare
        </Button>
      </div>
    </section>
  );
}

export default function MarketsPage() {
  return (
    <>
      <PageHeader
        title="Markets"
        subtitle="Observed modal prices and indicative net realization."
        support="Market rows appear only from a verified snapshot with named provenance."
        badge={<SnapshotBadge state="unavailable" className="lg:hidden" />}
      />

      <MarketFilters />
      <CompareBar />

      <Panel
        title="Market prices"
        description="Distance and net realization require an origin and quantity basis."
        action={<Badge variant="outline">No snapshot</Badge>}
        flush
      >
        <DataTable
          caption="Market prices"
          columns={columns}
          rows={rows}
          getRowKey={(row) => row.id}
          emptyTitle="No market rows"
          emptyDescription="A verified market snapshot is required before observed prices or net realization can be displayed."
          stickyFirstColumn
          minWidthClassName="min-w-[1040px]"
        />
      </Panel>
    </>
  );
}
