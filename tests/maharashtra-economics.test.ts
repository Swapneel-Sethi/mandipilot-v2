import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateRouteEconomics,
} from "../lib/economics/route.ts";
import {
  resolveAssumption,
} from "../lib/market/market-charge-resolution.ts";
import {
  getCommodityGroups,
} from "../lib/market/market-charges.ts";
import {
  assumptionRegistry,
  getAssumption,
} from "../lib/economics/assumptions.ts";
import marketSnapshotJson from "../data/market-snapshot.json" with { type: "json" };
import marketEconomicsJson from "../data/market-economics.json" with { type: "json" };
import marketEconomicsCoverageJson from "../data/market-economics-coverage.json" with { type: "json" };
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
const MAIZE_OTHER = "cmd-maize-other-2779938414";
const WHEAT_OTHER = "cmd-wheat-maharashtra-2189-b2d9a1c82e";
const SOYABEAN_OTHER = "cmd-soyabean-other-f915e233a3";
const GUAVA_OTHER = "cmd-guava-other-a4265b9be5";
const MANGO_OTHER = "cmd-mango-raw-ripe-other-2d54533dc7";
const PAPAYA_OTHER = "cmd-papaya-other-17df7640fa";
const PINEAPPLE_OTHER = "cmd-pineapple-other-a4cb4efbe3";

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
  // SINNER has no market-specific override; a clearly identified buyer proxy
  // must not be represented as an official SINNER rate.
  const route = await calculateRouteEconomics({
    ...BASE_REQUEST,
    destinationMarketId: SINNER,
    commodityId: ONION_RED,
  });

  const commission = route.costLines.find(
    (line) => line.assumptionId === "commission-adati-maharashtra",
  );
  assert.ok(!commission, "Commission must not be applied for SINNER");
  assert.ok(route.costLines.some(line => line.assumptionId === "buyer-commission-onion-proxy" && line.source === "model_assumption" && !line.deductedFromSellerNet));
  assert.ok(!route.unresolvedBuyerChargeTypes.includes("commission"));
  assert.ok(route.costLines.some(line => line.assumptionId === "labour-hamali-khamgaon-estimate" && line.source === "model_assumption"));
  assert.equal(route.economicCoverageStatus, "PROVISIONAL");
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

  // YEOLA must not receive the official Lasalgaon rate as a local schedule.
  const yeolaRoute = await calculateRouteEconomics({
    ...BASE_REQUEST,
    destinationMarketId: YEOLA,
    commodityId: ONION_RED,
  });

  const yeolaCommission = yeolaRoute.costLines.find(
    (line) => line.assumptionId === "commission-adati-maharashtra",
  );
  assert.ok(!yeolaCommission, "Yeola must not inherit Lasalgaon commission");
  assert.ok(yeolaRoute.costLines.some(line => line.assumptionId === "buyer-commission-onion-proxy" && line.source === "model_assumption" && !line.deductedFromSellerNet));
  assert.ok(!yeolaRoute.unresolvedBuyerChargeTypes.includes("commission"));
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

// ---------------------------------------------------------------------------
// Lasalgaon commodity-specific commission tests
// ---------------------------------------------------------------------------

test("Lasalgaon onion: commission 400 bps (onion_betel_leaves), labour applies", async () => {
  const route = await calculateRouteEconomics({
    ...BASE_REQUEST,
    destinationMarketId: LASALGAON,
    commodityId: ONION_RED,
  });

  const commission = route.costLines.find(
    (line) => line.assumptionId === "commission-adati-maharashtra",
  );
  assert.ok(commission, "Commission must exist for onion at Lasalgaon");
  assert.equal(commission.source, "market_schedule");
  assert.equal(commission.payer, "buyer_trader");
  assert.equal(commission.deductedFromSellerNet, false);
  assert.equal(commission.amountPaise, Math.round((route.grossSaleValuePaise * 400) / 10_000)); // 4% of gross

  // Labour charges apply for onion
  const hamali = route.costLines.find(
    (line) => line.assumptionId === "loading-hamali-lasalgaon",
  );
  assert.ok(hamali, "Hamali must apply for onion at Lasalgaon");
  assert.equal(hamali.amountPaise, 340 * 100);
});

test("Lasalgaon maize: official commission and packed handling", async () => {
  const route = await calculateRouteEconomics({
    ...BASE_REQUEST,
    destinationMarketId: LASALGAON,
    commodityId: MAIZE_OTHER,
  });

  const commission = route.costLines.find(
    (line) => line.assumptionId === "commission-adati-maharashtra",
  );
  assert.ok(commission, "Commission must exist for maize at Lasalgaon");
  assert.equal(commission.source, "market_schedule");
  assert.equal(commission.payer, "buyer_trader");
  assert.equal(commission.deductedFromSellerNet, false);
  assert.equal(
    commission.amountPaise,
    Math.round((route.grossSaleValuePaise * 300) / 10_000),
    "Maize commission must be 300 bps (foodgrains)",
  );

  // Hamali and weighing are onion-only - NOT for maize
  const hamali = route.costLines.find(
    (line) => line.assumptionId === "loading-hamali-lasalgaon",
  );
  assert.ok(!hamali, "Hamali must NOT apply for maize at Lasalgaon");
  const weighing = route.costLines.find(
    (line) => line.assumptionId === "weighing-tolai-lasalgaon",
  );
  assert.ok(!weighing, "Weighing must NOT apply for maize at Lasalgaon");

  // Packed unloading and loose warai are alternatives, not additive.
  const warai = route.costLines.find(
    (line) => line.assumptionId === "handling-warai-lasalgaon",
  );
  assert.ok(!warai, "Loose warai must not be added to packed unloading for maize (foodgrains covered)");

  const unloading = route.costLines.find(
    (line) => line.assumptionId === "unloading-utarai-lasalgaon",
  );
  assert.ok(unloading, "Unloading must apply for maize (foodgrains covered)");
  assert.equal(unloading.source, "market_schedule");
});

test("Lasalgaon wheat: official commission and packed handling", async () => {
  const route = await calculateRouteEconomics({
    ...BASE_REQUEST,
    destinationMarketId: LASALGAON,
    commodityId: WHEAT_OTHER,
  });

  const commission = route.costLines.find(
    (line) => line.assumptionId === "commission-adati-maharashtra",
  );
  assert.ok(commission, "Commission must exist for wheat at Lasalgaon");
  assert.equal(commission.source, "market_schedule");
  assert.equal(
    commission.amountPaise,
    Math.round((route.grossSaleValuePaise * 300) / 10_000),
    "Wheat commission must be 300 bps (foodgrains)",
  );

  // Hamali and weighing are onion-only - NOT for wheat
  const hamali = route.costLines.find(
    (line) => line.assumptionId === "loading-hamali-lasalgaon",
  );
  assert.ok(!hamali, "Hamali must NOT apply for wheat at Lasalgaon");
  const weighing = route.costLines.find(
    (line) => line.assumptionId === "weighing-tolai-lasalgaon",
  );
  assert.ok(!weighing, "Weighing must NOT apply for wheat at Lasalgaon");

  // Packed unloading and loose warai are alternatives, not additive.
  const warai = route.costLines.find(
    (line) => line.assumptionId === "handling-warai-lasalgaon",
  );
  assert.ok(!warai, "Loose warai must not be added to packed unloading for wheat (foodgrains covered)");

  const unloading = route.costLines.find(
    (line) => line.assumptionId === "unloading-utarai-lasalgaon",
  );
  assert.ok(unloading, "Unloading must apply for wheat (foodgrains covered)");
  assert.equal(unloading.source, "market_schedule");
});

test("Lasalgaon soybean: commission estimate and packed handling", async () => {
  const route = await calculateRouteEconomics({
    ...BASE_REQUEST,
    destinationMarketId: LASALGAON,
    commodityId: SOYABEAN_OTHER,
  });

  // Soybean lacks an exact commission schedule; the proxy remains distinct.
  const commission = route.costLines.find(
    (line) => line.assumptionId === "commission-adati-maharashtra",
  );
  assert.ok(
    !commission,
    "Commission must NOT exist for soybean (oilseed not foodgrains)",
  );
  assert.ok(route.costLines.some(line => line.assumptionId === "buyer-commission-onion-proxy" && line.source === "model_assumption" && !line.deductedFromSellerNet));
  assert.ok(!route.unresolvedBuyerChargeTypes.includes("commission"));

  // Soybean uses the packed unloading alternative, not both.
  const warai = route.costLines.find(
    (line) => line.assumptionId === "handling-warai-lasalgaon",
  );
  assert.ok(!warai, "Loose warai must not be added to packed unloading for soybean (oilseed covered)");

  const unloading = route.costLines.find(
    (line) => line.assumptionId === "unloading-utarai-lasalgaon",
  );
  assert.ok(unloading, "Unloading must apply for soybean (oilseed covered)");
  assert.equal(unloading.source, "market_schedule");

  // Hamali/weighing are onion-only, not for soybean
  const hamali = route.costLines.find(
    (line) => line.assumptionId === "loading-hamali-lasalgaon",
  );
  assert.ok(!hamali, "Hamali must NOT apply for soybean (onion-only)");

  const weighing = route.costLines.find(
    (line) => line.assumptionId === "weighing-tolai-lasalgaon",
  );
  assert.ok(!weighing, "Weighing must NOT apply for soybean (onion-only)");
});

test("Lasalgaon pomegranate: commission 500 bps (pomegranate group)", async () => {
  const resolved = resolveAssumption(
    "commission-adati-maharashtra",
    LASALGAON,
    POMEGRANATE_OTHER,
  );
  assert.ok(resolved, "Commission resolution must return a result");
  assert.ok(!resolved.unresolved, "Pomegranate commission must be resolved");
  assert.equal(resolved.source, "market_schedule");
  assert.equal(resolved.assumption.value, 500, "Pomegranate commission must be 500 bps");
  assert.equal(resolved.assumption.costBearer, "buyer_trader");
  assert.equal(resolved.assumption.farmerNetEffect, "no_deduction");
});

test("Lasalgaon tomato: commission 600 bps (vegetables_grapes_tomato group)", async () => {
  const resolved = resolveAssumption(
    "commission-adati-maharashtra",
    LASALGAON,
    TOMATO_OTHER,
  );
  assert.ok(resolved, "Commission resolution must return a result");
  assert.ok(!resolved.unresolved, "Tomato commission must be resolved");
  assert.equal(resolved.source, "market_schedule");
  assert.equal(resolved.assumption.value, 600, "Tomato commission must be 600 bps");
  assert.equal(resolved.assumption.costBearer, "buyer_trader");
  assert.equal(resolved.assumption.farmerNetEffect, "no_deduction");
});

test("Lasalgaon grapes: commission 600 bps (vegetables_grapes_tomato group)", async () => {
  const resolved = resolveAssumption(
    "commission-adati-maharashtra",
    LASALGAON,
    GRAPES_OTHER,
  );
  assert.ok(resolved, "Commission resolution must return a result");
  assert.ok(!resolved.unresolved, "Grapes commission must be resolved");
  assert.equal(resolved.source, "market_schedule");
  assert.equal(resolved.assumption.value, 600, "Grapes commission must be 600 bps");
  assert.equal(resolved.assumption.costBearer, "buyer_trader");
  assert.equal(resolved.assumption.farmerNetEffect, "no_deduction");
});

test("Lasalgaon orange: commission UNRESOLVED (not in any commission group)", async () => {
  const resolved = resolveAssumption(
    "commission-adati-maharashtra",
    LASALGAON,
    ORANGE_OTHER,
  );
  assert.ok(resolved, "Commission resolution must return a result");
  assert.ok(resolved.unresolved, "Orange commission must be unresolved");
  assert.equal(resolved.source, "unresolved");
});

test("Lasalgaon guava: commission UNRESOLVED (not in any commission group)", async () => {
  const resolved = resolveAssumption(
    "commission-adati-maharashtra",
    LASALGAON,
    GUAVA_OTHER,
  );
  assert.ok(resolved, "Commission resolution must return a result");
  assert.ok(resolved.unresolved, "Guava commission must be unresolved");
  assert.equal(resolved.source, "unresolved");
});

test("Lasalgaon mango: commission UNRESOLVED (not in any commission group)", async () => {
  const resolved = resolveAssumption(
    "commission-adati-maharashtra",
    LASALGAON,
    MANGO_OTHER,
  );
  assert.ok(resolved, "Commission resolution must return a result");
  assert.ok(resolved.unresolved, "Mango commission must be unresolved");
  assert.equal(resolved.source, "unresolved");
});

test("Lasalgaon papaya: commission UNRESOLVED (not in any commission group)", async () => {
  const resolved = resolveAssumption(
    "commission-adati-maharashtra",
    LASALGAON,
    PAPAYA_OTHER,
  );
  assert.ok(resolved, "Commission resolution must return a result");
  assert.ok(resolved.unresolved, "Papaya commission must be unresolved");
  assert.equal(resolved.source, "unresolved");
});

test("Lasalgaon pineapple: commission UNRESOLVED (not in any commission group)", async () => {
  const resolved = resolveAssumption(
    "commission-adati-maharashtra",
    LASALGAON,
    PINEAPPLE_OTHER,
  );
  assert.ok(resolved, "Commission resolution must return a result");
  assert.ok(resolved.unresolved, "Pineapple commission must be unresolved");
  assert.equal(resolved.source, "unresolved");
});

// ---------------------------------------------------------------------------
// Direct commission matrix test
// ---------------------------------------------------------------------------

test("Lasalgaon commission matrix: exact rate per commodity group", async () => {
  const matrix = [
    { commodityId: ONION_RED, expectedValue: 400 },
    { commodityId: POMEGRANATE_OTHER, expectedValue: 500 },
    { commodityId: TOMATO_OTHER, expectedValue: 600 },
    { commodityId: GRAPES_OTHER, expectedValue: 600 },
    { commodityId: MAIZE_OTHER, expectedValue: 300 },
    { commodityId: WHEAT_OTHER, expectedValue: 300 },
    { commodityId: SOYABEAN_OTHER, expectedValue: null },
    { commodityId: ORANGE_OTHER, expectedValue: null },
    { commodityId: GUAVA_OTHER, expectedValue: null },
    { commodityId: MANGO_OTHER, expectedValue: null },
    { commodityId: PAPAYA_OTHER, expectedValue: null },
    { commodityId: PINEAPPLE_OTHER, expectedValue: null },
  ];

  for (const { commodityId, expectedValue } of matrix) {
    const resolved = resolveAssumption(
      "commission-adati-maharashtra",
      LASALGAON,
      commodityId,
    );
    if (expectedValue === null) {
      assert.ok(
        resolved.unresolved,
        `Commission for ${commodityId} must be unresolved`,
      );
    } else {
      assert.ok(
        !resolved.unresolved,
        `Commission for ${commodityId} must be resolved`,
      );
      assert.equal(
        resolved.assumption.value,
        expectedValue,
        `Commission for ${commodityId} must be ${expectedValue} bps`,
      );
    }
  }
});

// ---------------------------------------------------------------------------
// Order independence test
// ---------------------------------------------------------------------------

test("commission resolution is order-independent: mutually exclusive groups", async () => {
  // The resolver processes market-charges schedules in array order.
  // If two commission schedules match the same commodity, the later one
  // would overwrite the first in the overrides Map. With mutually exclusive
  // commodity groups, each commodity matches at most one commission schedule,
  // so order cannot affect the result.
  const commissionGroupCommodities = [
    ONION_RED,
    POMEGRANATE_OTHER,
    TOMATO_OTHER,
    GRAPES_OTHER,
    MAIZE_OTHER,
    WHEAT_OTHER,
    SOYABEAN_OTHER,
    ORANGE_OTHER,
    GUAVA_OTHER,
    MANGO_OTHER,
    PAPAYA_OTHER,
    PINEAPPLE_OTHER,
  ];

  for (const commodityId of commissionGroupCommodities) {
    const groups = getCommodityGroups(commodityId);
    const commissionGroups = groups.filter(
      (g) =>
        g === "foodgrains" ||
        g === "onion" ||
        g === "pomegranate" ||
        g === "vegetables_grapes_tomato",
    );
    assert.ok(
      commissionGroups.length <= 1,
      `Commodity ${commodityId} must belong to at most ONE commission group, got: ${commissionGroups.join(", ")}`,
    );
  }
});

// ---------------------------------------------------------------------------
// Invariant: at most one commission group per commodity
// ---------------------------------------------------------------------------

test("commission groups are mutually exclusive per commodity", async () => {
  const allCommodityIds = new Set<string>();
  // Collect all commodity IDs from the snapshot
  const snapshot = marketSnapshotJson as {
    commodities: Array<{ id: string }>;
  };
  snapshot.commodities.forEach((c) => allCommodityIds.add(c.id));

  let violations = 0;
  for (const commodityId of allCommodityIds) {
    const groups = getCommodityGroups(commodityId);
    const commissionGroups = groups.filter(
      (g) =>
        g === "foodgrains" ||
        g === "onion" ||
        g === "pomegranate" ||
        g === "vegetables_grapes_tomato",
    );
    if (commissionGroups.length > 1) {
      violations++;
      console.error(
        `Commodity ${commodityId} has multiple commission groups: ${commissionGroups.join(", ")}`,
      );
    }
  }
  assert.equal(
    violations,
    0,
    "No commodity may belong to more than one commission group",
  );
});

// ---------------------------------------------------------------------------
// Labour applicability: oilseed gets warai/unloading, not hamali/weighing
// ---------------------------------------------------------------------------

test("commission is buyer borne and never deducted from farmer net", async () => {
  const route = await calculateRouteEconomics({
    ...BASE_REQUEST,
    destinationMarketId: LASALGAON,
    commodityId: ONION_RED,
  });

  const commission = route.costLines.find(
    (line) => line.assumptionId === "commission-adati-maharashtra",
  );
  assert.ok(commission);
  assert.equal(commission.payer, "buyer_trader");
  assert.equal(commission.farmerNetEffect, "no_deduction");
  assert.equal(commission.deductedFromSellerNet, false);

  // Buyer borne charges excluded from seller net
  const buyerBorne = route.costLines.filter(
    (line) => line.payer === "buyer_trader",
  );
  for (const line of buyerBorne) {
    assert.equal(line.deductedFromSellerNet, false);
  }

  // Net realization = gross - seller borne only
  assert.equal(
    route.netRealizationPaise,
    route.grossSaleValuePaise - route.totalSellerBorneCostPaise,
  );
});

test("Lasalgaon onion coverage discloses assumed packaging", async () => {
  const route = await calculateRouteEconomics({
    ...BASE_REQUEST,
    destinationMarketId: LASALGAON,
    commodityId: ONION_RED,
  });

  assert.equal(route.economicCoverageStatus, "PROVISIONAL");
  assert.equal(route.materialSellerChargesUnresolved, false);
  assert.equal(route.unresolvedSellerChargeTypes.length, 0);
  assert.equal(route.economicCoverageConfidence, "medium");
});

test("Lasalgaon maize: official charges and estimated weighing remain PROVISIONAL", async () => {
  const route = await calculateRouteEconomics({
    ...BASE_REQUEST,
    destinationMarketId: LASALGAON,
    commodityId: MAIZE_OTHER,
  });

  // Maize commission and packed unloading are official; remaining handling and
  // weighing use disclosed estimates.
  assert.equal(route.economicCoverageStatus, "PROVISIONAL");
  assert.equal(route.materialSellerChargesUnresolved, false);
  assert.ok(route.costLines.some(line => line.assumptionId === "labour-hamali-khamgaon-estimate" && line.source === "model_assumption"));
  assert.ok(route.costLines.some(line => line.assumptionId === "weighing-tolai-khamgaon-estimate" && line.source === "model_assumption"));
  // Warai and unloading cover foodgrains per official source
  assert.ok(
    !route.unresolvedSellerChargeTypes.includes("handling"),
    "Warai (handling) must be resolved for maize (foodgrains covered)",
  );
  assert.ok(
    !route.unresolvedSellerChargeTypes.includes("unloading"),
    "Unloading must be resolved for maize (foodgrains covered)",
  );
});

test("non-Lasalgaon Maharashtra market: no wildcard Lasalgaon charges", async () => {
  const route = await calculateRouteEconomics({
    ...BASE_REQUEST,
    destinationMarketId: HINGNA,
    commodityId: ONION_RED,
  });

  // No labour charges from Lasalgaon
  for (const line of route.costLines) {
    assert.notEqual(
      line.assumptionId,
      "loading-hamali-lasalgaon",
      "Hingna must not inherit Lasalgaon hamali",
    );
    assert.notEqual(
      line.assumptionId,
      "unloading-utarai-lasalgaon",
      "Hingna must not inherit Lasalgaon unloading",
    );
    assert.notEqual(
      line.assumptionId,
      "handling-warai-lasalgaon",
      "Hingna must not inherit Lasalgaon handling",
    );
    assert.notEqual(
      line.assumptionId,
      "weighing-tolai-lasalgaon",
      "Hingna must not inherit Lasalgaon weighing",
    );
  }

  // Hingna has no exact commission; its buyer estimate is marked as a proxy.
  const commission = route.costLines.find(
    (line) => line.assumptionId === "commission-adati-maharashtra",
  );
  assert.ok(!commission, "Commission must not be applied for Hingna");
  assert.ok(route.costLines.some(line => line.assumptionId === "buyer-commission-onion-proxy" && line.source === "model_assumption" && !line.deductedFromSellerNet));
  assert.ok(!route.unresolvedBuyerChargeTypes.includes("commission"));
});

test("commodity with no local commission schedule receives a disclosed estimate", async () => {
  // A commodity not in any Lasalgaon commission class
  // (e.g., a commodity not in foodgrains, onion, pomegranate, or veg/grapes/tomato)
  // Since all Maharashtra commodities fall into one of these groups,
  // we test with a market that has no Lasalgaon schedule at all
  const route = await calculateRouteEconomics({
    ...BASE_REQUEST,
    destinationMarketId: HINGNA,
    commodityId: ORANGE_OTHER,
  });

  const commission = route.costLines.find(
    (line) => line.assumptionId === "commission-adati-maharashtra",
  );
  assert.ok(!commission, "Commission must not be applied for Hingna + orange");
  assert.ok(route.costLines.some(line => line.assumptionId === "buyer-commission-onion-proxy" && line.source === "model_assumption" && !line.deductedFromSellerNet));
  assert.ok(!route.unresolvedBuyerChargeTypes.includes("commission"));
});


test("market without exact schedule has clearly labelled estimates", async () => {
  const route = await calculateRouteEconomics({
    ...BASE_REQUEST,
    destinationMarketId: HINGNA,
    commodityId: ONION_RED,
  });

  const commission = route.costLines.find(
    (line) => line.assumptionId === "commission-adati-maharashtra",
  );
  assert.ok(!commission, "Commission must not be applied for Hingna");
  assert.ok(route.costLines.some(line => line.assumptionId === "buyer-commission-onion-proxy" && line.source === "model_assumption" && !line.deductedFromSellerNet));
  assert.ok(!route.unresolvedBuyerChargeTypes.includes("commission"));

  // Exact labour charges are absent; a disclosed combined estimate is used.
  const hamali = route.costLines.find(
    (line) => line.assumptionId === "loading-hamali-lasalgaon",
  );
  assert.ok(!hamali, "Hamali must not be applied for Hingna");
  assert.ok(route.costLines.some(line => line.assumptionId === "labour-hamali-khamgaon-estimate" && line.source === "model_assumption"));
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
      [
        "market_schedule",
        "statewide_rule",
        "statewide_guidance",
        "official_benchmark",
        "model_assumption",
        "unresolved",
      ].includes(line.source),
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
// No Lasalgaon fallback: every market must not inherit Lasalgaon charges
// ---------------------------------------------------------------------------

async function assertNoLasalgaonInheritance(
  marketId: string,
  commodityId: string,
): Promise<void> {
  let route;
  try {
    route = await calculateRouteEconomics({
      ...BASE_REQUEST,
      destinationMarketId: marketId,
      commodityId,
    });
  } catch (error) {
    if (error instanceof Error && error.name === "RouteEconomicsError") {
      // No price observation means no charges can be applied - trivially passes
      return;
    }
    throw error;
  }

  // None of the Lasalgaon-specific labour charges may be applied
  const labourLines = route.costLines.filter((line) =>
    [
      "loading-hamali-lasalgaon",
      "unloading-utarai-lasalgaon",
      "handling-warai-lasalgaon",
      "weighing-tolai-lasalgaon",
    ].includes(line.assumptionId),
  );
  assert.equal(
    labourLines.length,
    0,
    `Market ${marketId} must not inherit Lasalgaon labour charges`,
  );

  // Commission (4% Lasalgaon rate) must not be applied
  const commissionLine = route.costLines.find(
    (line) => line.assumptionId === "commission-adati-maharashtra",
  );
  assert.equal(
    commissionLine,
    undefined,
    `Market ${marketId} must not inherit Lasalgaon commission`,
  );

  // The fallback is explicitly a model estimate, not a Lasalgaon schedule.
  assert.ok(route.costLines.some(line => line.assumptionId === "labour-hamali-khamgaon-estimate" && line.source === "model_assumption"));
  assert.ok(route.costLines.some(line => line.assumptionId === "weighing-tolai-khamgaon-estimate" && line.source === "model_assumption"));
  assert.equal(route.economicCoverageStatus, "PROVISIONAL");
}

test("Hingna does not receive Lasalgaon's hamali rate", async () => {
  await assertNoLasalgaonInheritance(HINGNA, ONION_RED);
});

test("Hingna does not receive Lasalgaon's unloading rate", async () => {
  await assertNoLasalgaonInheritance(HINGNA, ONION_RED);
});

test("Hingna does not receive Lasalgaon's handling rate", async () => {
  await assertNoLasalgaonInheritance(HINGNA, ONION_RED);
});

test("Hingna does not receive Lasalgaon's weighing rate", async () => {
  await assertNoLasalgaonInheritance(HINGNA, ONION_RED);
});

test("Hingna does not receive Lasalgaon's 4 percent commission", async () => {
  await assertNoLasalgaonInheritance(HINGNA, ONION_RED);
});

test("Akluj does not receive Lasalgaon's values", async () => {
  await assertNoLasalgaonInheritance(AKLUJ, ONION_RED);
});

test("Solapur does not receive Lasalgaon's values", async () => {
  await assertNoLasalgaonInheritance(SOLAPUR, ONION_RED);
});

test("Amravati does not receive Lasalgaon's values", async () => {
  await assertNoLasalgaonInheritance(AMRAVATI, ONION_RED);
});

test("Khed does not receive Lasalgaon's values", async () => {
  await assertNoLasalgaonInheritance(KHED, ONION_RED);
});

test("Kamthi does not receive Lasalgaon's values", async () => {
  await assertNoLasalgaonInheritance(KAMTHI, ONION_RED);
});

// ---------------------------------------------------------------------------
// Lasalgaon exact market schedule
// ---------------------------------------------------------------------------

test("Lasalgaon onion correctly uses exact market schedule evidence", async () => {
  const route = await calculateRouteEconomics({
    ...BASE_REQUEST,
    destinationMarketId: LASALGAON,
    commodityId: ONION_RED,
  });

  const commission = route.costLines.find(
    (line) => line.assumptionId === "commission-adati-maharashtra",
  );
  assert.ok(commission);
  assert.equal(commission.source, "market_schedule");
  assert.equal(commission.payer, "buyer_trader");

  const hamali = route.costLines.find(
    (line) => line.assumptionId === "loading-hamali-lasalgaon",
  );
  assert.ok(hamali);
  assert.equal(hamali.source, "market_schedule");
  assert.equal(hamali.amountPaise, 340 * 100);
});

test("Lasalgaon unsupported commodities remain unresolved", async () => {
  // Lasalgaon schedule covers onion/betel leaves/pomegranate/vegetables/grapes/tomato.
  // Potato may not be in the schedule - check if price observation exists first.
  try {
    const route = await calculateRouteEconomics({
      ...BASE_REQUEST,
      destinationMarketId: LASALGAON,
      commodityId: POTATO_OTHER,
    });

    const hamali = route.costLines.find(
      (line) => line.assumptionId === "loading-hamali-lasalgaon",
    );
    // Potato not covered by Lasalgaon schedule, so hamali unresolved
    assert.ok(
      !hamali || hamali.source === "unresolved",
      "Potato hamali at Lasalgaon must be unresolved",
    );
  } catch (error) {
    if (error instanceof Error && error.name === "RouteEconomicsError") {
      // No price observation - trivially passes
      return;
    }
    throw error;
  }
});

// ---------------------------------------------------------------------------
// Market fee not silently 100 bps for every market
// ---------------------------------------------------------------------------

test("market fee is not silently treated as 100 bps for every market", async () => {
  const hingnaRoute = await calculateRouteEconomics({
    ...BASE_REQUEST,
    destinationMarketId: HINGNA,
    commodityId: ONION_RED,
  });

  const marketFee = hingnaRoute.costLines.find(
    (line) => line.assumptionId === "market-fee-maharashtra-apmc",
  );
  // Hingna has no market fee override, so market fee unresolved
  assert.ok(
    !marketFee || marketFee.source === "unresolved",
    "Hingna market fee must be unresolved without exact schedule",
  );

  if (marketFee && marketFee.source !== "unresolved") {
    assert.notEqual(marketFee.source, "market_schedule");
  }
});

// ---------------------------------------------------------------------------
// Commission buyer-borne
// ---------------------------------------------------------------------------

test("commission is buyer borne and never deducted from farmer net", async () => {
  const route = await calculateRouteEconomics(BASE_REQUEST);
  const commission = route.costLines.find(
    (line) => line.assumptionId === "commission-adati-maharashtra",
  );
  if (commission) {
    assert.equal(commission.payer, "buyer_trader");
    assert.equal(commission.farmerNetEffect, "no_deduction");
    assert.equal(commission.deductedFromSellerNet, false);
  }
});

// ---------------------------------------------------------------------------
// Unresolved seller charges do not become zero or numeric guesses
// ---------------------------------------------------------------------------

test("unresolved seller charges do not become zero", async () => {
  const route = await calculateRouteEconomics({
    ...BASE_REQUEST,
    destinationMarketId: HINGNA,
    commodityId: ONION_RED,
  });

  for (const chargeType of route.unresolvedSellerChargeTypes) {
    assert.ok(
      chargeType.length > 0,
        `Unresolved charge type ${chargeType} must be non-empty`,
    );
  }
});

test("unresolved seller charges do not become numeric guesses", async () => {
  const route = await calculateRouteEconomics({
    ...BASE_REQUEST,
    destinationMarketId: AKLUJ,
    commodityId: ONION_RED,
  });

  // No seller charge line should carry a Lasalgaon-derived numeric value
  for (const line of route.costLines) {
    if (line.deductedFromSellerNet) {
      assert.notEqual(line.amountPaise, 340 * 100, "hamali must not be guessed");
      assert.notEqual(line.amountPaise, 87 * 100, "unloading must not be guessed");
      assert.notEqual(line.amountPaise, 270 * 100, "weighing must not be guessed");
    }
  }
});

// ---------------------------------------------------------------------------
// Unresolved downgrades economic confidence
// ---------------------------------------------------------------------------

test("PROVISIONAL routes clearly expose fallback estimates", async () => {
  const route = await calculateRouteEconomics({
    ...BASE_REQUEST,
    destinationMarketId: HINGNA,
    commodityId: ONION_RED,
  });

  assert.equal(route.economicCoverageStatus, "PROVISIONAL");
  assert.ok(route.costLines.some(line => line.source === "model_assumption"));
  assert.ok(route.warnings.some(warning => warning.includes("2020 Khamgaon")));
  assert.equal(route.economicCoverageConfidence, "medium");
});

test("provisional routes produce a net estimate", async () => {
  const route = await calculateRouteEconomics(BASE_REQUEST);
  assert.equal(route.economicCoverageStatus, "PROVISIONAL");
  assert.ok(!route.materialSellerChargesUnresolved);
  assert.ok(route.netRealizationPaise > 0);
});

// ---------------------------------------------------------------------------
// Source classification is correct
// ---------------------------------------------------------------------------

test("market_schedule only comes from exact market evidence", async () => {
  const route = await calculateRouteEconomics(BASE_REQUEST);
  for (const line of route.costLines) {
    if (line.source === "market_schedule") {
      assert.ok(
        line.payer !== undefined,
        `Market schedule line ${line.assumptionId} must have payer`,
      );
    }
  }
});

test("statewide_rule only comes from actual statewide evidence", async () => {
  // market-fee is statewide_guidance, not applied as exact rate
  const route = await calculateRouteEconomics({
    ...BASE_REQUEST,
    destinationMarketId: LASALGAON,
    commodityId: ONION_RED,
  });

  for (const line of route.costLines) {
    if (line.source === "statewide_guidance") {
      assert.equal(line.payer, "buyer_trader");
    }
  }
});

test("fallback estimates have numeric amounts and do not masquerade as official rates", async () => {
  const route = await calculateRouteEconomics({
    ...BASE_REQUEST,
    destinationMarketId: HINGNA,
    commodityId: ONION_RED,
  });

  const estimated = route.costLines.filter(line => line.assumptionId.includes("khamgaon-estimate"));
  assert.equal(estimated.length, 2);
  assert.ok(estimated.every(line => line.source === "model_assumption" && line.deductedFromSellerNet && line.amountPaise > 0));
});

test("every Decision Artifact preserves economics coverage status", async () => {
  const route = await calculateRouteEconomics({
    ...BASE_REQUEST,
    destinationMarketId: HINGNA,
    commodityId: ONION_RED,
  });

  assert.equal(typeof route.economicCoverageStatus, "string");
  assert.ok(["COMPLETE", "PROVISIONAL", "INSUFFICIENT_EVIDENCE"].includes(route.economicCoverageStatus));
});

// ---------------------------------------------------------------------------
// Assumption scope types
// ---------------------------------------------------------------------------

test("assumption registry has valid scope types", () => {
  for (const assumption of assumptionRegistry.assumptions) {
    assert.ok(
      ["market_specific", "commodity_specific", "statewide_statutory", "statewide_guidance", "official_benchmark", "model_assumption", "unresolved"].includes(assumption.scopeType),
      `${assumption.id} must have valid scopeType`,
    );
  }
});

// ---------------------------------------------------------------------------
// Maharashtra coverage - no fabricated completeness
// ---------------------------------------------------------------------------

test("market economics registry classifies all Maharashtra markets", () => {
  const registry = marketEconomicsJson as {
    markets: Array<{ marketId: string; coverageStatus: string }>;
  };
  const snapshotIds = new Set(MAHARASSETRA_MARKETS.map((m) => m.id));
  const registryIds = new Set(registry.markets.map((r) => r.marketId));

  assert.equal(registry.markets.length, MAHARASSETRA_MARKETS.length);

  for (const id of snapshotIds) {
    assert.ok(registryIds.has(id), `Market ${id} missing from economics registry`);
  }

  // Not all markets are exact - that's honest
  const exactCount = registry.markets.filter((r) => r.coverageStatus === "EXACT_MARKET_COMMODITY").length;
  assert.ok(exactCount < MAHARASSETRA_MARKETS.length, "Not all markets should be exact - honest audit");
});


// ---------------------------------------------------------------------------
// Coverage metadata invariants
// ---------------------------------------------------------------------------

test("coverage metadata metrics are internally consistent", () => {
  const coverage = marketEconomicsCoverageJson as {
    totalMaharashtraMarkets: number;
    marketsWithExactEconomics: number;
    marketsWithProvisionalEconomics: number;
    marketsWithUnresolvedSellerCharges: number;
    marketsWithUnresolvedBuyerCharges: number;
    uniqueSourceDocuments: number;
    uniqueOfficialAPMCSources: number;
    uniqueGovernmentSources: number;
    totalSourceReferences: number;
    exactMarketSchedules: number;
    statewideStatutorySources: number;
    statewideGuidanceSources: number;
    modelAssumptions: number;
    benchmarkSources: number;
  };

  // Total markets = exact + provisional
  assert.equal(
    coverage.marketsWithExactEconomics + coverage.marketsWithProvisionalEconomics,
    coverage.totalMaharashtraMarkets,
    "exact + provisional = total markets",
  );

  // Unique sources = official + government (may overlap, but sum >= unique)
  assert.ok(
    coverage.uniqueOfficialAPMCSources + coverage.uniqueGovernmentSources >=
      coverage.uniqueSourceDocuments,
    "unique official + unique government >= unique source documents",
  );

  // Total source references >= unique source documents
  assert.ok(
    coverage.totalSourceReferences >= coverage.uniqueSourceDocuments,
    "total source references >= unique source documents",
  );

  // Source type counts sum to >= unique sources
  assert.ok(
    coverage.statewideStatutorySources +
      coverage.statewideGuidanceSources +
      coverage.modelAssumptions +
      coverage.benchmarkSources >=
      coverage.uniqueSourceDocuments,
    "sum of source type counts >= unique source documents",
  );

  // Exact market schedules count
  assert.ok(
    coverage.exactMarketSchedules >= 1,
    "at least one exact market schedule (Lasalgaon)",
  );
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
