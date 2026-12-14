import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  OVERVIEW_DEFAULT_COMMODITY_ID,
  OVERVIEW_DEFAULT_GRADE,
  OVERVIEW_DEFAULT_ORIGIN_ID,
  OVERVIEW_DEFAULT_PRICE_FIELD,
  OVERVIEW_DEFAULT_QUANTITY_KG,
  loadOverviewOpportunities,
} from "../components/overview/overview-data.ts";
import { compareRouteDestinations } from "../lib/economics/compare.ts";
import type { OverviewOpportunities } from "../components/overview/overview-data.ts";
import { getAssumption } from "../lib/economics/assumptions.ts";
import { calculateRouteEconomics } from "../lib/economics/route.ts";
import { marketRepository } from "../lib/market/repository.ts";

const SINNER = "mkt-maharashtra-nashik-apmc-sinner-baea073944";
const LASALGAON = "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b";
const RED_GRAM = "cmd-red-gram-arhar-tur-whole-other-6c648ed535";
const SUPERVISION_ID = "supervision-cost-maharashtra-apmc";

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const OVERVIEW_DATA_SOURCE = stripComments(
  readFileSync(
    new URL("../components/overview/overview-data.ts", import.meta.url),
    "utf8",
  ),
);
const TABLE_SOURCE = stripComments(
  readFileSync(
    new URL("../components/overview/opportunity-table.tsx", import.meta.url),
    "utf8",
  ),
);
const CONTEXT_SOURCE = stripComments(
  readFileSync(
    new URL("../components/overview/snapshot-context.tsx", import.meta.url),
    "utf8",
  ),
);

async function available(): Promise<OverviewOpportunities> {
  const result = await await loadOverviewOpportunities();
  assert.equal(result.status, "available", result.reason ?? "no reason");
  return result;
}

/** The comparison engine driven with the same context as the loader. */
async function engineComparison(data: OverviewOpportunities) {
  return await compareRouteDestinations({
    originMarketId: data.context.originMarketId,
    commodityId: data.context.commodityId,
    quantityKg: data.context.quantityKg,
    destinationMarketIds: data.rows.map((row) => row.destinationMarketId),
    priceSelection: { field: data.context.priceField, grade: data.context.grade },
  });
}

/** A single route computed directly, never through the Overview loader. */
async function directRoute(data: OverviewOpportunities, destinationMarketId: string) {
  return await calculateRouteEconomics({
    originMarketId: data.context.originMarketId,
    destinationMarketId,
    commodityId: data.context.commodityId,
    quantityKg: data.context.quantityKg,
  });
}

/**
 * District markets that are actually eligible: validated coordinate record and
 * a resolvable route. Two Nashik Onion markets (Devala, Umrane) are unresolved,
 * so a naive district count overstates the pool.
 */
async function eligiblePool(data: OverviewOpportunities): Promise<string[]> {
  const pool: string[] = [];
  for (const observation of marketRepository.getPriceObservations({
    commodityId: data.context.commodityId,
  })) {
    const market = marketRepository.getMarketById(observation.marketId);
    if (market.district !== data.context.originDistrict) {
      continue;
    }
    try {
      await calculateRouteEconomics({
        originMarketId: data.context.originMarketId,
        destinationMarketId: observation.marketId,
        commodityId: data.context.commodityId,
        quantityKg: data.context.quantityKg,
      });
      pool.push(observation.marketId);
    } catch {
      continue;
    }
  }
  return pool;
}

// ---------------------------------------------------------------------------
// Default context
// ---------------------------------------------------------------------------

test("default opportunity context is the stated Nasik Onion/Red context", async () => {
  const data = await available();
  const { context } = data;

  assert.equal(context.originMarketId, OVERVIEW_DEFAULT_ORIGIN_ID);
  assert.equal(context.originMarketName, "APMC Nasik");
  assert.equal(context.originDistrict, "Nashik");
  assert.equal(context.commodityId, OVERVIEW_DEFAULT_COMMODITY_ID);
  assert.equal(context.commodityName, "Onion");
  assert.equal(context.commodityVariety, "Red");
  assert.equal(context.quantityKg, 10_000);
  assert.equal(context.priceField, "modal");
  assert.equal(context.grade, "Local");
  assert.equal(context.objective, "maximize_seller_net_realization");

  assert.equal(OVERVIEW_DEFAULT_QUANTITY_KG, 10_000);
  assert.equal(OVERVIEW_DEFAULT_PRICE_FIELD, "modal");
  assert.equal(OVERVIEW_DEFAULT_GRADE, "Local");
});

// ---------------------------------------------------------------------------
// Rank ordering comes from the engine, not the component
// ---------------------------------------------------------------------------

test("rank ordering equals the comparison engine output for the same inputs", async () => {
  const data = await available();
  const direct = await engineComparison(data);

  assert.deepEqual(
    direct.candidates.map((candidate) => candidate.route.destination.id),
    data.rows.map((row) => row.destinationMarketId),
  );
  assert.deepEqual(
    direct.candidates.map((candidate) => candidate.rank),
    data.rows.map((row) => row.rank),
  );
  assert.deepEqual(
    direct.candidates.map((candidate) => candidate.route.netRealizationPaise),
    data.rows.map((row) => row.netRealizationPaise),
  );
  assert.equal(
    direct.recommendation.destinationMarketId,
    data.rows[0]?.destinationMarketId,
  );
});

test("APMC Sinner and APMC Lasalgaon both appear when valid", async () => {
  const data = await available();
  const names = data.rows.map((row) => row.destinationMarketName);

  assert.ok(names.includes("APMC Sinner"), names.join(", "));
  assert.ok(names.includes("APMC Lasalgaon"), names.join(", "));

  assert.equal(data.rows[0]?.destinationMarketName, "APMC Sinner");
  assert.equal(data.recommendedRank, 1);
  assert.equal(data.selectionBasis, "highest_net_realization");
  assert.equal(data.verificationPassed, true);
});

test("the component never computes rank order itself", () => {
  const withoutComparators = TABLE_SOURCE.replace(
    /\.sort\(\([^)]*\) =>[\s\S]*?\)/g,
    "",
  );
  assert.equal(
    /\.sort\(/.test(withoutComparators),
    false,
    "the table must not rank anything locally",
  );
  assert.match(TABLE_SOURCE, /row\.rank === data\.recommendedRank/);
  assert.match(TABLE_SOURCE, /\{row\.rank\}/);
  assert.equal(TABLE_SOURCE.includes("netRealizationPaise -"), false);
  assert.equal(TABLE_SOURCE.includes("distanceMetres -"), false);
});

// ---------------------------------------------------------------------------
// Observed values match the repository
// ---------------------------------------------------------------------------

test("observed prices match repository observations exactly", async () => {
  const data = await available();
  const repository = marketRepository.getPriceObservations({
    commodityId: data.context.commodityId,
  });
  const byId = new Map(repository.map((item) => [item.id, item]));

  for (const row of data.rows) {
    const observed = byId.get(row.observationId);
    assert.ok(observed, `${row.observationId} must exist in the repository`);
    assert.equal(observed.marketId, row.destinationMarketId);
    assert.equal(observed.commodityId, data.context.commodityId);
    assert.equal(row.pricePaisePerQtl, observed.modalPaisePerQtl);
    assert.equal(row.grade, observed.grade);
    assert.equal(row.observationDate, observed.date);
    assert.equal(row.sourceId, observed.sourceId);
    assert.equal(observed.market.name, row.destinationMarketName);
  }
});

test("all destination markets have validated coordinates", async () => {
  const data = await available();

  // Every row already resolved through the route engine, which requires a
  // validated coordinate record, so a positive distance proves coordinates.
  for (const row of data.rows) {
    assert.ok(row.distanceMetres > 0, row.destinationMarketName);
    assert.equal(row.distanceEstimated, true);
  }

  const direct = await engineComparison(data);
  for (const candidate of direct.candidates) {
    assert.ok(
      Number.isFinite(candidate.route.destination.latitude),
      candidate.route.destination.name,
    );
    assert.ok(
      Number.isFinite(candidate.route.destination.longitude),
      candidate.route.destination.name,
    );
  }
});

test("net realization and net per kg match route economics", async () => {
  const data = await available();

  for (const row of data.rows) {
    const route = await directRoute(data, row.destinationMarketId);

    assert.equal(route.distance.metres, row.distanceMetres);
    assert.equal(route.totalSellerBorneCostPaise, row.sellerBorneCostPaise);
    assert.equal(route.totalBuyerBorneCostPaise, row.buyerBorneCostPaise);
    assert.equal(route.netRealizationPaise, row.netRealizationPaise);
    assert.equal(route.netPerKg.roundedPaise, row.netPerKgPaise);
    assert.equal(route.price.paisePerQtl, row.pricePaisePerQtl);
  }
});

test("cross layer conservation holds for every rendered row", async () => {
  const data = await available();

  for (const row of data.rows) {
    const route = await directRoute(data, row.destinationMarketId);

    // gross - seller borne = seller net, and buyer-borne never appears.
    assert.equal(
      route.grossSaleValuePaise - route.totalSellerBorneCostPaise,
      route.netRealizationPaise,
    );
    assert.notEqual(
      route.grossSaleValuePaise - route.totalBuyerBorneCostPaise,
      route.netRealizationPaise,
      "net must not be computed from buyer-borne costs",
    );
    assert.equal(row.netRealizationPaise, route.netRealizationPaise);
  }
});

test("seller net excludes buyer borne supervision", async () => {
  const data = await available();
  const supervision = getAssumption(SUPERVISION_ID);

  assert.equal(supervision.value, 5);
  assert.equal(supervision.range?.max, 10);
  assert.equal(supervision.costBearer, "buyer_trader");
  assert.equal(supervision.farmerNetEffect, "no_deduction");

  for (const row of data.rows) {
    const route = await directRoute(data, row.destinationMarketId);
    const line = route.costLines.find(
      (item) => item.assumptionId === SUPERVISION_ID,
    );
    assert.ok(line, row.destinationMarketName);
    assert.equal(line.payer, "buyer_trader");
    assert.equal(line.farmerNetEffect, "no_deduction");
    assert.equal(line.deductedFromSellerNet, false);
    assert.equal(route.totalBuyerBorneCostPaise, row.buyerBorneCostPaise);
  }
});

// ---------------------------------------------------------------------------
// Evidence grade
// ---------------------------------------------------------------------------

test("evidence grade matches the comparison output", async () => {
  const data = await available();
  const direct = await engineComparison(data);

  for (const candidate of direct.candidates) {
    const row = data.rows.find(
      (item) => item.destinationMarketId === candidate.route.destination.id,
    );
    assert.ok(row);
    assert.equal(row.evidenceLevel, candidate.evidence.level);
    assert.ok(["high", "medium", "low"].includes(row.evidenceLevel));
    assert.ok(row.evidenceReasonCodes.length > 0);
  }
});

// ---------------------------------------------------------------------------
// Distance labelling
// ---------------------------------------------------------------------------

test("estimated Haversine distance is labelled as estimated", async () => {
  const data = await available();

  for (const row of data.rows) {
    assert.equal(row.distanceEstimated, true, row.destinationMarketName);
    assert.ok(row.distanceMetres > 0);
  }

  assert.match(TABLE_SOURCE, /estimated/);
  assert.match(TABLE_SOURCE, /km/);
  assert.equal(
    TABLE_SOURCE.includes("road distance"),
    false,
    "must not claim road routing",
  );
});

// ---------------------------------------------------------------------------
// Observed vs derived classification
// ---------------------------------------------------------------------------

test("observed and derived fields are separated in the payload", async () => {
  const data = await available();

  const observedKeys = [
    "observationId",
    "observationDate",
    "grade",
    "priceField",
    "pricePaisePerQtl",
    "sourceId",
    "destinationMarketName",
    "district",
    "state",
  ];
  const derivedKeys = [
    "rank",
    "distanceMetres",
    "sellerBorneCostPaise",
    "buyerBorneCostPaise",
    "netRealizationPaise",
    "netPerKgPaise",
    "evidenceLevel",
  ];

  for (const row of data.rows) {
    for (const key of observedKeys) {
      assert.ok(Object.hasOwn(row, key), `row.${key}`);
    }
    for (const key of derivedKeys) {
      assert.ok(Object.hasOwn(row, key), `row.${key}`);
    }
  }

  assert.match(TABLE_SOURCE, /[Oo]bserved/);
  assert.match(TABLE_SOURCE, /derived/);
  assert.match(TABLE_SOURCE, /not profit/);
});

test("prices are never called predicted forecast expected or estimated", () => {
  const haystack = `${TABLE_SOURCE}\n${CONTEXT_SOURCE}\n${OVERVIEW_DATA_SOURCE}`;
  for (const word of [
    "forecast",
    "prediction",
    "predicted",
    "AI recommends",
    "AI score",
    "AI confidence",
  ]) {
    assert.equal(
      new RegExp(word, "i").test(haystack),
      false,
      `"${word}" must not describe observed data`,
    );
  }
});

// ---------------------------------------------------------------------------
// Assumption scope disclosure
// ---------------------------------------------------------------------------

test("assumption scope disclosure is derived from assumptions.used[]", async () => {
  const data = await available();
  const row = data.rows[0];
  assert.ok(row);
  assert.ok(row.assumptionAppliesTo.length > 0);

  // Every scope string comes straight from the verified route result.
  const route = await directRoute(data, row.destinationMarketId);
  assert.deepEqual(
    route.assumptions.used.map((used) => ({
      id: used.id,
      appliesTo: used.appliesTo,
    })),
    row.assumptionAppliesTo,
  );
});

test("Lasalgaon assumption scope is visible", async () => {
  const data = await available();
  const scopes = new Set(
    data.rows.flatMap((row) =>
      row.assumptionAppliesTo.map((assumption) => assumption.appliesTo),
    ),
  );

  const marketScoped = [...scopes].filter((scope) =>
    /Lasalgaon APMC|market schedule rate/i.test(scope),
  );
  assert.ok(marketScoped.length >= 5, [...scopes].join(" | "));

  assert.match(TABLE_SOURCE, /market schedule rate/);
  assert.match(TABLE_SOURCE, /not observed destination charges/);
  assert.match(CONTEXT_SOURCE, /Lasalgaon APMC/);
  assert.match(
    CONTEXT_SOURCE,
    /not observed destination charges at every/,
  );
});

test("supervision is disclosed as a model rate, not a statutory ceiling", async () => {
  const data = await available();
  const scope = data.rows[0]?.assumptionAppliesTo.find(
    (assumption) => assumption.id === SUPERVISION_ID,
  );
  assert.ok(scope);

  assert.match(scope.appliesTo, /five paise per hundred rupees model rate/);
  assert.match(scope.appliesTo, /model rate/);
  assert.equal(
    /statutory (maximum|ceiling|cap)/i.test(scope.appliesTo),
    false,
    "the disclosed scope must not call 5 bps the statutory ceiling",
  );
});

// ---------------------------------------------------------------------------
// Multi grade ambiguity
// ---------------------------------------------------------------------------

test("multi grade Jamkhed ambiguity is rejected, never collapsed", async () => {
  // Jamkhed red gram exposes FAQ and Non-FAQ. The Overview context is scoped
  // to the Nashik district, so Jamkhed is outside it: the loader must report
  // that honestly rather than silently picking a grade.
  const result = await await loadOverviewOpportunities(
    OVERVIEW_DEFAULT_ORIGIN_ID,
    RED_GRAM,
    OVERVIEW_DEFAULT_QUANTITY_KG,
    "modal",
    "Local",
  );

  assert.ok(["empty", "unavailable"].includes(result.status));
  assert.equal(result.rows.length, 0);
  assert.equal(result.recommendedRank, 0);
  assert.equal(result.verificationPassed, false);
  assert.equal(result.selectionBasis, null);

  // The comparison engine refuses the ambiguous grade outright, with the same
  // error semantics the repository and economics layers use.
  await assert.rejects(
    async () =>
      await compareRouteDestinations({
        originMarketId: OVERVIEW_DEFAULT_ORIGIN_ID,
        commodityId: RED_GRAM,
        quantityKg: OVERVIEW_DEFAULT_QUANTITY_KG,
        destinationMarketIds: [
          "mkt-maharashtra-ahilyanagar-apmc-jamkhed-33b4b499b2",
          "mkt-maharashtra-solapur-apmc-solapur-8d4dd1e726",
        ],
      }),
    (error: unknown) => {
      assert.equal(
        (error as { code?: string }).code,
        "PRICE_SELECTION_AMBIGUOUS",
      );
      return true;
    },
  );

  // The repository also refuses, rather than averaging the two grades.
  assert.throws(
    () =>
      marketRepository.getLatestPriceObservation(
        "mkt-maharashtra-ahilyanagar-apmc-jamkhed-33b4b499b2",
        RED_GRAM,
      ),
    (error: unknown) => {
      assert.equal(
        (error as { code?: string }).code,
        "PRICE_SELECTION_AMBIGUOUS",
      );
      return true;
    },
  );
});

test("no grade is silently selected for an ambiguous commodity", async () => {
  const explicit = await await loadOverviewOpportunities(
    OVERVIEW_DEFAULT_ORIGIN_ID,
    RED_GRAM,
    OVERVIEW_DEFAULT_QUANTITY_KG,
    "modal",
    "FAQ",
  );

  if (explicit.status === "available") {
    assert.deepEqual(
      [...new Set(explicit.rows.map((row) => row.grade))],
      ["FAQ"],
    );
  }

  const defaultOnion = await available();
  assert.deepEqual(
    [...new Set(defaultOnion.rows.map((row) => row.grade))],
    ["Local"],
  );
  // Never an averaged or invented grade.
  for (const row of defaultOnion.rows) {
    assert.ok(row.grade.length > 0);
  }
});

// ---------------------------------------------------------------------------
// Empty and unavailable states
// ---------------------------------------------------------------------------

test("unknown commodity yields no validated route opportunity", async () => {
  const result = await await loadOverviewOpportunities(
    OVERVIEW_DEFAULT_ORIGIN_ID,
    "cmd-not-a-real-commodity",
  );

  assert.equal(result.status, "unavailable");
  assert.match(
    result.reason ?? "",
    /could not be resolved/,
  );
  assert.equal(result.rows.length, 0);
  assert.equal(result.recommendedRank, 0);
  assert.equal(result.selectionBasis, null);
  assert.equal(result.verificationPassed, false);
});

test("unknown origin is reported rather than zeroed", async () => {
  const result = await await loadOverviewOpportunities(
    "mkt-not-a-real-origin",
    OVERVIEW_DEFAULT_COMMODITY_ID,
  );

  assert.equal(result.status, "unavailable");
  assert.match(result.reason ?? "", /could not be resolved/);
  assert.equal(result.rows.length, 0);
  assert.equal(result.recommendedRank, 0);
  assert.equal(result.verificationPassed, false);
});

test("a commodity with no district candidates never renders a fake ranking", async () => {
  const rice = await await loadOverviewOpportunities(
    OVERVIEW_DEFAULT_ORIGIN_ID,
    "cmd-rice-1009-kar-f910c2bae2",
  );

  assert.equal(rice.rows.length, 0);
  assert.equal(rice.recommendedRank, 0);
  assert.equal(rice.selectionBasis, null);
  assert.ok(["empty", "unavailable"].includes(rice.status));
});

// ---------------------------------------------------------------------------
// Determinism and boundaries
// ---------------------------------------------------------------------------

test("repeated opportunity loading is identical", async () => {
  const first = await await loadOverviewOpportunities();
  const second = await await loadOverviewOpportunities();
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.equal(first.rows.length, 4);
});

test("no hardcoded route numbers appear in the new modules", () => {
  for (const [name, source] of [
    ["overview-data", OVERVIEW_DATA_SOURCE],
    ["opportunity-table", TABLE_SOURCE],
    ["snapshot-context", CONTEXT_SOURCE],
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
      /\b28_?660\b|\b48_?969\b/.test(source),
      false,
      `${name} must not embed a distance`,
    );
    assert.equal(
      /2026-12-11|2026-12/.test(source),
      false,
      `${name} must not embed a snapshot date`,
    );
  }

  // Presentational components must not name destination ids at all.
  for (const [name, source] of [
    ["opportunity-table", TABLE_SOURCE],
    ["snapshot-context", CONTEXT_SOURCE],
  ]) {
    assert.equal(source.includes(SINNER), false, `${name}`);
    assert.equal(source.includes(LASALGAON), false, `${name}`);
  }
});

test("no external network call happens while loading opportunity data", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
    calls += 1;
    throw new Error(`Unexpected network call to ${String(args[0])}`);
  }) as typeof fetch;

  try {
    const onion = await await loadOverviewOpportunities();
    assert.equal(onion.status, "available");
    const gram = await await loadOverviewOpportunities(
      OVERVIEW_DEFAULT_ORIGIN_ID,
      RED_GRAM,
      OVERVIEW_DEFAULT_QUANTITY_KG,
      "modal",
      "Local",
    );
    assert.ok(["unavailable", "empty", "available"].includes(gram.status));
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(calls, 0);
});

test("numeric content never depends on a clock or randomness", () => {
  for (const [name, source] of [
    ["overview-data", OVERVIEW_DATA_SOURCE],
    ["opportunity-table", TABLE_SOURCE],
  ]) {
    assert.equal(source.includes("Math.random"), false, `${name}`);
    assert.equal(source.includes("Date.now"), false, `${name}`);
    assert.equal(source.includes("new Date("), false, `${name}`);
    assert.equal(source.includes("performance.now"), false, `${name}`);
  }

  // The context panel uses a clock only for freshness, and reuses the shared
  // snapshot freshness module rather than its own age maths.
  assert.match(CONTEXT_SOURCE, /getSnapshotFreshness/);
  assert.match(CONTEXT_SOURCE, /useSyncExternalStore/);
  assert.equal(CONTEXT_SOURCE.includes("Math.random"), false);
});

test("the loader reads only the repository and the comparison engine", () => {
  assert.match(OVERVIEW_DATA_SOURCE, /marketRepository/);
  assert.match(OVERVIEW_DATA_SOURCE, /compareRouteDestinations/);
  assert.match(OVERVIEW_DATA_SOURCE, /calculateRouteEconomics/);

  for (const source of [TABLE_SOURCE, CONTEXT_SOURCE]) {
    assert.equal(source.includes("marketRepository"), false);
    assert.equal(source.includes("market-snapshot.json"), false);
    assert.equal(source.includes("compareRouteDestinations"), false);
    assert.equal(source.includes("calculateRouteEconomics"), false);
    assert.equal(/readFileSync|node:fs/.test(source), false);
  }
});

test("presentational components receive serialisable data only", async () => {
  const data = await await loadOverviewOpportunities();
  const roundTripped = JSON.parse(JSON.stringify(data));
  assert.deepEqual(roundTripped, data);

  for (const row of data.rows) {
    assert.equal(Object.hasOwn(row, "route"), false, "no nested route object");
    assert.equal(Object.hasOwn(row, "market"), false, "no nested market object");
    assert.equal(Object.hasOwn(row, "source"), false, "no nested source object");
  }
});

// ---------------------------------------------------------------------------
// Accessibility and structure
// ---------------------------------------------------------------------------

test("the opportunity table is a semantic table with scoped headers", () => {
  assert.match(TABLE_SOURCE, /<table/);
  assert.match(TABLE_SOURCE, /<caption/);
  assert.match(TABLE_SOURCE, /<thead/);
  assert.match(TABLE_SOURCE, /<tbody/);
  assert.match(TABLE_SOURCE, /scope="col"/);
  assert.equal(
    (TABLE_SOURCE.match(/scope="col"/g) ?? []).length,
    9,
    "nine declared columns",
  );
});

test("recommendation status is not communicated by colour alone", () => {
  assert.match(TABLE_SOURCE, /Recommended route/);
  assert.match(TABLE_SOURCE, /Highest seller net realization/);
  assert.match(TABLE_SOURCE, /variant="action"/);
  assert.equal(TABLE_SOURCE.includes("AI recommends"), false);
});

test("units are visible as text in every money column", () => {
  assert.match(TABLE_SOURCE, /₹\/quintal/);
  assert.match(TABLE_SOURCE, /₹\/kg/);
  assert.match(TABLE_SOURCE, />km</);
  assert.match(TABLE_SOURCE, />₹</);
});

test("details provenance is keyboard accessible and has visible focus", () => {
  assert.match(TABLE_SOURCE, /<details/);
  assert.match(TABLE_SOURCE, /<summary/);
  assert.match(TABLE_SOURCE, /focus-visible:outline-action/);
  assert.match(TABLE_SOURCE, /cursor-pointer/);

  const globals = readFileSync(
    new URL("../app/globals.css", import.meta.url),
    "utf8",
  );
  assert.match(globals, /focus-visible/);
});

test("the table scrolls horizontally without destroying columns", () => {
  assert.match(TABLE_SOURCE, /overflow-x-auto/);
  assert.match(TABLE_SOURCE, /min-w-\[860px\]/);
  assert.equal((TABLE_SOURCE.match(/scope="col"/g) ?? []).length, 9);
});

test("the context panel exposes provenance without raw payloads", () => {
  assert.match(CONTEXT_SOURCE, /<dl/);
  assert.match(CONTEXT_SOURCE, /<dt/);
  assert.match(CONTEXT_SOURCE, /<dd/);
  assert.equal(
    CONTEXT_SOURCE.includes("market-snapshot.json"),
    false,
    "no raw payload access",
  );
});

test("the context panel uses neutral language for valid data", () => {
  assert.match(
    CONTEXT_SOURCE,
    /Economics use versioned benchmark assumptions where destination/,
  );
  assert.equal(CONTEXT_SOURCE.includes('variant="danger"'), false);
});

// ---------------------------------------------------------------------------
// Cross layer
// ---------------------------------------------------------------------------

test("cross layer: Overview rows equal the comparison engine exactly", async () => {
  const data = await available();
  const direct = await engineComparison(data);

  assert.equal(direct.candidates.length, data.rows.length);

  for (let index = 0; index < direct.candidates.length; index += 1) {
    const candidate = direct.candidates[index];
    const row = data.rows[index];
    assert.ok(candidate && row);

    assert.equal(candidate.rank, row.rank);
    assert.equal(candidate.route.destination.id, row.destinationMarketId);
    assert.equal(candidate.route.destination.name, row.destinationMarketName);
    assert.equal(candidate.route.price.paisePerQtl, row.pricePaisePerQtl);
    assert.equal(candidate.route.distance.metres, row.distanceMetres);
    assert.equal(
      candidate.route.totalSellerBorneCostPaise,
      row.sellerBorneCostPaise,
    );
    assert.equal(
      candidate.route.netRealizationPaise,
      row.netRealizationPaise,
    );
    assert.equal(candidate.route.netPerKg.roundedPaise, row.netPerKgPaise);
    assert.equal(candidate.evidence.level, row.evidenceLevel);
  }
});

test("cross layer: destination selection is structural, not hand picked", async () => {
  const data = await available();
  const originDistrict = marketRepository.getMarketById(
    data.context.originMarketId,
  ).district;

  for (const row of data.rows) {
    const market = marketRepository.getMarketById(row.destinationMarketId);
    assert.equal(market.district, originDistrict, row.destinationMarketName);
  }

  const districtCandidates = marketRepository
    .getPriceObservations({ commodityId: data.context.commodityId })
    .filter((observation) => {
      const market = marketRepository.getMarketById(observation.marketId);
      return market.district === originDistrict;
    })
    .map((observation) => observation.marketId);

  assert.ok(districtCandidates.length >= 2);
  assert.ok(districtCandidates.includes(SINNER));
  assert.ok(districtCandidates.includes(LASALGAON));

  // The chosen set is the nearest distinct coordinate pairs, deterministic
  // across runs, so no run-specific state can change the table.
  const again = await await loadOverviewOpportunities();
  assert.equal(
    again.rows.map((row) => row.destinationMarketId).join(","),
    data.rows.map((row) => row.destinationMarketId).join(","),
  );
});

test("cross layer: evidence verification passed for the rendered table", async () => {
  const data = await available();

  assert.equal(data.verificationPassed, true);
  assert.deepEqual(data.verificationFailedCheckIds, []);

  const direct = await engineComparison(data);
  assert.equal(direct.verification.passed, true);
  assert.deepEqual(direct.verification.failedCheckIds, []);
  assert.equal(data.candidateCountConsidered, data.rows.length);
});

// ---------------------------------------------------------------------------
// Candidate scope disclosure
// ---------------------------------------------------------------------------

test("candidate scope is stated as the nearest four validated markets", async () => {
  const data = await available();

  assert.equal(data.candidatePoolSize, 11, "eligible Nashik pool before the cap");
  assert.equal(data.candidateCountConsidered, 4, "destinations actually compared");
  assert.ok(data.candidatePoolSize > data.candidateCountConsidered);

  assert.match(TABLE_SOURCE, /Candidate scope:/);
  assert.match(
    TABLE_SOURCE,
    /highest\s+seller net realization in this candidate set, not across all/i,
  );
  assert.match(
    TABLE_SOURCE,
    /Highest seller net realization in this candidate set/,
  );
});

test("the recommendation label cannot be presented as global", async () => {
  const data = await available();
  const direct = await engineComparison(data);

  // The engine itself ranks only the four requested destinations, so the
  // recommendation is a statement about those four, never about the district.
  assert.equal(direct.candidates.length, 4);
  assert.equal(data.rows.length, 4);
  assert.equal(
    direct.request.destinationMarketIds.length,
    4,
    "the engine never saw more than four destinations",
  );

  // A higher-net market that was excluded by the nearest-four cap must not be
  // reachable through the rendered recommendation.
  const excluded = (await eligiblePool(data)).filter(
    (marketId) =>
      !data.rows.some((row) => row.destinationMarketId === marketId),
  );
  assert.ok(excluded.length > 0, "the cap must exclude eligible markets");

  // Eligible markets excluded by the cap: the recommendation is by construction a
  // statement about the compared set, never about the whole district pool.
  assert.equal(excluded.length, 7, "seven eligible markets are excluded");

  // In the current snapshot the rank-1 destination happens to out-realize all
  // seven excluded markets, so the cap does not change the answer today. That is
  // precisely why the scope must be stated explicitly: without it the table
  // would be indistinguishable from a global optimisation claim.
  const recommendedNet = data.rows[0]?.netRealizationPaise ?? 0;
  const higherElsewhere: string[] = [];
  for (const marketId of excluded) {
    try {
      const route = await calculateRouteEconomics({
        originMarketId: data.context.originMarketId,
        destinationMarketId: marketId,
        commodityId: data.context.commodityId,
        quantityKg: data.context.quantityKg,
      });
      if (route.netRealizationPaise > recommendedNet) {
        higherElsewhere.push(marketId);
      }
    } catch {
      // Unresolvable routes are excluded.
    }
  }
  assert.equal(
    higherElsewhere.length,
    0,
    "current data: no excluded market out-realizes the recommendation",
  );

  // The component never uses an unqualified superlative.
  const unqualified = TABLE_SOURCE.match(
    /Highest seller net realization(?! in this candidate set)/,
  );
  assert.equal(
    unqualified,
    null,
    "every superlative must be scoped to the candidate set",
  );
  assert.equal(TABLE_SOURCE.includes("globally"), false);
  assert.match(TABLE_SOURCE, /not across all/);
  assert.match(TABLE_SOURCE, /markets\. Selection basis/);
});

test("the table states the candidate scope in plain words", () => {
  assert.match(TABLE_SOURCE, /Candidate scope:/);
  assert.match(TABLE_SOURCE, /not across all/);
  assert.match(TABLE_SOURCE, /context\.originDistrict\} markets/);
  assert.match(TABLE_SOURCE, /nearest validated markets/);
  assert.match(TABLE_SOURCE, /nearest\s+validated markets of/);
});

// ---------------------------------------------------------------------------
// Coordinate deduplication audit
// ---------------------------------------------------------------------------

test("real eligible Nashik pool is eleven markets before the cap", async () => {
  const data = await available();
  const pool = await eligiblePool(data);

  // Thirteen Nashik-district Onion/Red markets exist; two of them (APMC Devala
  // and APMC Umrane) have no validated coordinate record, so the eligible pool
  // is eleven.
  assert.equal(pool.length, 11);
  assert.equal(data.candidatePoolSize, pool.length);
  assert.equal(data.candidateCountConsidered, 4);
  assert.ok(data.candidatePoolSize > data.candidateCountConsidered);
});

test("coordinate deduplication is removed so distinct markets survive", async () => {
  const data = await available();
  const names = data.rows.map((row) => row.destinationMarketName);

  // The current snapshot has three distinct Lasalgaon market records on one
  // coordinate pair. Deduplicating by coordinates dropped two of them, so the
  // loader preserves market identity by market id.
  const rawLoader = readFileSync(
    new URL("../components/overview/overview-data.ts", import.meta.url),
    "utf8",
  );
  assert.equal(OVERVIEW_DATA_SOURCE.includes("byPoint"), false);
  assert.match(rawLoader, /Market identity is the market id/);
  assert.match(rawLoader, /coordinate deduplication/);

  // Both Lasalgaon records in the nearest four survive as separate rows.
  const lasalgaonRows = data.rows.filter((row) =>
    row.destinationMarketName.includes("Lasalgaon"),
  );
  assert.equal(lasalgaonRows.length, 2, names.join(", "));
  assert.equal(
    new Set(lasalgaonRows.map((row) => row.destinationMarketId)).size,
    2,
    "each Lasalgaon record keeps its own market id",
  );
  assert.equal(
    new Set(data.rows.map((row) => row.observationId)).size,
    data.rows.length,
    "each row is its own observation",
  );
});

test("distinct markets sharing coordinates remain separate candidates", async () => {
  const data = await available();

  const byCoordinates = new Map<string, string[]>();
  for (const row of data.rows) {
    const route = await calculateRouteEconomics({
      originMarketId: data.context.originMarketId,
      destinationMarketId: row.destinationMarketId,
      commodityId: data.context.commodityId,
      quantityKg: data.context.quantityKg,
    });
    const key = `${route.destination.latitude}|${route.destination.longitude}`;
    if (!byCoordinates.has(key)) {
      byCoordinates.set(key, []);
    }
    byCoordinates.get(key)?.push(row.destinationMarketId);
  }

  const shared = [...byCoordinates.values()].filter((ids) => ids.length > 1);
  assert.equal(shared.length, 1, "one shared coordinate pair in the selection");
  assert.equal(shared[0]?.length, 2, "two distinct markets on it");

  // They are distinct markets with distinct observations, not duplicates.
  for (const marketId of shared[0] ?? []) {
    const observations = marketRepository.getPriceObservations({
      marketId,
      commodityId: data.context.commodityId,
    });
    assert.equal(observations.length, 1);
    const row = data.rows.find(
      (item) => item.destinationMarketId === marketId,
    );
    assert.ok(row);
    assert.equal(row.observationId, observations[0]?.id);
  }
});

test("no real market is removed from the eligible pool by selection", async () => {
  const data = await available();

  // Every rendered market is a real, distinct snapshot market.
  for (const row of data.rows) {
    const market = marketRepository.getMarketById(row.destinationMarketId);
    assert.equal(market.district, data.context.originDistrict);
    assert.ok(market.name.length > 0);
  }

  // The pool size is the count of distinct eligible market ids, so nothing was
  // collapsed before the nearest-few cap.
  const poolIds = new Set(await eligiblePool(data));
  assert.equal(poolIds.size, 11);
  assert.equal(data.candidatePoolSize, poolIds.size);
  assert.ok(data.candidateCountConsidered <= data.candidatePoolSize);

  // The two unresolved Nashik Onion markets must stay out of the pool rather
  // than being counted and then silently dropped.
  const unresolved = [
    "mkt-maharashtra-nashik-apmc-devala-4cc3f231de",
    "mkt-maharashtra-nashik-apmc-umrane-5b0b06fc0",
  ];
  for (const marketId of unresolved) {
    assert.equal(poolIds.has(marketId), false, marketId);
  }
});