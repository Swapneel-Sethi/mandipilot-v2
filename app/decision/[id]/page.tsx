import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ScenarioLabPlaceholder } from "@/components/decision/scenario-lab-placeholder";
import { PageHeader } from "@/components/shell/page-header";
import { SnapshotBadge } from "@/components/shell/snapshot-badge";
import { ArrowRightIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = {
  title: "Decision report",
};

type DecisionPageProps = {
  params: Promise<{ id: string }>;
};

type RouteRow = {
  id: string;
  rank: string;
  market: string;
  price: string;
  distance: string;
  freight: string;
  fees: string;
  handling: string;
  storage: string;
  shrinkage: string;
  totalCost: string;
  net: string;
};

const routeRows: RouteRow[] = [];

const routeColumns: readonly DataTableColumn<RouteRow>[] = [
  {
    id: "rank",
    header: "Rank",
    align: "right",
    render: (row) => row.rank,
  },
  {
    id: "market",
    header: "Market",
    rowHeader: true,
    render: (row) => row.market,
  },
  { id: "price", header: "Price", align: "right", render: (row) => row.price },
  {
    id: "distance",
    header: "Distance",
    align: "right",
    render: (row) => row.distance,
  },
  {
    id: "freight",
    header: "Freight",
    align: "right",
    render: (row) => row.freight,
  },
  { id: "fees", header: "Fees", align: "right", render: (row) => row.fees },
  {
    id: "handling",
    header: "Handling",
    align: "right",
    render: (row) => row.handling,
  },
  {
    id: "storage",
    header: "Storage",
    align: "right",
    render: (row) => row.storage,
  },
  {
    id: "shrinkage",
    header: "Shrinkage",
    align: "right",
    render: (row) => row.shrinkage,
  },
  {
    id: "total-cost",
    header: "Total cost",
    align: "right",
    render: (row) => row.totalCost,
  },
  {
    id: "net",
    header: "Net realization",
    align: "right",
    render: (row) => row.net,
  },
];

const metricLabels = [
  "Net realization",
  "Net value",
  "Gross value",
  "Total costs",
  "Distance",
];

const assumptionRows = [
  { label: "Freight rate", value: "—" },
  { label: "Commission", value: "—" },
  { label: "Mandi fee", value: "—" },
  { label: "Handling", value: "—" },
  { label: "Storage", value: "—" },
  { label: "Shrinkage", value: "—" },
  { label: "Version", value: "—" },
];

const provenanceRows = [
  { label: "Source", value: "—" },
  { label: "Dataset", value: "—" },
  { label: "Captured", value: "—" },
  { label: "Method", value: "—" },
  { label: "Snapshot hash", value: "—", mono: true },
];

function DecisionSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading decision report">
      <PageHeader
        title="Decision report"
        subtitle="Route economics, evidence and what-if scenario."
      />
      <Panel title="Recommendation" className="mb-4">
        <Skeleton lines={4} />
      </Panel>
      <Panel title="Route comparison" flush className="mb-4">
        <div className="space-y-3 p-5">
          <Skeleton lines={5} />
        </div>
      </Panel>
      <div className="grid gap-4 min-[1200px]:grid-cols-12">
        <div className="min-[1200px]:col-span-8">
          <Panel title="Cost composition">
            <Skeleton lines={5} />
          </Panel>
        </div>
        <div className="min-[1200px]:col-span-4">
          <Panel title="Assumptions used">
            <Skeleton lines={5} />
          </Panel>
        </div>
      </div>
    </div>
  );
}

async function DecisionContent({ params }: DecisionPageProps) {
  const { id } = await params;

  return (
    <>
      <PageHeader
        title="Decision report"
        subtitle="Route economics, evidence and what-if scenario."
        support="Every displayed figure is rendered from structured evidence. The agent narrative never supplies numbers."
        meta={
          <span>
            Decision ID{" "}
            <span className="break-all font-mono text-ink-soft">{id}</span>
          </span>
        }
        badge={<SnapshotBadge state="unavailable" className="lg:hidden" />}
      />

      <Panel
        title="Recommendation"
        action={<Badge variant="outline">Unavailable</Badge>}
        className="mb-4"
      >
        <EmptyState
          title="No recommendation is available"
          description="A decision report requires a verified market snapshot and a completed route comparison. MandiPilot will not invent a market or a price."
        />
        <dl
          aria-label="Recommendation metrics unavailable"
          className="mt-2 grid grid-cols-2 gap-4 border-t border-border pt-4 sm:grid-cols-5"
        >
          {metricLabels.map((label) => (
            <div key={label}>
              <dt className="text-[12px] leading-4 text-muted">{label}</dt>
              <dd className="type-metric mt-1 text-ink">—</dd>
            </div>
          ))}
        </dl>
      </Panel>

      <Panel
        title="Route comparison"
        description="All candidate routes ranked by net realization after costs."
        action={<Badge variant="outline">No routes</Badge>}
        flush
        className="mb-4"
      >
        <DataTable
          caption="Route comparison"
          columns={routeColumns}
          rows={routeRows}
          getRowKey={(row) => row.id}
          emptyTitle="No routes calculated"
          emptyDescription="Freight, market charges, handling, storage, shrinkage and net realization appear after a verified basis is calculated."
          stickyFirstColumn
          minWidthClassName="min-w-[1180px]"
        />
      </Panel>

      <div className="mb-4 grid gap-4 min-[1200px]:grid-cols-12">
        <div className="min-[1200px]:col-span-8">
          <Panel
            title="Cost composition"
            description="Grouped costs by route, not a decorative chart."
            action={<Badge variant="outline">No data</Badge>}
            className="h-full"
            bodyClassName="flex min-h-[200px] flex-col justify-center"
          >
            <EmptyState
              title="Cost breakdown unavailable"
              description="A verified price and route basis are required before cost groups can be rendered."
            />
          </Panel>
        </div>
        <div className="min-[1200px]:col-span-4">
          <Panel
            title="Assumptions used"
            action={<Badge variant="outline">Not loaded</Badge>}
            className="h-full"
          >
            <dl className="divide-y divide-border">
              {assumptionRows.map((row) => (
                <div
                  key={row.label}
                  className="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0"
                >
                  <dt className="text-[12px] leading-4 text-muted">
                    {row.label}
                  </dt>
                  <dd className="tnum text-[13px] leading-[18px] text-ink-soft">
                    {row.value}
                  </dd>
                </div>
              ))}
            </dl>
            <Link
              href="/sources"
              className="mt-4 inline-flex text-[13px] font-medium leading-5 text-action-strong hover:underline"
            >
              Review assumptions
            </Link>
          </Panel>
        </div>
      </div>

      <ScenarioLabPlaceholder />

      <Panel
        title="Provenance"
        action={
          <Link
            href="/sources"
            className="inline-flex items-center gap-1 text-[13px] font-medium leading-5 text-action-strong hover:underline"
          >
            Sources
            <ArrowRightIcon className="h-4 w-4" />
          </Link>
        }
        className="mb-4"
      >
        <p className="mb-3 text-[13px] leading-[18px] text-muted">
          No evidence is attached. Source rows, capture time and snapshot hash
          appear after a verified decision is created.
        </p>
        <dl className="divide-y divide-border">
          {provenanceRows.map((row) => (
            <div
              key={row.label}
              className="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0"
            >
              <dt className="text-[12px] leading-4 text-muted">{row.label}</dt>
              <dd
                className={
                  row.mono
                    ? "break-all font-mono text-[12px] leading-4 text-ink-soft"
                    : "text-[13px] leading-[18px] text-ink-soft"
                }
              >
                {row.value}
              </dd>
            </div>
          ))}
        </dl>
      </Panel>

      <details className="rounded-panel border border-border bg-surface">
        <summary className="cursor-pointer px-5 py-4">
          <span className="type-section text-ink">Agent activity</span>
          <span className="type-meta ml-2 text-muted">
            No actions recorded
          </span>
        </summary>
        <div className="border-t border-border px-5 py-4">
          <EmptyState
            compact
            title="No decision trace"
            description="Observable tool calls and evidence checks appear here after a run. Private model reasoning is never shown."
          />
        </div>
      </details>

      <p className="mt-4 text-[12px] leading-4 text-muted">
        All figures are withheld until structured evidence is available. The
        agent explains results; it does not create them.
      </p>
    </>
  );
}

export default function DecisionPage({ params }: DecisionPageProps) {
  return (
    <Suspense fallback={<DecisionSkeleton />}>
      <DecisionContent params={params} />
    </Suspense>
  );
}
