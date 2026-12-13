import type { Metadata } from "next";
import { Suspense } from "react";
import { MarketFilters } from "@/components/markets/market-filters";
import {
  DEFAULT_MARKET_FILTER_STATE,
  loadMarketFilterOptions,
  loadMarketObservations,
  parseMarketFilterSearchParams,
} from "@/components/markets/market-filter-model";
import { MarketTable } from "@/components/markets/market-table";
import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/ui/panel";
import { PageHeader } from "@/components/shell/page-header";
import { SnapshotStatusBadge } from "@/components/shell/snapshot-status";
import { marketRepository } from "@/lib/market/repository.ts";
import { ensureRuntimeRepository } from "@/lib/market/runtime-repository.ts";
import { connection } from "next/server";

export const metadata: Metadata = {
  title: "Markets",
};

type MarketsPageProps = {

  searchParams: Promise<{
    [key: string]: string | string[] | undefined;
  }>;
};

function formatCount(value: number): string {
  return value.toLocaleString("en-IN");
}

function FiltersFallback() {
  return (
    <section
      aria-label="Market filters"
      className="mb-4 rounded-panel border border-border bg-surface px-4 py-4 sm:px-5"
    >
      <p className="text-[13px] leading-[18px] text-muted">
        Reading filter parameters.
      </p>
    </section>
  );
}

export default async function MarketsPage({ searchParams }: MarketsPageProps) {
  // Markets renders the active verified snapshot, which a refresh can change,
  // so it is resolved per request rather than baked at build time.
  await connection();
  await ensureRuntimeRepository();

  const raw = await searchParams;
  const parsed = parseMarketFilterSearchParams(raw);
  const state = { ...DEFAULT_MARKET_FILTER_STATE, ...parsed.state };

  // Options are loaded through the shared model, which reads the repository.
  // The component never touches the data layer.
  const options = loadMarketFilterOptions(state);
  const observations = loadMarketObservations(state);

  const commodityMeta =
    state.commodityId === undefined
      ? undefined
      : marketRepository.getCommodityById(state.commodityId);

  const originMarket = state.originMarketId;
  const commodity = state.commodityId;
  const coordinateStatus =
    options.originHasValidatedCoordinates === null
      ? "No origin selected"
      : options.originHasValidatedCoordinates
        ? "Validated coordinates"
        : "No validated coordinates";

  return (
    <>
      <PageHeader
        title="Markets"
        subtitle="Explore observed mandi prices and define a comparison basis."
        support="Every option comes from the validated snapshot. Market prices are observed, never predicted."
        badge={<SnapshotStatusBadge className="lg:hidden" />}
      />

      <Suspense fallback={<FiltersFallback />}>
        <MarketFilters
          state={state}
          options={options}
          issues={parsed.issues}
          unknownParameters={parsed.unknownParameters}
          defaultState={DEFAULT_MARKET_FILTER_STATE}
        />
      </Suspense>

      <Panel
        title="Selected context"
        description="The basis a later comparison will use. Derived economics appear in the results region below."
        action={
          <Badge variant="outline">
            {formatCount(options.commoditiesTotal)} commodities in scope
          </Badge>
        }
      >
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-3">
          <div>
            <dt className="type-meta text-muted">Origin market</dt>
            <dd className="mt-0.5 text-[13px] leading-[18px] text-ink">
              {options.originMarkets.find(
                (market) => market.value === originMarket,
              )?.label ?? "Not selected"}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Coordinate status</dt>
            <dd className="mt-0.5 text-[13px] leading-[18px] text-ink">
              {coordinateStatus}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Commodity</dt>
            <dd className="mt-0.5 text-[13px] leading-[18px] text-ink">
              {options.commodities.find(
                (item) => item.value === commodity,
              )?.label ?? "Not selected"}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Quantity</dt>
            <dd className="mt-0.5 text-[13px] leading-[18px] text-ink">
              {formatCount(state.quantityKg ?? 10_000)} kg
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Hold / storage days</dt>
            <dd className="mt-0.5 text-[13px] leading-[18px] text-ink">
              {formatCount(state.holdDays ?? 0)} days
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Grade</dt>
            <dd className="mt-0.5 text-[13px] leading-[18px] text-ink">
              {state.grade ?? "Not selected"}
              {options.gradeSelectionRequired && state.grade === undefined
                ? " — required"
                : ""}
            </dd>
          </div>
        </dl>
      </Panel>

      <MarketTable
        className="mt-4"
        rows={observations.rows}
        rowsTotal={observations.rowsTotal}
        status={observations.status}
        reason={observations.reason}
        context={{
          originMarketId: state.originMarketId,
          commodityId: state.commodityId,
          quantityKg: state.quantityKg,
          holdDays: state.holdDays,
          priceField: state.priceField,
          grade: state.grade,
          observationDate: state.date,
          commodityName:
            commodityMeta === undefined
              ? undefined
              : `${commodityMeta.name}${
                  commodityMeta.variety ? ` · ${commodityMeta.variety}` : ""
                }`,
        }}
      />

      <p className="type-meta mt-4 text-muted">
        {formatCount(options.originMarketsTotal)} markets and{" "}
        {formatCount(options.commoditiesTotal)} commodities in the current
        scope. Snapshot source: {marketRepository.getSourceMetadata().dataset}.
      </p>
    </>
  );
}