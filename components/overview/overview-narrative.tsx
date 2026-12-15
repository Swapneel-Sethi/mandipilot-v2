import Link from "next/link";

type OverviewNarrativeProps = {
  snapshot: {
    capturedAt: string;
    sourceUpdatedAt: string | null | undefined;
    rowCount: number;
    marketCount: number;
    commodityCount: number;
    sha256: string;
    sourceTitle: string;
    publisher: string;
    sourceUrl: string;
    latestObservationDate: string | null;
  };
  coordinateCoverage: {
    resolved: number;
    maharashtraResolved: number;
    maharashtraTotal: number;
  };
};

const STEPS = [
  {
    step: "1",
    title: "You ask in plain language",
    body: "“I have 20 tonnes of tomatoes in Malegaon. Where should I sell?” The model reads the request. It does not compute anything.",
  },
  {
    step: "2",
    title: "Origin resolved as geography",
    body: "Malegaon is a place, not a market. It is resolved to coordinates from OpenStreetMap. It never needs a tomato price of its own.",
  },
  {
    step: "3",
    title: "Destinations must have evidence",
    body: "Only markets with a validated official price observation for that commodity and validated coordinates become candidates.",
  },
  {
    step: "4",
    title: "Deterministic engine decides",
    body: "Observed prices and available costs are combined in integer paise. Unknown charges are disclosed, not silently treated as known zeroes.",
  },
  {
    step: "5",
    title: "The result is verified",
    body: "Every figure is re-checked by a deterministic verifier and sealed into a content-addressed Decision Artifact you can copy as JSON.",
  },
];

export function OverviewNarrative({
  snapshot,
  coordinateCoverage,
}: OverviewNarrativeProps) {
  return (
    <div className="space-y-4">
      <section className="rounded-panel border border-border bg-surface">
        <div className="grid gap-0 lg:grid-cols-2">
          <div className="border-b border-border p-5 lg:border-b-0 lg:border-r">
            <p className="type-meta text-danger">The problem</p>
            <h2 className="type-section mt-1 text-ink">
              The highest mandi price is not the most money
            </h2>
            <p className="mt-2 max-w-[62ch] text-[13px] leading-[20px] text-ink-soft">
              A farmer sees a headline price per quintal and picks that mandi.
              Freight and seller-borne handling costs can reduce what the farmer
              receives. Buyer-borne fees are tracked separately. The market
              quoting the most can return the least.
            </p>
            <p className="mt-2 max-w-[62ch] text-[13px] leading-[20px] text-muted">
              Price portals show price. They leave the seller borne costs to the
              farmer, who has no way to compute them.
            </p>
          </div>

          <div className="p-5">
            <p className="type-meta text-action-strong">The solution</p>
            <h2 className="type-section mt-1 text-ink">
              Compare markets on what the seller actually keeps
            </h2>
            <p className="mt-2 max-w-[62ch] text-[13px] leading-[20px] text-ink-soft">
              MandiPilot answers one question — where do I sell? — by comparing
              candidate markets on <strong>seller net realization</strong>: gross
              sale value minus available seller-borne cost estimates, in integer
              paise. Unknown charges are disclosed and not included.
            </p>
            <p className="mt-2 max-w-[62ch] text-[13px] leading-[20px] text-muted">
              The agent is the interface, not the authority. It selects
              deterministic tools and explains their output. It never supplies a
              price, a cost, a distance, a ranking or a net realization.
            </p>
            <Link
              href="/ask"
              className="mt-3 inline-flex h-9 items-center rounded-control border border-action bg-action px-3.5 text-[13px] font-medium text-white hover:border-action-strong hover:bg-action-strong"
            >
              Ask MandiPilot
            </Link>
          </div>
        </div>
      </section>

      <section className="rounded-panel border border-border bg-surface p-5">
        <p className="type-meta text-muted">How it works</p>
        <ol className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {STEPS.map((item) => (
            <li key={item.step} className="min-w-0">
              <span className="tnum inline-flex h-6 w-6 items-center justify-center rounded-chip border border-border bg-subtle-surface text-[12px] font-medium text-ink">
                {item.step}
              </span>
              <p className="mt-2 text-[13px] font-medium leading-[18px] text-ink">
                {item.title}
              </p>
              <p className="mt-1 text-[12px] leading-[17px] text-muted">
                {item.body}
              </p>
            </li>
          ))}
        </ol>
      </section>

      <section className="rounded-panel border border-border bg-surface p-5">
        <p className="type-meta text-muted">Where the data comes from</p>
        <h2 className="type-section mt-1 text-ink">
          Real ground data. Zero synthetic prices.
        </h2>
        <p className="mt-2 max-w-[80ch] text-[13px] leading-[20px] text-ink-soft">
          Market prices come from the Government of India mandi dataset, sometimes
          delivered through a mirror. Prices are not simulated or interpolated.
          If the official feed has no observation for a market, that market is
          simply not a candidate.
        </p>

        <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4 border-t border-border pt-4 lg:grid-cols-4">
          <div>
            <dt className="type-meta text-muted">Official source</dt>
            <dd className="mt-1 text-[12px] leading-[17px] text-ink">
              {snapshot.sourceTitle}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Publisher</dt>
            <dd className="mt-1 text-[12px] leading-[17px] text-ink">
              {snapshot.publisher}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Observation date</dt>
            <dd className="tnum mt-1 text-[13px] text-ink">
              {snapshot.latestObservationDate ?? "Not available"}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Captured at</dt>
            <dd className="tnum mt-1 text-[13px] text-ink">
              {snapshot.capturedAt}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Price observations</dt>
            <dd className="tnum mt-1 text-[13px] text-ink">
              {snapshot.rowCount.toLocaleString("en-IN")}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Markets</dt>
            <dd className="tnum mt-1 text-[13px] text-ink">
              {snapshot.marketCount.toLocaleString("en-IN")}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Commodities</dt>
            <dd className="tnum mt-1 text-[13px] text-ink">
              {snapshot.commodityCount.toLocaleString("en-IN")}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Snapshot SHA-256</dt>
            <dd className="mt-1 break-all font-mono text-[11px] leading-4 text-ink">
              {snapshot.sha256}
            </dd>
          </div>
        </dl>

        <div className="mt-4 grid gap-4 border-t border-border pt-4 lg:grid-cols-3">
          <div>
            <p className="type-meta text-muted">Market prices</p>
            <p className="mt-1 text-[12px] leading-[17px] text-ink-soft">
              Ministry of Agriculture and Farmers Welfare, via{" "}
              <a
                href={snapshot.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="text-action-strong hover:underline"
              >
                data.gov.in
              </a>
              . Captured snapshot, not a live feed.
            </p>
          </div>
          <div>
            <p className="type-meta text-muted">Coordinates</p>
            <p className="mt-1 text-[12px] leading-[17px] text-ink-soft">
              © OpenStreetMap contributors, via Nominatim.{" "}
              {coordinateCoverage.resolved.toLocaleString("en-IN")} markets have
              validated coordinates, including{" "}
              {coordinateCoverage.maharashtraResolved} of{" "}
              {coordinateCoverage.maharashtraTotal} Maharashtra markets.
            </p>
          </div>
          <div>
            <p className="type-meta text-muted">Distance</p>
            <p className="mt-1 text-[12px] leading-[17px] text-ink-soft">
              Straight-line Haversine estimate between validated coordinates. It
              is not road distance and is never described as such.
            </p>
          </div>
        </div>

        <p className="mt-4 border-t border-border pt-3 text-[12px] leading-[17px] text-muted">
          Assumptions used in the cost model are versioned and named on every
          Decision Artifact. Commerce charges that are not destination-specific
          are declared as model assumptions rather than presented as observed
          facts. See the Decision Artifact page for the full assumption and
          provenance record of any decision.
        </p>
      </section>
    </div>
  );
}
