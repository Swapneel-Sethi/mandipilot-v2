import { SellerCostDetails } from "./seller-cost-details";
import { cn } from "../../lib/cn";
import {
  formatCount,
  formatKilometres,
  formatPaiseAsRupees,
  formatPaisePerKgAsRupees,
} from "../../lib/format-money";
import type { ComparisonCandidate } from "../../lib/economics/compare.ts";

type RouteComparisonProps = {
  candidates: readonly ComparisonCandidate[];
  className?: string;
};

export function RouteComparison({
  candidates,
  className,
}: RouteComparisonProps) {
  return (
    <div
      className={cn(
        "overflow-x-auto rounded-panel border border-border bg-surface",
        className,
      )}
    >
      <table className="w-full min-w-[980px] border-collapse text-[13px]">
        <caption className="sr-only">
          Route comparison ranked by verified seller net realization. Columns
          include rank, destination, observed price, grade, distance, seller
          borne cost, net realization, net per kg, evidence grade, and
          observation date. Observed: price per quintal. Derived: values are
          read from the verified Decision Artifact; none are recalculated in
          this view.
        </caption>
        <thead>
          <tr className="border-b border-border text-left">
            <th
              scope="col"
              className="type-meta py-2 pr-3 font-medium text-muted"
            >
              Rank
            </th>
            <th
              scope="col"
              className="type-meta py-2 pr-3 font-medium text-muted"
            >
              Destination
            </th>
            <th
              scope="col"
              className="type-meta py-2 pr-3 text-right font-medium text-muted"
            >
              Observed price
            </th>
            <th
              scope="col"
              className="type-meta py-2 pr-3 font-medium text-muted"
            >
              Grade
            </th>
            <th
              scope="col"
              className="type-meta py-2 pr-3 text-right font-medium text-muted"
            >
              Distance
            </th>
            <th
              scope="col"
              className="type-meta py-2 pr-3 text-right font-medium text-muted"
            >
              Seller borne cost
            </th>
            <th
              scope="col"
              className="type-meta py-2 pr-3 text-right font-medium text-muted"
            >
              Net realization
            </th>
            <th
              scope="col"
              className="type-meta py-2 pr-3 text-right font-medium text-muted"
            >
              Net per kg
            </th>
            <th
              scope="col"
              className="type-meta py-2 pr-3 font-medium text-muted"
            >
              Evidence grade
            </th>
            <th
              scope="col"
              className="type-meta py-2 pr-3 font-medium text-muted"
            >
              Observation date
            </th>
          </tr>
        </thead>
        <tbody>
          {candidates.map((candidate) => {
            const route = candidate.route;
            const recommended = candidate.rank === 1;
            return (
              <tr
                key={candidate.route.destination.id}
                aria-current={recommended ? "true" : undefined}
                className={cn(
                  "border-b border-border last:border-b-0",
                  recommended && "bg-action-tint",
                )}
              >
                <td className="tnum py-2 pr-3 text-ink">
                  <span className="font-medium">{candidate.rank}</span>
                  {recommended ? (
                    <span className="ml-2 align-middle text-[12px] text-ink-soft">
                      Recommended
                    </span>
                  ) : null}
                </td>
                <td className="py-2 pr-3 text-ink">
                  <span className="block">{route.destination.name}</span>
                  <span className="block break-all text-[11px] text-muted">
                    {route.destination.id}
                  </span>
                </td>
                <td className="tnum py-2 pr-3 text-right text-ink">
                  ₹{formatPaiseAsRupees(route.price.paisePerQtl)}
                  <span className="ml-1 text-[11px] text-muted">/quintal</span>
                </td>
                <td className="py-2 pr-3 text-ink-soft">
                  {route.price.grade}
                </td>
                <td className="tnum py-2 pr-3 text-right text-ink">
                  {formatKilometres(route.distance.metres)} km
                  <span className="ml-2 text-[11px] text-muted">
                    {route.distance.method === "great_circle_fallback"
                      ? "Haversine estimate"
                      : "Road network"}
                  </span>
                </td>
                <td className="tnum py-2 pr-3 text-right text-ink">
                  ₹{formatPaiseAsRupees(route.totalSellerBorneCostPaise)}
                  <SellerCostDetails route={route} marketName={route.destination.name} />
                </td>
                <td className="tnum py-2 pr-3 text-right font-medium text-ink">
                  ₹{formatPaiseAsRupees(route.netRealizationPaise)}
                </td>
                <td className="tnum py-2 pr-3 text-right text-ink">
                  ₹{formatPaisePerKgAsRupees(route.netPerKg.roundedPaise)}
                  <span className="ml-1 text-[11px] text-muted">/kg</span>
                </td>
                <td className="py-2 pr-3 text-ink-soft">
                  {candidate.evidence.level}
                </td>
                <td className="tnum py-2 pr-3 text-muted">
                  {route.price.date}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3 text-[12px] leading-4 text-muted sm:px-5">
        <p>
          {candidates.length} destination
          {candidates.length !== 1 ? "s" : ""} ranked. Rank 1 is the verified
          recommendation.
        </p>
        <p>
          Rank, distance, seller borne cost, net realization, net per kg,
          evidence grade, and recommendation are read from the verified
          Decision Artifact; none are recalculated in this view.
        </p>
      </div>
    </div>
  );
}