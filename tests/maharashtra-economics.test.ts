import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateRouteEconomics,
} from "../lib/economics/route.ts";
import {
  resolveAssumption,
} from "../lib/market/market-charge-resolution.ts";
import {
  assumptionRegistry,
  getAssumption,
} from "../lib/economics/assumptions.ts";
import marketSnapshotJson from "../data/market-snapshot.json" with { type: "json" };
import marketEconomicsJson from "../data/market-economics.json" with { type: "json" };
import commodityTaxonomyJson from "../data/commodity-taxonomy.json" with { type: "json" };

const SNAPSHOT = marketSnapshotJson as {
  markets: Array<{ id: string; name: string; district: string; state: string }>;
};
const MAHARASSETRA_MARKETS = SNAPSHOT.markets.filter((m) => m.state === "Maharashtra");
const LASALGAON = "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b";
const NASIK = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";
const SINNER = "mkt-maharashtra-nashik-apmc-sinner-baea073944";
const YEOLA = "mkt-maharashtra-nashik-apmc-yeola-2aa55a40f2";
const AKLUJ = "mkt-maharashtra-solapur-apmc-akluj-5ce0b5c769";
const HINGNA = "mkt-maharashtra-nagpur-apmc-hingna-9cb35b079d";
const KAMTHI = "mkt-maharashtra-nagpur-apmc-kamthi-d1cd5f2bf1";
const SOLAPUR = "mkt-maharashtra-solapur-apmc-solapur-8d4dd1e726";
const AMRAVATI = "mkt-maharashtra-amarawati-apmc-daryapur-e982b16952";
const KHED = "mkt-maharashtra-pune-apmc-khed-c0ae8081df";

const ONION_RED = "cmd-onion-red-4d86651905";
const TOMATO_OTHER = "cmd-tomato-other-516c89d7d5";
const POTATO_OTHER = "cmd-potato-other-5756bc2f37";
const POMEGRANATE_OTHER = "cmd-pomegranate-other-7de043f800";
const GRAPES_OTHER = "cmd-grapes-other-ec169a043c";
const ORANGE_OTHER = "cmd-orange-other-5f9b13615b";

const BASE_REQUEST = {
  originMarketId: NASIK,
  destinationMarketId: LASALGAON,
  commodityId: ONION_RED,
  quantityKg: 10_000,
};

// ---------------------------------------------------------------------------
// Maharashtra market universe
// ---------------------------------------------------------------------------

test("Maharashtra market universe is derived from snapshot", () => {
  const count = MAHARASSETRA_MARKETS.length;
  assert.ok(count > 0, "Must have Maharashtra markets");
  assert.ok(
    MAHARASSETRA_MARKETS.every((m) => m.state === "Maharashtra"),
    "All must be Maharashtra"
  );
  console.log("Maharashtra market count:", count);
});

test("market economics registry covers every Maharashtra market", () => {
  const registry = marketEconomicsJson as {
    markets: Array<{ marketId: string; coverageStatus: string }>;
  };
  const registryIds = new Set(registry.markets.map((r) => r.marketId));
  const snapshotIds = new Set(MAHARASSETRA_MARKETS.map((m) => m.id));

  for (const id of snapshotIds) {
    assert.ok(
      registryIds.has(id),
      `Market ${id} missing from economics registry`
    );
  }

  assert.equal(registry.markets.length, MAHARASSETRA_MARKETS.length);
});

// ---------------------------------------------------------------------------
// No Lasalgaon fallback
// ---------------------------------------------------------------------------

test("no market silently inherits Lasalgaon commission rate", async () => {
  // SINNER has no market-specific override, so it should NOT get Lasalgaon's
  // 4% commission as farmer-borne. Commission is buyer-borne per current law.
  const route = await calculateRouteEconomics({
    ...BASE_REQUEST,
    destinationMarketId: SINNER,
    commodityId: ONION_RED,
  });

  const commission = route.costLines.find(
    (line) => line.assumptionId === "commission-adati-maharashtra",
  );
  assert.ok(commission, "Commission line must exist");
  assert.equal(commission.payer, "buyer_trader");
  assert.equal(commission.deductedFromSellerNet, false);
  assert.equal(commission.source, "official_benchmark");
});

test("Lasalgaon keeps exact market schedule, not used as fallback", async () => {
  const lasalgaonRoute = await calculateRouteEconomics({
    ...BASE_REQUEST,
    destinationMarketId: LASALGAON,
    commodityId: ONION_RED,
  });

  const lasalgaonCommission = lasalgaonRoute.costLines.find(
    (line) => line.assumptionId === "commission-adati-maharashtra",
  );
  assert.ok(lasalgaonCommission);
  assert.equal(lasalgaonCommission.source, "market_schedule");
  assert.equal(lasalgaonCommission.payer, "buyer_trader");
  assert.equal(lasalgaonCommission.deductedFromSellerNet, false);

  // A different market (YEOLA) must not have the same source as Lasalgaon
  const yeolaRoute = await calculateRouteEconomics({
    ...BASE_REQUEST,
    destinationMarketId: YEOLA,
    commodityId: ONION_RED,
  });

  const yeolaCommission = yeolaRoute.costLines.find(
    (line) => line.assumptionId === "commission-adati-maharashtra",
  );
  assert.ok(yeolaCommission);
  assert.equal(yeolaCommission.source, "official_benchmark");
  assert.notEqual(yeolaCommission.source, "market_schedule");
});

// ---------------------------------------------------------------------------
// Commission payer logic (buyer-borne per current Maharashtra law)
// ---------------------------------------------------------------------------

test("commission is buyer-borne and not deducted from farmer net", async () => {
  const route = await calculateRouteEconomics(BASE_REQUEST);
  const commission = route.costLines.find(
    (line) => line.assumptionId === "commission-adati-maharashtra",
  );
  assert.ok(commission);
  assert.equal(commission.payer, "buyer_trader");
  assert.equal(commission.farmerNetEffect, "no_deduction");
  assert.equal(commission.deductedFromSellerNet, false);
});

test("buyer borne charges are excluded from seller net", async () => {
  const route = await calculateRouteEconomics(BASE_REQUEST);
  const buyerBorne = route.costLines.filter(
    (line) => line.payer === "buyer_trader",
  );
  for (const line of buyerBorne) {
    assert.equal(line.deductedFromSellerNet, false);
  }
  assert.equal(
    route.totalSellerBorneCostPaise +
      route.totalBuyerBorneCostPaise,
    route.costLines.reduce((sum, line) => sum + line.amountPaise, 0),
  );
});

// ---------------------------------------------------------------------------
// Charge resolution priority
// ---------------------------------------------------------------------------

test("exact market schedule overrides statewide default for Lasalgaon", async () => {
  const route = await calculateRouteEconomics({
    ...BASE_REQUEST,
    destinationMarketId: LASALGAON,
    commodityId: ONION_RED,
  });

  const hamali = route.costLines.find(
    (line) => line.assumptionId === "loading-hamali-lasalgaon",
  );
  assert.ok(hamali);
  assert.equal(hamali.source, "market_schedule");
  assert.equal(hamali.amountPaise, 340 * 100); // 340 paise/quintal x 100 quintals
});

test("market without exact schedule falls back to statewide or benchmark", async () => {
  const route = await calculateRouteEconomics({
    ...BASE_REQUEST,
    destinationMarketId: HINGNA,
    commodityId: ONION_RED,
  });

  const commission = route.costLines.find(
    (line) => line.assumptionId === "commission-adati-maharashtra",
  );
  assert.ok(commission);
  // HINGNA has no market-specific override -> benchmark
  assert.equal(commission.source, "official_benchmark");
});

// ---------------------------------------------------------------------------
// Date aware schedule selection
// ---------------------------------------------------------------------------

test("route respects price observation date for economic context", async () => {
  const route = await calculateRouteEconomics({
    ...BASE_REQUEST,
    priceSelection: { field: "modal", date: "2026-12-11" },
  });
  assert.equal(route.price.date, "2026-12-11");
});

// ---------------------------------------------------------------------------
// Unresolved charges remain unresolved
// ---------------------------------------------------------------------------

test("markets without exact schedule have unresolved charge types", () => {
  const registry = marketEconomicsJson as {
    markets: Array<{ marketId: string; unresolvedChargeTypes: string[]; coverageStatus: string }>;
  };
  const hingna = registry.markets.find((r) => r.marketId === HINGNA);
  assert.ok(hingna, "Hingna must be in registry");
  assert.ok(
    hingna.unresolvedChargeTypes.length > 0,
    "Hingna must have unresolved charge types"
  );
  assert.ok(
    hingna.unresolvedChargeTypes.includes("commission"),
    "Commission must be unresolved for Hingna"
  );
});

// ---------------------------------------------------------------------------
// Source provenance
// ---------------------------------------------------------------------------

test("every cost line carries source provenance", async () => {
  const route = await calculateRouteEconomics(BASE_REQUEST);
  for (const line of route.costLines) {
    assert.ok(line.source, `Cost line ${line.assumptionId} must have source`);
    assert.ok(
      ["market_schedule", "statewide_rule", "official_benchmark", "model_assumption", "unresolved"].includes(line.source),
      `Invalid source ${line.source} for ${line.assumptionId}`
    );
  }
});

// ---------------------------------------------------------------------------
// Commodity taxonomy
// ---------------------------------------------------------------------------

test("commodity taxonomy is deterministic", () => {
  const taxonomy = commodityTaxonomyJson as {
    taxonomy: Record<string, string[]>;
  };
  for (const [className, ids] of Object.entries(taxonomy.taxonomy)) {
    const seen = new Set<string>();
    for (const id of ids) {
      assert.ok(!seen.has(id), `Commodity ${id} duplicated in ${className}`);
      seen.add(id);
    }
  }
  const allIds = new Set<string>();
  for (const ids of Object.values(taxonomy.taxonomy)) {
    for (const id of ids) {
      allIds.add(id);
    }
  }
  assert.ok(allIds.size > 0, "Taxonomy must have mappings");
});

test("tomato is classified as vegetable", () => {
  const taxonomy = commodityTaxonomyJson as {
    taxonomy: Record<string, string[]>;
  };
  const vegetableIds = taxonomy.taxonomy.vegetable ?? [];
  assert.ok(vegetableIds.includes(TOMATO_OTHER), "Tomato must be vegetable");
});

test("onion is classified as bulb", () => {
  const taxonomy = commodityTaxonomyJson as {
    taxonomy: Record<string, string[]>;
  };
  const bulbIds = taxonomy.taxonomy.bulb ?? [];
  assert.ok(bulbIds.includes(ONION_RED), "Onion must be bulb");
});

test("grapes is classified as fruit", () => {
  const taxonomy = commodityTaxonomyJson as {
    taxonomy: Record<string, string[]>;
  };
  const fruitIds = taxonomy.taxonomy.fruit ?? [];
  assert.ok(fruitIds.includes(GRAPES_OTHER), "Grapes must be fruit");
});

test("orange is classified as fruit", () => {
  const taxonomy = commodityTaxonomyJson as {
    taxonomy: Record<string, string[]>;
  };
  const fruitIds = taxonomy.taxonomy.fruit ?? [];
  assert.ok(fruitIds.includes(ORANGE_OTHER), "Orange must be fruit");
});

test("potato is classified as tuber", () => {
  const taxonomy = commodityTaxonomyJson as {
    taxonomy: Record<string, string[]>;
  };
  const tuberIds = taxonomy.taxonomy.tuber ?? [];
  assert.ok(tuberIds.includes(POTATO_OTHER), "Potato must be tuber");
});

// ---------------------------------------------------------------------------
// Payer logic for all charge types
// ---------------------------------------------------------------------------

test("every charge has explicit payer and farmer net effect", async () => {
  const route = await calculateRouteEconomics(BASE_REQUEST);
  for (const line of route.costLines) {
    assert.ok(
      ["farmer_seller", "buyer_trader", "not_applicable"].includes(line.payer),
      `${line.assumptionId} must have valid payer`
    );
    assert.ok(
      ["deduct", "no_deduction", "not_applicable"].includes(line.farmerNetEffect),
      `${line.assumptionId} must have valid farmerNetEffect`
    );
    // Buyer-borne must never be deducted
    if (line.payer === "buyer_trader") {
      assert.equal(line.deductedFromSellerNet, false);
      assert.equal(line.farmerNetEffect, "no_deduction");
    }
    // Farmer deduction requires farmer_seller + deduct
    if (line.deductedFromSellerNet) {
      assert.equal(line.payer, "farmer_seller");
      assert.equal(line.farmerNetEffect, "deduct");
    }
  }
});

// ---------------------------------------------------------------------------
// Net realization invariant
// ---------------------------------------------------------------------------

test("net realization equals gross minus seller borne costs", async () => {
  const route = await calculateRouteEconomics(BASE_REQUEST);
  assert.equal(
    route.netRealizationPaise,
    route.grossSaleValuePaise - route.totalSellerBorneCostPaise,
  );
  assert.ok(route.netRealizationPaise >= 0);
});

// ---------------------------------------------------------------------------
// Source registry verification
// ---------------------------------------------------------------------------

test("assumption registry has valid entries", () => {
  for (const assumption of assumptionRegistry.assumptions) {
    assert.ok(assumption.id, "Assumption must have id");
    assert.ok(assumption.sourceUrl, "Assumption must have source URL");
    assert.ok(assumption.sourceTitle, "Assumption must have source title");
    assert.ok(assumption.effectiveDate, "Assumption must have effective date");
    assert.ok(
      ["farmer_seller", "buyer_trader", "not_applicable"].includes(assumption.costBearer),
      `${assumption.id} must have valid costBearer`
    );
    // Buyer-borne cannot be deducted
    if (assumption.costBearer === "buyer_trader") {
      assert.equal(assumption.farmerNetEffect, "no_deduction");
    }
  }
});
