import { Badge } from "@/components/ui/badge";
import {
  DataTable,
  type DataTableColumn,
} from "@/components/ui/data-table";
import { Panel } from "@/components/ui/panel";

type OpportunityRow = {
  id: string;
  market: string;
  commodity: string;
  headlinePrice: string;
  estimatedNet: string;
  distance: string;
  evidence: string;
};

const rows: OpportunityRow[] = [];

const columns: readonly DataTableColumn<OpportunityRow>[] = [
  {
    id: "market",
    header: "Market",
    rowHeader: true,
    render: (row) => row.market,
  },
  {
    id: "commodity",
    header: "Commodity",
    render: (row) => row.commodity,
  },
  {
    id: "headline",
    header: "Headline price",
    align: "right",
    render: (row) => row.headlinePrice,
  },
  {
    id: "net",
    header: "Est. net realization",
    align: "right",
    render: (row) => row.estimatedNet,
  },
  {
    id: "distance",
    header: "Distance",
    align: "right",
    render: (row) => row.distance,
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

export function OpportunityTable() {
  return (
    <Panel
      title="Opportunity table"
      description="Indicative net realization by market for the selected route basis."
      action={<Badge variant="outline">No rows</Badge>}
      flush
      className="mb-6"
    >
      <DataTable
        caption="Opportunity table"
        columns={columns}
        rows={rows}
        getRowKey={(row) => row.id}
        emptyTitle="No opportunity rows"
        emptyDescription="A verified market snapshot is required before MandiPilot can calculate net realization."
        stickyFirstColumn
        minWidthClassName="min-w-[1000px]"
      />
    </Panel>
  );
}
