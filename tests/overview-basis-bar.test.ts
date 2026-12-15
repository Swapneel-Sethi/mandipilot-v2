import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  OVERVIEW_DEFAULT_COMMODITY_ID,
  loadOverviewKpis,
  loadOverviewOpportunities,
} from "../components/overview/overview-data.ts";
import { getAssumption } from "../lib/economics/assumptions.ts";
import { marketRepository } from "../lib/market/repository.ts";

const SUPERVISION_ID = "supervision-cost-maharashtra-apmc";

function stripComments(source: string): string {
  return source
    .replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const BASIS_SOURCE = stripComments(
  readFileSync(
    new URL("../components/overview/basis-bar.tsx", import.meta.url),
    "utf8",
  ),
);
const PAGE_SOURCE = readFileSync(
  new URL("../app/page.tsx", import.meta.url),
  "utf8",
);
const GLOBALS_SOURCE = readFileSync(
  new URL("../app/globals.css", import.meta.url),
  "utf8",
);
const TABLE_SOURCE = stripComments(
  readFileSync(
    new URL("../components/overview/opportunity-table.tsx", import.meta.url),
    "utf8",
  ),
);

async function available() {
  const data = await loadOverviewOpportunities();
  assert.equal(data.status, "available", data.reason ?? "no reason");
  return data;
}

function uniqueAssumptions(data: Awaited<ReturnType<typeof available>>) {
  const seen = new Map<string, string>();
  for (const row of data.rows) {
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

// ---------------------------------------------------------------------------
// Basis values
// ---------------------------------------------------------------------------

test("basis bar uses the actual loader values", async () => {
  const data = await available();
  const { context } = data;
  const kpis = loadOverviewKpis();
  const repository = marketRepository.getCommodityById(
    OVERVIEW_DEFAULT_COMMODITY_ID,
  );

  assert.equal(context.originMarketName, "APMC Nasik");
  assert.equal(context.originDistrict, "Nashik");
  assert.equal(context.commodityName, repository.name);
  assert.equal(context.commodityVariety, repository.variety);
  assert.equal(context.quantityKg, 10_000);
  assert.equal(context.priceField, "modal");
  assert.equal(context.grade, "Local");
  assert.equal(context.objective, "maximize_seller_net_realization");

  // The snapshot date comes from the KPI loader, independently of the table.
  assert.equal(
    (kpis.status === "available"
      ? kpis.kpis.latestObservationDate
      : null) ?? null,
    "2026-12-11",
  );

  assert.match(BASIS_SOURCE, /context\.originMarketName/);
  assert.match(BASIS_SOURCE, /context\.commodityName/);
  assert.match(BASIS_SOURCE, /context\.quantityKg/);
  assert.match(BASIS_SOURCE, /context\.priceField/);
  assert.match(BASIS_SOURCE, /context\.grade/);
  assert.match(BASIS_SOURCE, /context\.objective/);
});

test("candidate pool size and compared count are both displayed", async () => {
  const data = await available();

  assert.equal(data.candidatePoolSize, 11);
  assert.equal(data.candidateCountConsidered, 4);

  assert.match(BASIS_SOURCE, /candidateCountConsidered/);
  assert.match(BASIS_SOURCE, /candidatePoolSize/);
  assert.match(BASIS_SOURCE, /Candidate scope/);
  assert.match(BASIS_SOURCE, /nearest validated markets/);
  assert.match(
    BASIS_SOURCE,
    /\$\{formatCount\(data\.candidateCountConsidered\)\} of \$\{formatCount\(/,
  );
});

test("objective text is deterministic", async () => {
  const data = await available();

  assert.equal(data.context.objective, "maximize_seller_net_realization");
  // The component never re-derives or paraphrases the objective.
  assert.match(BASIS_SOURCE, /context\.objective\.replace/);
  assert.match(BASIS_SOURCE, /Highest seller net realization/);
});

test("distance method is explicit", async () => {
  const data = await available();

  assert.match(BASIS_SOURCE, /Estimated Haversine distance/);
  assert.match(BASIS_SOURCE, /Straight-line, not road routing/);
  assert.equal(BASIS_SOURCE.includes("road distance"), false);

  for (const row of data.rows) {
    assert.equal(row.distanceEstimated, true, row.destinationMarketName);
  }
});

test("price selection and grade are explicit", async () => {
  const data = await available();

  assert.match(BASIS_SOURCE, /\$\{context\.priceField\}/);
  assert.match(BASIS_SOURCE, /price/);
  assert.match(BASIS_SOURCE, /Explicit grade/);
  assert.equal(data.context.grade, "Local");
  assert.equal(data.context.priceField, "modal");
});

// ---------------------------------------------------------------------------
// Assumption disclosure
// ---------------------------------------------------------------------------

test("assumption disclosures come from validated appliesTo", async () => {
  const data = await available();
  const assumptions = uniqueAssumptions(data);
  const row = data.rows[0];
  assert.ok(row);

  // Every scope string is the engine's own, not rewritten here. The component
  // sorts them for display, so compare as a set. Each row may have a different
  // subset of assumptions depending on market-specific coverage.
  const assumptionIds = new Set(assumptions.map((a) => a.id));
  for (const assumption of row.assumptionAppliesTo) {
    assert.ok(assumptionIds.has(assumption.id), assumption.id);
    const found = assumptions.find((item) => item.id === assumption.id);
    assert.ok(found, assumption.id);
    assert.equal(found.appliesTo, assumption.appliesTo);
  }

  // The component reads them, never writes its own description.
  assert.match(BASIS_SOURCE, /data\.rows/);
  assert.match(BASIS_SOURCE, /assumption\.appliesTo/);
  assert.equal(
    BASIS_SOURCE.includes("statutory maximum is five"),
    false,
    "must not restate the statutory ceiling itself",
  );
});

test("five bps supervision is never described as a statutory ceiling", async () => {
  const data = await available();
  const supervision = getAssumption(SUPERVISION_ID);

  const scope = data.rows[0]?.assumptionAppliesTo.find(
    (assumption) => assumption.id === SUPERVISION_ID,
  );
  assert.ok(scope);
  assert.match(scope.appliesTo, /five paise per hundred rupees model rate/);

  assert.equal(supervision.value, 5);
  assert.equal(supervision.range?.max, 10);
  assert.equal(supervision.evidenceKind, "model_assumption");

  // Neither the route scope nor the component calls 5 bps the ceiling.
  const haystack = `${basisText(data)}${BASIS_SOURCE}`.toLowerCase();
  for (const phrase of [
    "statutory ceiling is five",
    "statutory maximum is five",
    "maximum is five paise",
    "does not exceed five paise",
    "ceiling of five paise",
  ]) {
    assert.equal(
      haystack.includes(phrase),
      false,
      `"${phrase}" must not appear`,
    );
  }
});

test("ten bps is identified as the statutory ceiling", async () => {
  const supervision = getAssumption(SUPERVISION_ID);
  const data = await available();
  const scope = data.rows[0]?.assumptionAppliesTo.find(
    (assumption) => assumption.id === SUPERVISION_ID,
  );
  assert.ok(scope);

  assert.equal(supervision.range?.max, 10);
  assert.match(scope.appliesTo, /five paise per hundred rupees model rate/);
  assert.match(
    supervision.legalReference ?? "",
    /ten paise per hundred rupees \(10 bps\)/,
  );
  assert.match(
    supervision.range?.note ?? "",
    /Statutory maximum under s\.34A\(2\)/,
  );
});

test("buyer borne charges are explicitly excluded from seller net", async () => {
  const data = await available();

  for (const row of data.rows) {
    assert.ok(row.buyerBorneCostPaise > 0);
  }

  assert.match(
    BASIS_SOURCE,
    /Buyer borne charges of \{formatCount\(buyerBorne\)\} paise are\s*excluded from seller net realization/,
  );
  assert.match(BASIS_SOURCE, /excluded from seller net realization/);

  // Economics are untouched: net is gross minus seller-borne.
  const recommended = data.rows[0];
  assert.ok(recommended);
  const gross =
    recommended.pricePaisePerQtl * (data.context.quantityKg / 100);
  assert.equal(
    recommended.netRealizationPaise,
    gross - recommended.sellerBorneCostPaise,
  );
});

function basisText(data: Awaited<ReturnType<typeof available>>): string {
  return uniqueAssumptions(data)
    .map((assumption) => assumption.appliesTo)
    .join(" ");
}

// ---------------------------------------------------------------------------
// Boundaries
// ---------------------------------------------------------------------------

test("no hardcoded market price or date values", () => {
  for (const [name, source] of [
    ["basis-bar", BASIS_SOURCE],
    ["page", PAGE_SOURCE],
  ]) {
    assert.equal(
      /\b225_?000\b|\b210_?000\b|\b149_?900\b/.test(source),
      false,
      `${name} must not embed an observed price`,
    );
    assert.equal(
      /\b21_?413_?265\b|\b19_?896_?497\b/.test(source),
      false,
      `${name} must not embed a net realization`,
    );
    assert.equal(
      /2026-12-11|2026-12/.test(source),
      false,
      `${name} must not embed a snapshot date`,
    );
    assert.equal(
      /\bAPMC (Sinner|Lasalgaon|Nasik)\b/.test(source),
      false,
      `${name} must not embed a market name`,
    );
    assert.equal(
      /"Onion"|\bOnion · Red\b/.test(source),
      false,
      `${name} must not embed a commodity name`,
    );
    assert.equal(
      /: 10_?000\b|quantityKg: 10_?000/.test(source),
      false,
      `${name} must not embed a quantity`,
    );
    assert.equal(
      /: 4 of 11|\b4 of 11\b/.test(source),
      false,
      `${name} must not embed candidate counts`,
    );
  }
});

test("no direct filesystem access", () => {
  assert.equal(BASIS_SOURCE.includes("market-snapshot.json"), false);
  assert.equal(BASIS_SOURCE.includes("marketRepository"), false);
  assert.equal(BASIS_SOURCE.includes("compareRouteDestinations"), false);
  assert.equal(/readFileSync|node:fs/.test(BASIS_SOURCE), false);

  // The page is the only place the repository is read: one import plus three
  // accessor calls (snapshot metadata, source metadata and the market list the
  // provenance block needs), and no other module reads it for Overview data.
  assert.equal(
    (PAGE_SOURCE.match(/marketRepository/g) ?? []).length,
    4,
    "one import and three accessor calls",
  );
  assert.equal(
    (PAGE_SOURCE.match(/marketRepository\.get\w+\(/g) ?? []).length,
    2,
  );
  assert.equal(
    (PAGE_SOURCE.match(/loadOverviewOpportunities|loadOverviewKpis|loadOverviewPriceSpread/g) ?? [])
      .length,
    4,
    "one import and one call site per loader",
  );
});

test("no external API calls", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
    calls += 1;
    throw new Error(`Unexpected network call to ${String(args[0])}`);
  }) as typeof fetch;

  try {
    const first = await loadOverviewOpportunities();
    assert.equal(first.status, "available");
    const second = await loadOverviewOpportunities();
    assert.equal(first.status, second.status);
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(
    BASIS_SOURCE.match(/fetch\(|https?:\/\//g)?.filter((value) =>
      value === "fetch(",
    ).length ?? 0,
    0,
    "the basis bar must not fetch",
  );
  assert.equal(calls, 0);
});

// ---------------------------------------------------------------------------
// Composition
// ---------------------------------------------------------------------------

test("overview section order is correct", () => {
  // The overview leads with the problem/solution/data narrative, then the
  // verified snapshot KPIs, the opportunity basis and the opportunity table.
  const order = [
    "PageHeader",
    "OverviewNarrative",
    "KpiStrip",
    "BasisBar",
    "OpportunityTable",
  ];

  let cursor = -1;
  for (const component of order) {
    const index = PAGE_SOURCE.indexOf(`<${component}`);
    assert.ok(index > cursor, `${component} must appear after the previous section`);
    cursor = index;
  }

  assert.ok(PAGE_SOURCE.indexOf("<PageHeader") < PAGE_SOURCE.indexOf("<OverviewNarrative"));
  assert.ok(
    PAGE_SOURCE.indexOf("<OverviewNarrative") < PAGE_SOURCE.indexOf("<KpiStrip"),
  );
  assert.ok(PAGE_SOURCE.indexOf("<KpiStrip") < PAGE_SOURCE.indexOf("<BasisBar"));
  assert.ok(PAGE_SOURCE.indexOf("<BasisBar") < PAGE_SOURCE.indexOf("<OpportunityTable"));
});

test("no duplicate provenance or freshness components", () => {
  // The freshness badge appears once in the shell (desktop) and once in the
  // page header (mobile). Their visibility classes are complementary, so only
  // one is ever shown; there is no second provenance panel.
  const pageBadges = PAGE_SOURCE.match(/<SnapshotStatusBadge/g) ?? [];
  assert.equal(pageBadges.length, 1);

  const navSource = readFileSync(
    new URL("../components/shell/top-nav.tsx", import.meta.url),
    "utf8",
  );
  assert.ok(navSource.includes("SnapshotStatusBadge"));

  // Exactly one provenance block: the overview narrative carries the source,
  // snapshot hash and coordinate attribution. There is no second panel.
  const provenancePanels = PAGE_SOURCE.match(/<OverviewNarrative/g) ?? [];
  assert.equal(provenancePanels.length, 1);

  // The basis bar and the opportunity table each carry their own assumption
  // disclosure, but they are the same disclosure, not competing ones.
  assert.match(BASIS_SOURCE, /Economic assumptions/);
  assert.match(TABLE_SOURCE, /Assumption scope and provenance/);
});

test("mobile layout has no page level overflow", () => {
  // Page container gutters and width come from the locked design system.
  assert.match(GLOBALS_SOURCE, /max-width:\s*1440px/);
  assert.match(GLOBALS_SOURCE, /padding-inline:\s*16px/);
  assert.match(GLOBALS_SOURCE, /padding-inline:\s*24px/);

  // The basis strip wraps at the base breakpoint instead of overflowing.
  assert.match(BASIS_SOURCE, /grid-cols-1/);
  assert.match(BASIS_SOURCE, /sm:grid-cols-2/);
  assert.match(BASIS_SOURCE, /min-w-0/);
  assert.match(BASIS_SOURCE, /truncate/);

  // The opportunity table scrolls internally.
  assert.match(TABLE_SOURCE, /overflow-x-auto/);
  assert.match(TABLE_SOURCE, /min-w-\[860px\]/);
});

test("semantic heading hierarchy", () => {
  const pageHeader = readFileSync(
    new URL("../components/shell/page-header.tsx", import.meta.url),
    "utf8",
  );
  assert.match(pageHeader, /<h1/);

  const panel = readFileSync(
    new URL("../components/ui/panel.tsx", import.meta.url),
    "utf8",
  );
  assert.match(panel, /<h2/);

  // Exactly one h1, and no h3 before an h2 anywhere on the Overview.
  const h1Count = (PAGE_SOURCE.match(/<h1/g) ?? []).length;
  assert.equal(h1Count, 0, "the h1 lives in PageHeader, not the page body");

  for (const component of [
    "basis-bar.tsx",
    "kpi-strip.tsx",
    "price-spread-panel.tsx",
    "opportunity-table.tsx",
    "snapshot-context.tsx",
  ]) {
    const source = readFileSync(
      new URL(`../components/overview/${component}`, import.meta.url),
      "utf8",
    );
    assert.equal(
      (source.match(/<h1/g) ?? []).length,
      0,
      `${component} must not introduce a second h1`,
    );
    assert.equal(
      (source.match(/<h[3-6]/g) ?? []).length,
      0,
      `${component} must not skip heading levels`,
    );
  }
});

// ---------------------------------------------------------------------------
// Integration
// ---------------------------------------------------------------------------

test("integration: full Overview renders the deterministic loader result", async () => {
  const data = await available();
  const kpis = loadOverviewKpis();
  const recommended = data.rows[0];
  assert.ok(recommended);

  // Values the Overview displays, all from the loader.
  const displayed = {
    candidatePoolSize: data.candidatePoolSize,
    compared: data.candidateCountConsidered,
    rankOne: recommended.destinationMarketName,
    rankOneNet: recommended.netRealizationPaise,
    snapshotDate:
      kpis.status === "available" ? kpis.kpis.latestObservationDate : null,
    commodity: `${data.context.commodityName}${
      data.context.commodityVariety ? ` · ${data.context.commodityVariety}` : ""
    }`,
    quantity: data.context.quantityKg,
  };

  assert.equal(displayed.candidatePoolSize, 11);
  assert.equal(displayed.compared, 4);
  assert.equal(displayed.rankOne, "APMC Sinner");
  assert.equal(displayed.rankOneNet, 22_271_665);
  assert.equal(displayed.snapshotDate, "2026-12-11");
  assert.equal(displayed.commodity, "Onion · Red");
  assert.equal(displayed.quantity, 10_000);

  // Reloading must reproduce exactly, so the page is not order dependent.
  const again = await loadOverviewOpportunities();
  assert.equal(
    JSON.stringify(again),
    JSON.stringify(data),
    "repeated loads are byte identical",
  );
});

test("basis bar never claims the snapshot itself provides cost rates", () => {
  // The snapshot carries observed market prices, not destination-specific
  // commercial cost schedules. Wording that implies the snapshot was checked
  // for such rates, or that its lack of them was observed, is prohibited.
  const haystack = BASIS_SOURCE.toLowerCase();

  for (const phrase of [
    "charges are applied only where the snapshot has no destination",
    "only where the snapshot has no destination",
    "where the snapshot has no destination specific",
    "where the snapshot has no destination-specific",
    "snapshot lacks destination",
    "not present in the snapshot",
    "the snapshot does not contain destination",
    "checked the snapshot for destination",
  ]) {
    assert.equal(
      haystack.includes(phrase),
      false,
      `"${phrase}" misstates what the snapshot contains`,
    );
  }

  // The accurate framing must be present instead.
  const flat = BASIS_SOURCE.replace(/\s+/g, " ");
  assert.match(
    BASIS_SOURCE,
    /Charges use versioned model assumptions where\s+destination-specific cost data is unavailable/,
  );
  assert.match(
    flat,
    /Observed market prices come from the validated market snapshot/,
  );
  assert.match(
    flat,
    /destination specific commercial charges are not part of that price model/,
  );
  assert.match(
    flat,
    /versioned benchmark or market schedule rates are applied/,
  );
});

test("Lasalgaon disclosure does not imply observed destination charges", () => {
  const flat = BASIS_SOURCE.replace(/\s+/g, " ");

  // It must attribute the schedule to model reuse, not to observation.
  assert.match(flat, /model rates, not observed destination charges/);
  assert.equal(
    flat.includes("as a model where destination specific charges are unavailable"),
    false,
    "must not imply the snapshot was checked for destination charges",
  );
  assert.match(
    flat,
    /because destination specific cost data is unavailable/,
  );

  // The scope attribution still comes from the verified route result.
  assert.match(flat, /assumptions\.used and appliesTo/);
  assert.match(flat, /not assumed by the interface/);

  // Buyer-borne exclusion stays intact.
  assert.match(flat, /excluded from seller net realization/);
});

test("empty and unavailable states are honest", async () => {
  const unknown = await loadOverviewOpportunities(
    "mkt-not-a-real-origin",
    OVERVIEW_DEFAULT_COMMODITY_ID,
  );
  assert.equal(unknown.status, "unavailable");
  assert.equal(unknown.rows.length, 0);
  assert.equal(unknown.recommendedRank, 0);
  assert.equal(unknown.verificationPassed, false);

  const empty = await loadOverviewOpportunities(
    "mkt-maharashtra-nashik-apmc-nasik-210c732adc",
    "cmd-rice-1009-kar-f910c2bae2",
  );
  assert.equal(empty.rows.length, 0);
  assert.equal(empty.recommendedRank, 0);
  assert.equal(empty.selectionBasis, null);

  // The basis bar and table render the honest label, never a zero.
  assert.match(TABLE_SOURCE, /No validated route opportunity available/);
});

test("stale snapshot state is representable", () => {
  const snapshotContext = readFileSync(
    new URL("../components/overview/snapshot-context.tsx", import.meta.url),
    "utf8",
  );
  assert.match(snapshotContext, /Snapshot stale/);
  assert.match(snapshotContext, /Snapshot current/);
  assert.match(snapshotContext, /getSnapshotFreshness/);
});