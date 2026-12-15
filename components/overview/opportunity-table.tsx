import { SellerCostDetails } from "../decision/seller-cost-details";
import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/ui/panel";
import type {
  OverviewOpportunities,
  OverviewOpportunityRow,
} from "@/components/overview/overview-data.ts";

type OpportunityTableProps = {
  data: OverviewOpportunities;
  className?: string;
};

function formatPaiseAsRupees(paise: number): string {
  return (paise / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatCount(value: number): string {
  return value.toLocaleString("en-IN");
}

function formatKilometres(metres: number): string {
  return (metres / 1_000).toLocaleString("en-IN", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}

/** Scope of a shared assumption, read from the verified route result. */
function scopeLabel(appliesTo: string): string {
  if (/market schedule rate/i.test(appliesTo)) {
    return "market schedule rate";
  }
  if (/Lasalgaon APMC/i.test(appliesTo)) {
    return "Lasalgaon APMC";
  }
  if (/benchmark/i.test(appliesTo)) {
    return "model rate";
  }
  if (/statutory ceiling applied uniformly/i.test(appliesTo)) {
    return "statutory ceiling";
  }
  if (/model rate/i.test(appliesTo)) {
    return "model rate";
  }
  return "shared assumption";
}

const EVIDENCE_LABELS: Record<
  OverviewOpportunityRow["evidenceLevel"],
  string
> = {
  high: "High",
  medium: "Medium",
  low: "Low",
};

function dedupeAssumptions(
  rows: OverviewOpportunityRow[],
): Array<{ id: string; appliesTo: string }> {
  const seen = new Map<string, string>();
  for (const row of rows) {
    for (const assumption of row.assumptionAppliesTo) {
      if (!seen.has(assumption.id)) {
        seen.set(assumption.id, assumption.appliesTo);
      }
    }
  }
  return [...seen.entries()]
    .map(([id, appliesTo]) => ({ id, appliesTo }))
    .sort((left, right) => left.id.localeCompare(right.id));
}

export function OpportunityTable({
  data,
  className,
}: OpportunityTableProps) {
  if (data.status !== "available") {
    return (
      <Panel
        title="Route opportunities"
        description="Ranked by seller net realization from observed prices and versioned assumptions."
        className={className}
      >
        <p role="status" className="text-[13px] leading-[18px] text-muted">
          No validated route opportunity available
        </p>
        {data.reason ? (
          <p className="mt-2 text-[12px] leading-4 text-muted">{data.reason}</p>
        ) : null}
        <p className="mt-2 text-[12px] leading-4 text-muted">
          Nothing is substituted for missing validated economics.
        </p>
      </Panel>
    );
  }

  const { context } = data;
  const recommended = data.rows.find(
    (row) => row.rank === data.recommendedRank,
  );
  const sharedAssumptions = dedupeAssumptions(data.rows);
  const marketScoped = sharedAssumptions.filter((scope) =>
    /Lasalgaon APMC|market schedule rate/i.test(scope.appliesTo),
  );
  const otherDestinations = data.rows
    .filter((row) => row.destinationMarketName !== "APMC Lasalgaon")
    .map((row) => row.destinationMarketName)
    .join(", ");

  return (
    <Panel
      title="Route opportunities"
      description={`Origin ${context.originMarketName} · ${context.originDistrict} · ${context.commodityName}${
        context.commodityVariety ? ` · ${context.commodityVariety}` : ""
      } · ${formatCount(context.quantityKg)} kg · ${context.priceField} price · grade ${context.grade} · ${context.objective} · Candidate scope: ${formatCount(
        data.candidateCountConsidered,
      )} nearest validated markets`}
      action={
        <Badge variant="outline">
          {formatCount(data.candidateCountConsidered)} of{" "}
          {formatCount(data.candidatePoolSize)} compared
        </Badge>
      }
      className={className}
    >
      {/* Mobile keeps rank, destination, net realization, and recommendation
          visible; secondary columns scroll horizontally. */}
      <div className="-mx-5 overflow-x-auto px-5">
        <table className="w-full min-w-[860px] border-collapse text-[13px]">
          <caption className="mb-3 text-left text-[12px] leading-4 text-muted">
            Ranked route opportunities within a candidate scope of {context.commodityName}
            {context.commodityVariety
              ? ` · ${context.commodityVariety}`
              : ""}{" "}
            from {context.originMarketName} at {context.grade} grade. Observed
            prices are snapshot data; distance, seller borne cost, net
            realization, and rank are derived by the route engine. Net
            realization is not profit.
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
                Evidence
              </th>
              <th
                scope="col"
                className="type-meta py-2 font-medium text-muted"
              >
                Observation date
              </th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => (
              <tr
                key={row.observationId}
                className="border-b border-border last:border-b-0"
              >
                <td className="py-2.5 pr-3 text-ink">
                  {row.rank === data.recommendedRank ? (
                    <span className="inline-flex items-center gap-1.5">
                      <Badge variant="action">{row.rank}</Badge>
                      <span className="font-display text-[13px] font-medium text-ink">
                        Recommended route
                      </span>
                    </span>
                  ) : (
                    <span className="tnum">{row.rank}</span>
                  )}
                </td>
                <td className="py-2.5 pr-3 text-ink">
                  {row.destinationMarketName}
                  <span className="ml-2 text-[12px] text-muted">
                    {row.district}
                  </span>
                </td>
                <td className="tnum py-2.5 pr-3 text-right text-ink">
                  {formatPaiseAsRupees(row.pricePaisePerQtl)}
                  <span className="ml-1 text-[11px] text-muted">
                    ₹/quintal
                  </span>
                </td>
                <td className="tnum py-2.5 pr-3 text-right text-ink">
                  {formatKilometres(row.distanceMetres)}
                  <span className="ml-1 text-[11px] text-muted">km</span>
                  {row.distanceEstimated ? (
                    <span className="block text-[11px] text-muted">
                      estimated
                    </span>
                  ) : null}
                </td>
                <td className="tnum py-2.5 pr-3 text-right text-ink">
                  {formatPaiseAsRupees(row.sellerBorneCostPaise)}
                  <span className="ml-1 text-[11px] text-muted">₹</span>
                  <SellerCostDetails route={row.sellerCostDetails} marketName={row.destinationMarketName} />
                </td>
                <td className="tnum py-2.5 pr-3 text-right">
                  <span className="font-medium text-ink">
                    {formatPaiseAsRupees(row.netRealizationPaise)}
                  </span>
                  <span className="ml-1 text-[11px] text-muted">₹</span>
                  {row.rank === data.recommendedRank ? (
                    <span className="block text-[11px] font-medium text-success">
                      Highest seller net realization in this candidate set
                    </span>
                  ) : null}
                </td>
                <td className="tnum py-2.5 pr-3 text-right text-ink">
                  {formatPaiseAsRupees(row.netPerKgPaise)}
                  <span className="ml-1 text-[11px] text-muted">₹/kg</span>
                </td>
                <td className="py-2.5 pr-3 text-ink-soft">
                  {EVIDENCE_LABELS[row.evidenceLevel]}
                </td>
                <td className="tnum py-2.5 text-muted">
                  {row.observationDate}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="mt-3 text-[12px] leading-4 text-muted">
        {recommended
          ? `Recommended route within this candidate set: ${recommended.destinationMarketName}, ${formatPaiseAsRupees(
              recommended.netRealizationPaise,
            )} ₹ net realization for ${formatCount(
              context.quantityKg,
            )} kg.`
          : ""}{" "}
        Candidate scope: the {formatCount(data.candidateCountConsidered)} nearest
        validated markets of {formatCount(data.candidatePoolSize)} eligible
        markets in {context.originDistrict}. The recommendation is the highest
        seller net realization in this candidate set, not across all{" "}
        {context.originDistrict} markets. Selection basis:{" "}
        {data.selectionBasis === "tie_breaker"
          ? "deterministic tie breaker"
          : "highest seller net realization in this candidate set"}
        . Evidence verification passed every check.
      </p>

      <details className="mt-3 rounded-control border border-border">
        <summary className="cursor-pointer list-none rounded-control px-3 py-2 text-[12px] font-medium leading-4 text-ink hover:bg-subtle-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action">
          Assumption scope and provenance
        </summary>
        <div className="border-t border-border px-3 py-2">
          <p className="text-[12px] leading-4 text-muted">
            Economics use versioned benchmark assumptions where destination
            specific charges are unavailable. The scopes below come from the
            verified route result and are not observed for every destination.
          </p>
          {marketScoped.length > 0 ? (
            <p className="mt-2 border-l-2 border-action bg-action-tint px-2.5 py-1.5 text-[12px] leading-4 text-ink-soft">
              {marketScoped.length} charged items reuse the Lasalgaon APMC
              market schedule rate. They are not observed destination charges
              for {otherDestinations || "the other destinations"}.
            </p>
          ) : null}
          <dl className="mt-2 grid grid-cols-[minmax(0,15rem)_minmax(0,1fr)] gap-x-3 gap-y-1.5">
            {sharedAssumptions.map((assumption) => (
              <div key={assumption.id} className="contents">
                <dt className="type-meta text-muted">{assumption.id}</dt>
                <dd className="text-[12px] leading-4 text-ink">
                  {scopeLabel(assumption.appliesTo)}
                  <span className="ml-1 text-muted">
                    — {assumption.appliesTo}
                  </span>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </details>
    </Panel>
  );
}