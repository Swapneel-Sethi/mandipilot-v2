import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/ui/panel";
import type { OverviewPriceSpread } from "@/components/overview/overview-data.ts";

type PriceSpreadPanelProps = {
  data: OverviewPriceSpread;
  commodityLabel: string;
  className?: string;
};

function formatPaiseAsRupees(paisePerQuintal: number): string {
  // Integer paise rendered as rupees with two decimals. The authoritative
  // unit is paise; this is a display conversion only.
  return (paisePerQuintal / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatCount(value: number): string {
  return value.toLocaleString("en-IN");
}

export function PriceSpreadPanel({
  data,
  commodityLabel,
  className,
}: PriceSpreadPanelProps) {
  if (data.status === "unavailable") {
    return (
      <Panel
        title="Observed price spread"
        description="Observed snapshot prices per quintal. No forecast or prediction."
        action={<Badge variant="danger">Data unavailable</Badge>}
        className={className}
      >
        <p role="status" className="text-[13px] leading-[18px] text-muted">
          No validated observation available. The snapshot could not be read
          through the repository.
        </p>
        {data.reason ? (
          <p className="mt-2 text-[12px] leading-4 text-muted">{data.reason}</p>
        ) : null}
      </Panel>
    );
  }

  if (data.status === "empty") {
    return (
      <Panel
        title="Observed price spread"
        description="Observed snapshot prices per quintal. No forecast or prediction."
        action={<Badge variant="neutral">No observations</Badge>}
        className={className}
      >
        <p role="status" className="text-[13px] leading-[18px] text-muted">
          No validated observation available
        </p>
        <p className="mt-2 text-[12px] leading-4 text-muted">
          The validated snapshot contains no observed prices for{" "}
          {commodityLabel}. Nothing is synthesised to fill the gap.
        </p>
      </Panel>
    );
  }

  const { summary } = data;
  const spreadLabel =
    summary.spreadPaisePerQtl === null
      ? "Not available"
      : formatPaiseAsRupees(summary.spreadPaisePerQtl);

  return (
    <Panel
      title="Observed price spread"
      description={`Observed snapshot prices for ${commodityLabel}, per quintal. Spread is max observed modal minus min observed modal. No forecast or prediction.`}
      action={
        <Badge variant="outline">
          {formatCount(summary.observationCount)} observations
        </Badge>
      }
      className={className}
    >
      <dl className="grid grid-cols-2 gap-4 border-b border-border pb-4 sm:grid-cols-4">
        <div>
          <dt className="type-meta text-muted">Lowest observed modal</dt>
          <dd className="tnum mt-1 font-display text-[15px] font-medium leading-5 text-ink">
            {summary.minModalPaisePerQtl === null
              ? "Not available"
              : formatPaiseAsRupees(summary.minModalPaisePerQtl)}
            <span className="ml-1 text-[11px] text-muted">₹/quintal</span>
          </dd>
        </div>
        <div>
          <dt className="type-meta text-muted">Highest observed modal</dt>
          <dd className="tnum mt-1 font-display text-[15px] font-medium leading-5 text-ink">
            {summary.maxModalPaisePerQtl === null
              ? "Not available"
              : formatPaiseAsRupees(summary.maxModalPaisePerQtl)}
            <span className="ml-1 text-[11px] text-muted">₹/quintal</span>
          </dd>
        </div>
        <div>
          <dt className="type-meta text-muted">Spread</dt>
          <dd className="tnum mt-1 font-display text-[15px] font-medium leading-5 text-ink">
            {spreadLabel}
            <span className="ml-1 text-[11px] text-muted">₹/quintal</span>
          </dd>
        </div>
        <div>
          <dt className="type-meta text-muted">Grades observed</dt>
          <dd className="tnum mt-1 font-display text-[15px] font-medium leading-5 text-ink">
            {formatCount(summary.gradeCount)}
          </dd>
        </div>
      </dl>

      {data.ambiguousMarketIds.length > 0 ? (
        <p
          role="status"
          className="mt-3 border-l-2 border-action bg-action-tint px-3 py-2 text-[12px] leading-4 text-ink-soft"
        >
          {formatCount(data.ambiguousMarketIds.length)} markets report more
          than one grade for {commodityLabel} on this date. Grades are listed
          separately and are never merged or averaged.
        </p>
      ) : null}

      <div className="mt-4 overflow-x-auto">
        <table className="w-full border-collapse text-[13px]">
          <caption className="mb-2 text-left text-[12px] leading-4 text-muted">
            Observed {commodityLabel} prices per quintal, by market, grade, and
            observation date
          </caption>
          <thead>
            <tr className="border-b border-border text-left">
              <th scope="col" className="type-meta py-2 pr-3 font-medium text-muted">
                Market
              </th>
              <th scope="col" className="type-meta py-2 pr-3 font-medium text-muted">
                District
              </th>
              <th scope="col" className="type-meta py-2 pr-3 font-medium text-muted">
                Grade
              </th>
              <th scope="col" className="type-meta py-2 pr-3 font-medium text-muted">
                Min
              </th>
              <th scope="col" className="type-meta py-2 pr-3 font-medium text-muted">
                Modal
              </th>
              <th scope="col" className="type-meta py-2 pr-3 font-medium text-muted">
                Max
              </th>
              <th scope="col" className="type-meta py-2 font-medium text-muted">
                Date
              </th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => {
              const grades = data.ambiguousGradesByMarket[row.marketId];
              const isAmbiguous = grades !== undefined;
              return (
                <tr
                  key={row.observationId}
                  className="border-b border-border last:border-b-0"
                >
                  <td className="py-2 pr-3 text-ink">
                    {row.marketName}
                    {isAmbiguous ? (
                      <span className="ml-2 align-middle">
                        <Badge variant="action">{grades.join(" / ")}</Badge>
                      </span>
                    ) : null}
                  </td>
                  <td className="py-2 pr-3 text-muted">{row.district}</td>
                  <td className="py-2 pr-3 text-ink-soft">{row.grade}</td>
                  <td className="tnum py-2 pr-3 text-right text-ink">
                    {formatPaiseAsRupees(row.minPaisePerQtl)}
                  </td>
                  <td className="tnum py-2 pr-3 text-right font-medium text-ink">
                    {formatPaiseAsRupees(row.modalPaisePerQtl)}
                  </td>
                  <td className="tnum py-2 pr-3 text-right text-ink">
                    {formatPaiseAsRupees(row.maxPaisePerQtl)}
                  </td>
                  <td className="tnum py-2 text-muted">{row.date}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="mt-3 text-[12px] leading-4 text-muted">
        Showing {formatCount(data.rowsReturned)} of{" "}
        {formatCount(data.rowsTotal)} observations, ordered by observed modal
        price. All prices are ₹/quintal from observation{" "}
        {data.rows[0]?.sourceId ?? "unknown"}, dated{" "}
        {data.rows[0]?.date ?? "unknown"}.
      </p>
    </Panel>
  );
}