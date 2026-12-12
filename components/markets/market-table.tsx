"use client";

import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { CompareBar } from "@/components/markets/compare-bar";
import { cn } from "@/lib/cn";
import {
  MARKET_TABLE_PAGE_SIZE,
  type MarketObservationRow,
  type MarketSortField,
  buildCompareRequestBody,
  buildCompareSelection,
  sortMarketObservationRows,
  toCompareSelection,
} from "./market-filter-model.ts";

type MarketTableProps = {
  rows: MarketObservationRow[];
  rowsTotal: number;
  status: "available" | "empty" | "unavailable";
  reason: string | null;
  /** Decision context needed to build a canonical compare request. */
  context: {
    originMarketId?: string;
    commodityId?: string;
    quantityKg?: number;
    holdDays?: number;
    priceField?: "modal" | "min" | "max";
    grade?: string;
    observationDate?: string;
    commodityName?: string;
  };
  className?: string;
};

const SORT_COLUMNS: Array<{
  field: MarketSortField;
  label: string;
  numeric?: boolean;
}> = [
  { field: "marketName", label: "Market" },
  { field: "district", label: "District" },
  { field: "state", label: "State" },
  { field: "grade", label: "Grade" },
  { field: "observationDate", label: "Observation date", numeric: true },
  { field: "minPricePaisePerQtl", label: "Min", numeric: true },
  { field: "modalPricePaisePerQtl", label: "Modal", numeric: true },
  { field: "maxPricePaisePerQtl", label: "Max", numeric: true },
];

function formatPaise(value: number): string {
  return value.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatCount(value: number): string {
  return value.toLocaleString("en-IN");
}

/** Identity of a selectable row. Never a market name alone. */
function selectionKey(row: MarketObservationRow): string {
  return `${row.marketId}\u0000${row.commodityId}\u0000${row.grade}\u0000${row.observationDate}\u0000${row.observationId}`;
}

export function MarketTable({
  rows,
  rowsTotal,
  status,
  reason,
  context,
  className,
}: MarketTableProps) {
  const [sortField, setSortField] = useState<MarketSortField>(
    "marketName",
  );
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(0);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);

  const sorted = useMemo(
    () => sortMarketObservationRows(rows, sortField, sortDirection),
    [rows, sortField, sortDirection],
  );

  const pageCount = Math.max(
    1,
    Math.ceil(sorted.length / MARKET_TABLE_PAGE_SIZE),
  );
  const safePage = Math.min(page, pageCount - 1);
  const visible = sorted.slice(
    safePage * MARKET_TABLE_PAGE_SIZE,
    safePage * MARKET_TABLE_PAGE_SIZE + MARKET_TABLE_PAGE_SIZE,
  );

  const selected = useMemo(
    () =>
      selectedKeys
        .map((key) => sorted.find((row) => selectionKey(row) === key))
        .filter((row): row is MarketObservationRow => row !== undefined)
        .map(toCompareSelection),
    [selectedKeys, sorted],
  );

  const selectionResult = useMemo(
    () =>
      buildCompareSelection(
        {
          originMarketId: context.originMarketId,
          commodityId: context.commodityId,
          quantityKg: context.quantityKg,
          holdDays: context.holdDays,
          priceField: context.priceField,
          filterGrade: context.grade,
        },
        selected.filter((row) =>
          rows.some((candidate) => candidate.observationId === row.observationId),
        ),
      ),
    [context, selected, rows],
  );

  // Selections that no longer match the current filter state are dropped, never
  // silently carried into a comparison.
  const liveKeys = useMemo(
    () => new Set(rows.map(selectionKey)),
    [rows],
  );
  const stale = selectedKeys.some((key) => !liveKeys.has(key));

  function toggleSort(field: MarketSortField) {
    if (field === sortField) {
      setSortDirection((current) => (current === "asc" ? "desc" : "asc"));
      return;
    }
    setSortField(field);
    setSortDirection("asc");
  }

  function toggleRow(row: MarketObservationRow) {
    const key = selectionKey(row);
    setSelectedKeys((current) =>
      current.includes(key)
        ? current.filter((item) => item !== key)
        : [...current, key],
    );
  }

  function clearSelection() {
    setSelectedKeys([]);
  }

  function resetAll() {
    setSelectedKeys([]);
    setPage(0);
    setSortField("marketName");
    setSortDirection("asc");
  }

  if (status !== "available") {
    return (
      <section
        aria-label="Market prices"
        className={cn(
          "rounded-panel border border-border bg-surface px-5 py-4",
          className,
        )}
      >
        <p role="status" className="text-[13px] leading-[18px] text-muted">
          {status === "empty"
            ? "No validated observations match these filters"
            : "Validated observations are unavailable"}
        </p>
        {reason ? (
          <p className="mt-2 text-[12px] leading-4 text-muted">{reason}</p>
        ) : null}
        <p className="mt-2 text-[12px] leading-4 text-muted">
          No price is substituted, so nothing here can be mistaken for an
          observed value.
        </p>
      </section>
    );
  }

  const requestBody = buildCompareRequestBody(
    {
      originMarketId: context.originMarketId ?? "",
      commodityId: context.commodityId ?? "",
      quantityKg: context.quantityKg ?? 0,
      holdDays: context.holdDays,
      priceField: context.priceField ?? "modal",
      observationDate: context.observationDate,
      // Exactly one canonical grade, or none is sent at all.
      grade: selectionResult.resolvedGrade ?? undefined,
    },
    selectionResult.status === "ready" ? selected : [],
  );

  return (
    <>
      <section
        aria-label="Market prices"
        className={cn(
          "rounded-panel border border-border bg-surface",
          className,
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
          <div>
            <h2 className="type-section text-ink">Market prices</h2>
            <p className="mt-0.5 text-[12px] leading-4 text-muted">
              Observed snapshot prices only. Route economics require an explicit
              comparison.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="outline">
              Showing {formatCount(visible.length)} of{" "}
              {formatCount(sorted.length)} observations
            </Badge>
            {rowsTotal > sorted.length ? (
              <Badge variant="neutral">
                {formatCount(rowsTotal - sorted.length)} filtered out
              </Badge>
            ) : null}
          </div>
        </div>

        <div className="overflow-x-auto px-4 sm:px-5">
          <table className="w-full min-w-[980px] border-collapse text-[13px]">
            <caption className="sr-only">
              Observed mandi prices by market, commodity, grade, and observation
              date. Selection is identified by observation id, market id,
              commodity id, grade, and date.
            </caption>
            <thead>
              <tr className="border-b border-border text-left">
                <th scope="col" className="w-8 py-2 pr-2">
                  <span className="sr-only">Select for comparison</span>
                </th>
                <th scope="col" className="type-meta py-2 pr-3 font-medium text-muted">
                  Market
                </th>
                <th scope="col" className="type-meta py-2 pr-3 font-medium text-muted">
                  District
                </th>
                <th scope="col" className="type-meta py-2 pr-3 font-medium text-muted">
                  State
                </th>
                <th scope="col" className="type-meta py-2 pr-3 font-medium text-muted">
                  Commodity
                </th>
                <th scope="col" className="type-meta py-2 pr-3 font-medium text-muted">
                  Variety
                </th>
                <th scope="col" className="type-meta py-2 pr-3 font-medium text-muted">
                  Grade
                </th>
                <th scope="col" className="type-meta py-2 pr-3 font-medium text-muted">
                  Observation date
                </th>
                <th
                  scope="col"
                  className="type-meta py-2 pr-3 text-right font-medium text-muted"
                >
                  Min
                </th>
                <th
                  scope="col"
                  className="type-meta py-2 pr-3 text-right font-medium text-muted"
                >
                  Modal
                </th>
                <th
                  scope="col"
                  className="type-meta py-2 pr-3 text-right font-medium text-muted"
                >
                  Max
                </th>
                <th scope="col" className="type-meta py-2 font-medium text-muted">
                  Source
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => {
                const key = selectionKey(row);
                const isSelected = selectedKeys.includes(key);
                const coordinateReason = row.hasValidatedCoordinates
                  ? ""
                  : " has no validated coordinates and cannot be selected as a comparison destination";
                const label = `${row.marketName}, ${row.marketId}, ${row.commodityName}, ${row.commodityId}, grade ${row.grade}, ${row.observationDate}${coordinateReason}`;

                return (
                  <tr
                    key={key}
                    aria-selected={isSelected ? true : undefined}
                    className={cn(
                      "border-b border-border last:border-b-0",
                      isSelected && "bg-action-tint",
                    )}
                  >
                    <td className="py-2 pr-2">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        disabled={!row.hasValidatedCoordinates}
                        aria-label={label}
                        aria-describedby={
                          row.hasValidatedCoordinates
                            ? undefined
                            : `${key}-blocked`
                        }
                        onChange={() => toggleRow(row)}
                        className="h-4 w-4 shrink-0 rounded-control border-border text-action focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action disabled:cursor-not-allowed disabled:bg-subtle-surface"
                      />
                      {row.hasValidatedCoordinates ? null : (
                        <span id={`${key}-blocked`} className="sr-only">
                          No validated coordinates
                        </span>
                      )}
                    </td>
                    <td className="py-2 pr-3 text-ink">
                      {row.marketName}
                      {!row.hasValidatedCoordinates ? (
                        <span className="ml-2 align-middle">
                          <Badge variant="neutral">
                            No validated coordinates
                          </Badge>
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3 text-muted">{row.district}</td>
                    <td className="py-2 pr-3 text-muted">{row.state}</td>
                    <td className="py-2 pr-3 text-ink">{row.commodityName}</td>
                    <td className="py-2 pr-3 text-muted">
                      {row.commodityVariety ?? "—"}
                    </td>
                    <td className="py-2 pr-3 text-ink-soft">{row.grade}</td>
                    <td className="tnum py-2 pr-3 text-muted">
                      {row.observationDate}
                    </td>
                    <td className="tnum py-2 pr-3 text-right text-ink">
                      {formatPaise(row.minPaisePerQtl)}
                    </td>
                    <td className="tnum py-2 pr-3 text-right font-medium text-ink">
                      {formatPaise(row.modalPaisePerQtl)}
                    </td>
                    <td className="tnum py-2 pr-3 text-right text-ink">
                      {formatPaise(row.maxPaisePerQtl)}
                    </td>
                    <td className="py-2 text-muted">
                      <span className="block">{row.sourceId}</span>
                      <details className="mt-0.5">
                        <summary className="cursor-pointer list-none text-[12px] leading-4 text-action-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action">
                          Provenance
                        </summary>
                        <dl className="mt-1 grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)] gap-x-2 gap-y-0.5">
                          <dt className="type-meta text-muted">Observation id</dt>
                          <dd className="break-all font-mono text-[11px] text-ink">
                            {row.observationId}
                          </dd>
                          <dt className="type-meta text-muted">Market id</dt>
                          <dd className="break-all font-mono text-[11px] text-ink">
                            {row.marketId}
                          </dd>
                          <dt className="type-meta text-muted">Commodity id</dt>
                          <dd className="break-all font-mono text-[11px] text-ink">
                            {row.commodityId}
                          </dd>
                          <dt className="type-meta text-muted">Source id</dt>
                          <dd className="break-all font-mono text-[11px] text-ink">
                            {row.sourceId}
                          </dd>
                          <dt className="type-meta text-muted">Unit</dt>
                          <dd className="text-[11px] text-ink">₹/quintal</dd>
                        </dl>
                      </details>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2">
            {SORT_COLUMNS.map((column) => (
              <button
                key={column.field}
                type="button"
                onClick={() => toggleSort(column.field)}
                aria-pressed={sortField === column.field}
                className={cn(
                  "rounded-control px-2 py-1 text-[12px] leading-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action",
                  sortField === column.field
                    ? "border border-action bg-action-tint text-action-strong"
                    : "border border-transparent text-muted hover:bg-subtle-surface",
                )}
              >
                {column.label}
                {sortField === column.field
                  ? sortDirection === "asc"
                    ? " ↑"
                    : " ↓"
                  : ""}
              </button>
            ))}
          </div>

          {pageCount > 1 ? (
            <div className="flex items-center gap-2">
              <span className="type-meta text-muted">
                Page {safePage + 1} of {pageCount}
              </span>
              <button
                type="button"
                disabled={safePage === 0}
                onClick={() => setPage(safePage - 1)}
                className="rounded-control border border-border bg-surface px-2 py-1 text-[12px] leading-4 text-ink-soft hover:bg-subtle-surface disabled:text-disabled-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={safePage >= pageCount - 1}
                onClick={() => setPage(safePage + 1)}
                className="rounded-control border border-border bg-surface px-2 py-1 text-[12px] leading-4 text-ink-soft hover:bg-subtle-surface disabled:text-disabled-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action"
              >
                Next
              </button>
            </div>
          ) : null}
        </div>

        {stale ? (
          <p
            role="alert"
            className="border-t border-border px-4 py-2 text-[12px] leading-4 text-muted sm:px-5"
          >
            Some selected rows no longer match the current filters. They are
            excluded from the comparison until the filters change again.
          </p>
        ) : null}
      </section>

      <CompareBar
        status={selectionResult.status}
        reason={selectionResult.reason}
        selections={selected}
        originMarketId={context.originMarketId}
        commodityId={context.commodityId}
        commodityName={context.commodityName}
        quantityKg={context.quantityKg}
        holdDays={context.holdDays}
        priceField={context.priceField}
        grade={selectionResult.resolvedGrade ?? context.grade}
        ambiguousGrades={selectionResult.ambiguousGrades}
        ineligibleMarketIds={selectionResult.ineligibleMarketIds}
        onClear={clearSelection}
        onReset={resetAll}
        compareRequest={requestBody}
      />
    </>
  );
}