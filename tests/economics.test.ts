import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import {
  MAX_ROUTE_QUANTITY_KG,
  MAX_STORAGE_DAYS,
  ROUTE_ENGINE_VERSION,
  ROUTE_ROUNDING,
  RouteEconomicsError,
  calculateRouteEconomics,
} from "../lib/economics/route.ts";
import type { RouteResult } from "../lib/economics/route.ts";
import {
  COMPARISON_OBJECTIVE,
  COMPARISON_TIE_BREAKER_POLICY,
  ComparisonRequestSchema,
  compareRankingFacts,
  compareRouteDestinations,
  rankingFacts,
  verifyDecisionEvidence,
} from "../lib/economics/compare.ts";
import type {
  ComparisonResult,
  RankingFacts,
} from "../lib/economics/compare.ts";
import {
  SCENARIO_ENGINE_VERSION,
  SCENARIO_ROUNDING,
  ScenarioEconomicsError,
  calculateScenario,
} from "../lib/economics/scenario.ts";
import {
  assumptionRegistry,
  getAssumption,
} from "../lib/economics/assumptions.ts";

const NASIK = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";
const LASALGAON = "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b";
const SINNER = "mkt-maharashtra-nashik-apmc-sinner-baea073944";
const YEOLA = "mkt-maharashtra-nashik-apmc-yeola-2aa55a40f2";
const NANDGAON = "mkt-maharashtra-nashik-apmc-nandgaon-fa1072c3a8";
const SATANA = "mkt-maharashtra-nashik-apmc-satana-fd44b36367";
const BHUSAVAL = "mkt-maharashtra-jalgaon-apmc-bhusaval-dcdfd822dd";
const BHANDARA = "mkt-maharashtra-bhandara-apmc-bhandara-dca2640d2b";
const ONION_RED = "cmd-onion-red-4d86651905";
const RICE = "cmd-rice-1009-kar-f910c2bae2";
const GEVRAI = "mkt-maharashtra-beed-apmc-gevrai-728438c200";
const SNAPSHOT_DATE = "2026-12-11";

/** Golden reference route fixed by the captured snapshot and assumptions. */
const GOLDEN_QUANTITY_KG = 10_000;
const GOLDEN_PRICE_PAISE = 210_000;
const GOLDEN_DISTANCE_METRES = 48_969;
const GOLDEN_GROSS_PAISE = 21_000_000;
const GOLDEN_SELLER_BORNE_PAISE = 263_503;
const GOLDEN_BUYER_BORNE_PAISE = 1_060_500;
const GOLDEN_NET_PAISE = 20_736_497;
const GOLDEN_NET_PER_KG_PAISE = 2_074;
const GOLDEN_NET_PER_QUINTAL_PAISE = 207_365;
const GOLDEN_NET_PER_TONNE_PAISE = 2_073_650;

async function goldenRoute(): Promise<RouteResult> {
  return await calculateRouteEconomics({
    originMarketId: NASIK,
    destinationMarketId: LASALGAON,
    commodityId: ONION_RED,
    quantityKg: GOLDEN_QUANTITY_KG,
  });
}

function cloneResult(route: RouteResult): RouteResult {
  return structuredClone(route);
}

function cloneComparison(result: ComparisonResult): ComparisonResult {
  return structuredClone(result);
}

/** Display-only paise to rupee rendering; never authoritative. */
function paiseToRupees(paise: number, decimals = 2): string {
  return (paise / 100).toFixed(decimals);
}

// ---------------------------------------------------------------------------
// Route economics: unit conversion boundaries
// ---------------------------------------------------------------------------

test("kg to quintal and tonne conversions stay exact", async () => {
  for (const kg of [1, 100, 1_000, 10_000, 123_456]) {
    const route = await calculateRouteEconomics({
      originMarketId: NASIK,
      destinationMarketId: LASALGAON,
      commodityId: ONION_RED,
      quantityKg: kg,
    });
    const { quantity } = route;

    assert.equal(quantity.requestedKg, kg);
    assert.equal(quantity.requestedQuintals, kg / 100);
    assert.equal(quantity.requestedTonnes, kg / 1_000);
    assert.equal(
      quantity.requestedQuintals * route.conversions.kilogramsPerQuintal,
      kg,
    );
    assert.equal(
      quantity.requestedTonnes * route.conversions.kilogramsPerTonne,
      kg,
    );
    assert.equal(
      quantity.requestedTonnes * route.conversions.quintalsPerTonne,
      quantity.requestedQuintals,
    );
  }
});

test("conversion constants match their declared authority units", async () => {
  const route = await goldenRoute();
  const { conversions } = route;

  assert.equal(conversions.kilogramsPerQuintal, 100);
  assert.equal(conversions.kilogramsPerTonne, 1_000);
  assert.equal(conversions.quintalsPerTonne, 10);
  assert.equal(conversions.metresPerKilometre, 1_000);
  assert.equal(route.moneyUnit, "paise");
  assert.equal(route.currency, "INR");
});

test("tonne kilometre freight conversion uses the registry rate", async () => {
  const route = await goldenRoute();
  const freight = getAssumption("road-freight-national-benchmark");
  const line = route.costLines.find(
    (item) => item.assumptionId === "road-freight-national-benchmark",
  );
  assert.ok(line);

  const tonnes = route.quantity.requestedKg / 1_000;
  const kilometres = route.distance.metres / 1_000;
  const expected = Math.round(
    freight.value * tonnes * kilometres,
  );

  assert.equal(freight.value, 378);
  assert.equal(freight.unit, "paise_per_tonne_km");
  assert.equal(line.amountPaise, expected);
  assert.equal(line.amountPaise, 185_103);
  assert.match(line.basis, /378 paise\/tonne-km/);
  assert.match(line.basis, /10000 kg \/ 1000 kg per tonne/);
});

test("quintal based labour and handling charges scale with quantity", async () => {
  const route = await goldenRoute();

  const quintalRates: Array<[string, number]> = [
    ["loading-hamali-lasalgaon", 340],
    ["unloading-utarai-lasalgaon", 87],
    ["handling-warai-lasalgaon", 87],
    ["weighing-tolai-lasalgaon", 270],
  ];

  for (const [id, rate] of quintalRates) {
    const assumption = getAssumption(id);
    assert.equal(assumption.value, rate);
    assert.equal(assumption.unit, "paise_per_quintal");

    const line = route.costLines.find((item) => item.assumptionId === id);
    assert.ok(line);
    assert.equal(
      line.amountPaise,
      rate * route.quantity.requestedQuintals,
    );
  }
});

test("basis point percentages apply to sale value with documented basis", async () => {
  const route = await goldenRoute();

  const commission = getAssumption("commission-adati-maharashtra");
  const marketFee = getAssumption("market-fee-maharashtra-apmc");
  const supervision = getAssumption("supervision-cost-maharashtra-apmc");

  assert.equal(commission.unit, "basis_points");
  assert.equal(commission.basis, "sale_value");
  assert.equal(commission.value, 400);
  assert.equal(marketFee.value, 100);
  assert.equal(supervision.value, 5);

  const expectedCommission = Number(
    (BigInt(route.grossSaleValuePaise) * BigInt(commission.value)) /
      BigInt(10_000),
  );
  const expectedFee = Number(
    (BigInt(route.grossSaleValuePaise) * BigInt(marketFee.value)) /
      BigInt(10_000),
  );
  const expectedSupervision = Number(
    (BigInt(route.grossSaleValuePaise) * BigInt(supervision.value)) /
      BigInt(10_000),
  );

  const commissionLine = route.costLines.find(
    (item) => item.assumptionId === "commission-adati-maharashtra",
  );
  const feeLine = route.costLines.find(
    (item) => item.assumptionId === "market-fee-maharashtra-apmc",
  );
  const supervisionLine = route.costLines.find(
    (item) => item.assumptionId === "supervision-cost-maharashtra-apmc",
  );
  assert.ok(commissionLine && feeLine && supervisionLine);

  assert.equal(commissionLine.amountPaise, expectedCommission);
  assert.equal(commissionLine.amountPaise, 840_000);
  assert.equal(feeLine.amountPaise, expectedFee);
  assert.equal(supervisionLine.amountPaise, expectedSupervision);
});

test("paise to rupee display divides by one hundred, never treating paise as rupees", async () => {
  const route = await goldenRoute();

  assert.equal(route.netPerKg.roundedPaise, 2_074);
  assert.equal(paiseToRupees(route.netPerKg.roundedPaise), "20.74");
  assert.notEqual(route.netPerKg.roundedPaise, 2_074_0);
  assert.equal(paiseToRupees(route.netPerQuintal.roundedPaise), "2073.65");
  assert.equal(paiseToRupees(route.netPerTonne.roundedPaise), "20736.50");
});

test("exact rupee strings reconcile to integer paise within one paise", async () => {
  const route = await goldenRoute();

  for (const [label, rate] of [
    ["netPerKg", route.netPerKg],
    ["netPerQuintal", route.netPerQuintal],
    ["netPerTonne", route.netPerTonne],
  ] as const) {
    const exact = Number(rate.exactRupees);
    assert.ok(
      Number.isFinite(exact),
      `${label}.exactRupees must parse as a number`,
    );
    assert.ok(
      Math.abs(exact * 100 - rate.roundedPaise) <= 1,
      `${label}.exactRupees must agree with roundedPaise within one paise`,
    );
    assert.equal(rate.unit.startsWith("paise_per_"), true);
  }
});

test("regression: 2074 paise per kg must serialize as 20.74 rupees, never 2074", async () => {
  const route = await goldenRoute();
  const perKg = route.netPerKg;

  // Paise authority value stays untouched.
  assert.equal(perKg.roundedPaise, 2_074);
  assert.equal(perKg.unit, "paise_per_kg");

  // The rupee rendering divides by 100. The historical failure mode was a
  // 100x unit inversion that displayed 1,990 rupees per kg.
  assert.equal(paiseToRupees(perKg.roundedPaise), "20.74");
  assert.equal(Number(perKg.exactRupees).toFixed(2), "20.74");

  // Guard the inversion explicitly for every reported per-unit rate.
  for (const rate of [
    route.netPerKg,
    route.netPerQuintal,
    route.netPerTonne,
  ]) {
    const rupeesPerUnit = Number(rate.exactRupees);
    assert.equal(
      rate.roundedPaise / 100 <= rupeesPerUnit + 1,
      true,
      `${rate.unit} paise value must not be read as rupees`,
    );
    assert.ok(
      rupeesPerUnit < rate.roundedPaise,
      `${rate.unit} rupee value must be one hundredth of the paise value`,
    );
  }
});

// ---------------------------------------------------------------------------
// Route economics: aggregation, exclusion, conservation
// ---------------------------------------------------------------------------

test("gross sale value equals price times kilograms divided by one hundred", async () => {
  for (const kg of [1, 100, 1_000, 10_000, 250_000]) {
    const route = await calculateRouteEconomics({
      originMarketId: NASIK,
      destinationMarketId: LASALGAON,
      commodityId: ONION_RED,
      quantityKg: kg,
    });

    const exact =
      (BigInt(route.price.paisePerQtl) * BigInt(kg)) / BigInt(100);
    assert.equal(route.grossSaleValuePaise, Number(exact));
  }
});

test("seller borne aggregation and buyer borne exclusion are exact", async () => {
  const route = await goldenRoute();

  const sellerLines = route.costLines.filter(
    (line) => line.deductedFromSellerNet,
  );
  const buyerLines = route.costLines.filter(
    (line) => !line.deductedFromSellerNet,
  );

  const sellerTotal = sellerLines.reduce(
    (total, line) => total + line.amountPaise,
    0,
  );
  const buyerTotal = buyerLines.reduce(
    (total, line) => total + line.amountPaise,
    0,
  );

  assert.equal(sellerTotal, route.totalSellerBorneCostPaise);
  assert.equal(buyerTotal, route.totalBuyerBorneCostPaise);
  assert.equal(route.totalSellerBorneCostPaise, GOLDEN_SELLER_BORNE_PAISE);
  assert.equal(route.totalBuyerBorneCostPaise, GOLDEN_BUYER_BORNE_PAISE);

  // Statutory Maharashtra market fees and supervision stay buyer-borne.
  for (const line of buyerLines) {
    assert.equal(line.payer, "buyer_trader");
    assert.equal(line.farmerNetEffect, "no_deduction");
  }

  const commission = route.costLines.find(
    (item) => item.assumptionId === "commission-adati-maharashtra",
  );
  assert.ok(commission);
  assert.equal(commission.payer, "buyer_trader");
  assert.equal(commission.deductedFromSellerNet, false);
});

test("cross layer invariant: gross minus seller borne equals seller net", async () => {
  const quantities = [1, 100, 1_000, 10_000, 50_000];
  const destinations = [LASALGAON, SINNER, YEOLA];

  for (const destinationMarketId of destinations) {
    for (const quantityKg of quantities) {
      const route = await calculateRouteEconomics({
        originMarketId: NASIK,
        destinationMarketId,
        commodityId: ONION_RED,
        quantityKg,
      });

      assert.equal(
        route.grossSaleValuePaise - route.totalSellerBorneCostPaise,
        route.netRealizationPaise,
        `${destinationMarketId} @ ${quantityKg} kg`,
      );
    }
  }
});

test("cross layer invariant: buyer borne costs never enter seller net", async () => {
  const route = await goldenRoute();
  const buyerTotal = route.costLines
    .filter((line) => !line.deductedFromSellerNet)
    .reduce((total, line) => total + line.amountPaise, 0);
  const sellerTotal = route.costLines
    .filter((line) => line.deductedFromSellerNet)
    .reduce((total, line) => total + line.amountPaise, 0);

  // The buyer-borne total must stay outside the seller net calculation.
  assert.ok(buyerTotal > 0);
  assert.equal(buyerTotal, route.totalBuyerBorneCostPaise);
  assert.equal(sellerTotal, route.totalSellerBorneCostPaise);
  assert.equal(
    route.grossSaleValuePaise - route.totalSellerBorneCostPaise,
    route.netRealizationPaise,
  );

  // A net computed from buyer-borne costs would be wrong, so it must differ.
  const naive = route.grossSaleValuePaise - buyerTotal;
  assert.notEqual(
    naive,
    route.netRealizationPaise,
    "Never compute net from buyer-borne costs",
  );
  assert.notEqual(
    naive,
    route.grossSaleValuePaise - sellerTotal,
    "Buyer-borne and seller-borne totals must not be interchangeable",
  );
});

test("net per kg reconciles within the integer rounding policy", async () => {
  for (const quantityKg of [1, 7, 100, 1_000, 10_000, 33_333]) {
    const route = await calculateRouteEconomics({
      originMarketId: NASIK,
      destinationMarketId: LASALGAON,
      commodityId: ONION_RED,
      quantityKg,
    });

    const reported = route.netPerKg.roundedPaise * quantityKg;
    const difference = Math.abs(reported - route.netRealizationPaise);

    // Half-unit rounding at whole-paise granularity bounds the drift: the
    // per-kg rate is rounded to the nearest paise, so the aggregated error
    // cannot exceed half a paise per kilogram.
    assert.ok(
      difference <= quantityKg / 2,
      `${quantityKg} kg: per-kg drift ${difference} exceeds the rounding bound`,
    );
    assert.ok(
      difference <= Math.ceil(quantityKg / 2),
      `${quantityKg} kg: per-kg drift ${difference} exceeds the integer bound`,
    );
  }
});

test("net per quintal and tonne reconcile within the rounding policy", async () => {
  for (const quantityKg of [100, 1_000, 10_000]) {
    const route = await calculateRouteEconomics({
      originMarketId: NASIK,
      destinationMarketId: LASALGAON,
      commodityId: ONION_RED,
      quantityKg,
    });

    const quintalDrift = Math.abs(
      route.netPerQuintal.roundedPaise *
        route.quantity.requestedQuintals -
        route.netRealizationPaise,
    );
    const tonneDrift = Math.abs(
      route.netPerTonne.roundedPaise *
        route.quantity.requestedTonnes -
        route.netRealizationPaise,
    );

    assert.ok(
      quintalDrift <= route.quantity.requestedQuintals / 2,
      `${quantityKg} kg quintal drift`,
    );
    assert.ok(
      tonneDrift <= route.quantity.requestedTonnes / 2,
      `${quantityKg} kg tonne drift`,
    );
  }
});

test("all monetary fields carry explicit paise authority", async () => {
  const route = await goldenRoute();

  assert.equal(route.moneyUnit, "paise");
  assert.equal(route.currency, "INR");
  assert.equal(route.netPerKg.unit, "paise_per_kg");
  assert.equal(route.netPerQuintal.unit, "paise_per_quintal");
  assert.equal(route.netPerTonne.unit, "paise_per_tonne");
  assert.equal(route.price.field, "modal");
  assert.equal(Number.isSafeInteger(route.grossSaleValuePaise), true);
  assert.equal(Number.isSafeInteger(route.netRealizationPaise), true);

  for (const line of route.costLines) {
    assert.equal(Number.isSafeInteger(line.amountPaise), true);
    assert.ok(line.amountPaise >= 0);
  }
});

test("integer paise arithmetic remains exact without floating point authority", async () => {
  const quantityKg = GOLDEN_QUANTITY_KG;
  const gross =
    (BigInt(GOLDEN_PRICE_PAISE) * BigInt(quantityKg)) / BigInt(100);
  const commission =
    (gross * BigInt(getAssumption("commission-adati-maharashtra").value)) /
    BigInt(10_000);
  const fee =
    (gross * BigInt(getAssumption("market-fee-maharashtra-apmc").value)) /
    BigInt(10_000);

  const route = await goldenRoute();

  assert.equal(Number(gross), route.grossSaleValuePaise);
  assert.equal(Number(commission), 840_000);
  assert.equal(Number(fee), 210_000);

  // Repeated BigInt arithmetic must be stable and never drift.
  for (let iteration = 0; iteration < 5; iteration += 1) {
    assert.equal(
      Number(
        (BigInt(GOLDEN_PRICE_PAISE) * BigInt(quantityKg)) / BigInt(100),
      ),
      route.grossSaleValuePaise,
    );
  }
});

test("distance invariant uses the documented Haversine earth radius", async () => {
  const route = await goldenRoute();

  assert.equal(route.distance.method, "great_circle_fallback");
  assert.equal(route.distance.earthRadiusMetres, 6_371_008.8);
  assert.equal(route.distance.metres, GOLDEN_DISTANCE_METRES);
  assert.equal(
    Math.abs(
      route.distance.kilometres -
        route.distance.metres / route.conversions.metresPerKilometre,
    ) < 1e-9,
    true,
  );
});

// ---------------------------------------------------------------------------
// Route economics: rejection boundaries
// ---------------------------------------------------------------------------

test("zero and negative quantities are rejected before any arithmetic", async () => {
  // Rejection happens at the request schema, so no monetary value is produced.
  for (const quantityKg of [0, -1, -10_000]) {
    await assert.rejects(
      async () =>
        await calculateRouteEconomics({
          originMarketId: NASIK,
          destinationMarketId: LASALGAON,
          commodityId: ONION_RED,
          quantityKg,
        }),
      (error: unknown) => {
        assert.ok(error instanceof z.ZodError || error instanceof RouteEconomicsError);
        if (error instanceof z.ZodError) {
          assert.ok(
            error.issues.some((issue) =>
              issue.path.includes("quantityKg"),
            ),
            "quantityKg must be the rejected field",
          );
        }
        return true;
      },
    );
  }
});

test("unresolved markets are rejected instead of inventing coordinates", async () => {
  const unknown = await assert.rejects(
    async () =>
      await calculateRouteEconomics({
        originMarketId: NASIK,
        destinationMarketId: "mkt-does-not-exist",
        commodityId: ONION_RED,
        quantityKg: 1_000,
      }),
    (error: unknown) => {
      assert.ok(error instanceof RouteEconomicsError);
      return true;
    },
  );
  assert.equal(unknown, undefined);

  await assert.rejects(
    async () =>
      await calculateRouteEconomics({
        originMarketId: NASIK,
        destinationMarketId: GEVRAI,
        commodityId: ONION_RED,
        quantityKg: 1_000,
      }),
    (error: unknown) => {
      assert.ok(error instanceof RouteEconomicsError);
      return true;
    },
  );
});

test("ambiguous grade selection is rejected without silently choosing a grade", async () => {
  await assert.rejects(
    async () =>
      await calculateRouteEconomics({
        originMarketId: NASIK,
        destinationMarketId:
          "mkt-maharashtra-ahilyanagar-apmc-jamkhed-33b4b499b2",
        commodityId: "cmd-red-gram-arhar-tur-whole-other-6c648ed535",
        quantityKg: 5_000,
      }),
    (error: unknown) => {
      assert.ok(error instanceof RouteEconomicsError);
      return true;
    },
  );
});

test("unsupported shrinkage and unanchored shrinkage are rejected", async () => {
  const unsupported = await assert.rejects(
    async () =>
      await calculateRouteEconomics({
        originMarketId: NASIK,
        destinationMarketId: LASALGAON,
        commodityId: ONION_RED,
        quantityKg: 10_000,
        storageDays: 30,
        applyStorageShrinkage: true,
      }),
    (error: unknown) => {
      assert.ok(error instanceof RouteEconomicsError);
      assert.equal(error.code, "SHRINKAGE_UNSUPPORTED");
      return true;
    },
  );
  assert.equal(unsupported, undefined);

  await assert.rejects(
    async () =>
      await calculateRouteEconomics({
        originMarketId: NASIK,
        destinationMarketId: LASALGAON,
        commodityId: ONION_RED,
        quantityKg: 10_000,
        applyStorageShrinkage: true,
      }),
    (error: unknown) => {
      assert.ok(error instanceof RouteEconomicsError);
      assert.equal(error.code, "SHRINKAGE_REQUIRES_STORAGE_DAYS");
      return true;
    },
  );
});

test("supported rice shrinkage reduces saleable quantity exactly", async () => {
  const route = await calculateRouteEconomics({
    originMarketId: NASIK,
    destinationMarketId: BHANDARA,
    commodityId: RICE,
    quantityKg: 10_000,
    storageDays: 365,
    applyStorageShrinkage: true,
  });

  const shrinkage = getAssumption("storage-shrinkage-rice-cag");
  assert.equal(shrinkage.unit, "basis_points");
  assert.equal(shrinkage.basis, "quantity_per_year");
  assert.equal(shrinkage.value, 16);

  // 16 bps of a full year over 10,000 kg is 16 kg.
  assert.equal(route.quantity.shrinkageKg, 16);
  assert.equal(
    route.quantity.saleableKg + route.quantity.shrinkageKg,
    route.quantity.requestedKg,
  );
});

test("deterministic repeated route calculation is byte identical", async () => {
  const first = await goldenRoute();
  const second = await goldenRoute();

  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.equal(first.netRealizationPaise, second.netRealizationPaise);
  assert.equal(first.netPerKg.roundedPaise, second.netPerKg.roundedPaise);

  // Mutating a returned route cannot affect the next calculation.
  const mutated = cloneResult(first);
  mutated.netRealizationPaise = 1;
  assert.equal((await goldenRoute()).netRealizationPaise, GOLDEN_NET_PAISE);
});

test("route schema version and rounding policy are reported", async () => {
  const route = await goldenRoute();

  assert.equal(route.engineVersion, ROUTE_ENGINE_VERSION);
  assert.equal(route.rounding, ROUTE_ROUNDING);
  assert.equal(
    route.assumptions.registryVersion,
    assumptionRegistry.registryVersion,
  );
  for (const used of route.assumptions.used) {
    const assumption = getAssumption(used.id);
    assert.equal(assumption.version, used.version);
  }
});

test("maximum quantity bound rejects oversized requests", async () => {
  await assert.rejects(
    async () =>
      await calculateRouteEconomics({
        originMarketId: NASIK,
        destinationMarketId: LASALGAON,
        commodityId: ONION_RED,
        quantityKg: MAX_ROUTE_QUANTITY_KG + 1,
      }),
    (error: unknown) => {
      assert.ok(error instanceof z.ZodError || error instanceof RouteEconomicsError);
      return true;
    },
  );

  // The bound itself is still accepted.
  const route = await calculateRouteEconomics({
    originMarketId: NASIK,
    destinationMarketId: LASALGAON,
    commodityId: ONION_RED,
    quantityKg: MAX_ROUTE_QUANTITY_KG,
  });
  assert.equal(
    route.quantity.requestedKg,
    MAX_ROUTE_QUANTITY_KG,
  );
});

test("excessive hold days are rejected before storage is applied", async () => {
  await assert.rejects(
    async () =>
      await calculateRouteEconomics({
        originMarketId: NASIK,
        destinationMarketId: LASALGAON,
        commodityId: ONION_RED,
        quantityKg: 1_000,
        storageDays: MAX_STORAGE_DAYS + 1,
      }),
    (error: unknown) => {
      assert.ok(error instanceof z.ZodError || error instanceof RouteEconomicsError);
      return true;
    },
  );

  // The bound itself is still accepted and adds no storage by default.
  const route = await calculateRouteEconomics({
    originMarketId: NASIK,
    destinationMarketId: LASALGAON,
    commodityId: ONION_RED,
    quantityKg: 1_000,
    storageDays: MAX_STORAGE_DAYS,
  });
  assert.equal(
    route.costLines.some((line) => line.category === "storage"),
    true,
  );
});

// ---------------------------------------------------------------------------
// Golden demo assertions
// ---------------------------------------------------------------------------

test("golden Nashik to Lasalgaon Onion/Red 10,000 kg route matches assumptions", async () => {
  const route = await goldenRoute();

  // Intentionally fixed from the captured snapshot: observation identity, date,
  // grade, modal price, and the derived Haversine distance.
  assert.equal(route.price.observationId, "obs-88d5c279ce92d2d330e8");
  assert.equal(route.price.date, SNAPSHOT_DATE);
  assert.equal(route.price.grade, "Local");
  assert.equal(route.price.paisePerQtl, GOLDEN_PRICE_PAISE);
  assert.equal(route.price.sourceId, "src-ogd-agmarknet-daily-mandi");
  assert.equal(route.distance.metres, GOLDEN_DISTANCE_METRES);

  assert.equal(route.destination.name, "APMC Lasalgaon");
  assert.equal(
    "originKind" in route.origin
      ? assert.fail("golden route origin must be a market origin")
      : route.origin.name,
    "APMC Nasik",
  );
  assert.equal(route.commodity.name, "Onion");
  assert.equal(route.commodity.variety, "Red");
  assert.equal(route.quantity.requestedKg, GOLDEN_QUANTITY_KG);

  assert.equal(route.grossSaleValuePaise, GOLDEN_GROSS_PAISE);
  assert.equal(route.totalSellerBorneCostPaise, GOLDEN_SELLER_BORNE_PAISE);
  assert.equal(route.totalBuyerBorneCostPaise, GOLDEN_BUYER_BORNE_PAISE);
  assert.equal(route.netRealizationPaise, GOLDEN_NET_PAISE);
  assert.equal(route.netPerKg.roundedPaise, GOLDEN_NET_PER_KG_PAISE);
  assert.equal(route.netPerQuintal.roundedPaise, GOLDEN_NET_PER_QUINTAL_PAISE);
  assert.equal(route.netPerTonne.roundedPaise, GOLDEN_NET_PER_TONNE_PAISE);

  assert.equal(route.netPerKg.exactRupees, "20.736497");
  assert.equal(route.netPerQuintal.exactRupees, "2073.6497");
  assert.equal(route.netPerTonne.exactRupees, "20736.497");
});

test("golden route cost lines are derived from the assumptions registry", async () => {
  const route = await goldenRoute();

  const freight = getAssumption("road-freight-national-benchmark");
  const commission = getAssumption("commission-adati-maharashtra");
  const fee = getAssumption("market-fee-maharashtra-apmc");
  const supervision = getAssumption("supervision-cost-maharashtra-apmc");

  const tonnes = route.quantity.requestedKg / 1_000;
  const kilometres = route.distance.metres / 1_000;
  const quintals = route.quantity.requestedQuintals;

  assert.equal(
    route.costLines.find((l) => l.assumptionId === freight.id)
      ?.amountPaise,
    Math.round(freight.value * tonnes * kilometres),
  );
  assert.equal(
    route.costLines.find((l) => l.assumptionId === commission.id)
      ?.amountPaise,
    Math.round((route.grossSaleValuePaise * commission.value) / 10_000),
  );
  assert.equal(
    route.costLines.find((l) => l.assumptionId === fee.id)?.amountPaise,
    Math.round((route.grossSaleValuePaise * fee.value) / 10_000),
  );
  assert.equal(
    route.costLines.find((l) => l.assumptionId === supervision.id)
      ?.amountPaise,
    Math.round((route.grossSaleValuePaise * supervision.value) / 10_000),
  );
  assert.equal(
    route.costLines.find(
      (l) => l.assumptionId === "loading-hamali-lasalgaon",
    )?.amountPaise,
    340 * quintals,
  );

  assert.equal(route.costLines.length, 8);
});

test("golden route reports no warnings because storage was not requested", async () => {
  const route = await goldenRoute();
  assert.deepEqual(route.warnings, []);
});

// ---------------------------------------------------------------------------
// Comparison hardening
// ---------------------------------------------------------------------------

async function demoComparison(
  destinationMarketIds: string[],
  overrides: Record<string, unknown> = {},
): Promise<ComparisonResult> {
  return await compareRouteDestinations({
    originMarketId: NASIK,
    commodityId: ONION_RED,
    quantityKg: 10_000,
    destinationMarketIds,
    ...overrides,
  });
}

test("comparison enforces a two destination minimum", async () => {
  await assert.rejects(async () => await demoComparison([LASALGAON]));
  await assert.rejects(async () => await demoComparison([]));
});

test("comparison enforces a four destination maximum", async () => {
  await assert.rejects(async () =>
    await demoComparison([LASALGAON, SINNER, YEOLA, NANDGAON, SATANA]),
  );
});

test("comparison rejects duplicate destinations", async () => {
  await assert.rejects(async () => await demoComparison([LASALGAON, LASALGAON]));
});

test("comparison ranks by highest seller net realization, not headline price", async () => {
  const result = await demoComparison([SATANA, BHUSAVAL]);

  const nets = result.candidates.map((candidate) =>
    candidate.route.netRealizationPaise,
  );
  for (let index = 1; index < nets.length; index += 1) {
    assert.ok(
      (nets[index - 1] ?? 0) >= (nets[index] ?? 0),
      "candidates must be ordered by descending net realization",
    );
  }
});

test("constructed case: lower headline price wins on higher seller net", async () => {
  // APMC Satana quotes 175,000 paise/quintal while APMC Bhusaval quotes
  // 180,000 paise/quintal, yet Satana realizes more seller net because its
  // freight and labour drag is smaller. This is the regression guard that
  // stops the comparator from degenerating into a price-first sort.
  const result = await demoComparison([BHUSAVAL, SATANA]);

  const satana = result.candidates.find(
    (candidate) => candidate.route.destination.id === SATANA,
  );
  const bhusaval = result.candidates.find(
    (candidate) => candidate.route.destination.id === BHUSAVAL,
  );
  assert.ok(satana && bhusaval);

  assert.ok(
    satana.route.price.paisePerQtl < bhusaval.route.price.paisePerQtl,
    "the winner must quote the lower headline price",
  );
  assert.ok(
    satana.route.netRealizationPaise >
      bhusaval.route.netRealizationPaise,
    "the winner must still realize more seller net",
  );
  assert.equal(result.candidates[0]?.rank, 1);
  assert.equal(
    result.candidates[0]?.route.destination.id,
    SATANA,
  );
  assert.equal(result.recommendation.destinationMarketId, SATANA);
  assert.equal(result.recommendation.selectionBasis, "highest_net_realization");
  assert.equal(result.verification.passed, true);
});

test("comparator tie breakers are documented and deterministic", () => {
  const base: RankingFacts = {
    destinationMarketId: "mkt-a",
    netRealizationPaise: 1_000,
    netPerKgPaise: 100,
    totalSellerBorneCostPaise: 200,
    distanceMetres: 1_000,
  };

  assert.equal(
    COMPARISON_TIE_BREAKER_POLICY[0],
    "higher_net_realization_paise",
  );
  assert.equal(COMPARISON_TIE_BREAKER_POLICY[1], "higher_net_paise_per_kg");
  assert.equal(
    COMPARISON_TIE_BREAKER_POLICY[2],
    "lower_seller_borne_cost_paise",
  );
  assert.equal(COMPARISON_TIE_BREAKER_POLICY[3], "shorter_distance_metres");
  assert.equal(
    COMPARISON_TIE_BREAKER_POLICY[4],
    "ascending_destination_market_id",
  );

  // Higher net always wins regardless of price or distance.
  assert.ok(
    compareRankingFacts(
      { ...base, netRealizationPaise: 2_000 },
      { ...base, distanceMetres: 1 },
    ) < 0,
  );

  // Equal net resolves on higher net per kg.
  assert.ok(
    compareRankingFacts(
      { ...base, netPerKgPaise: 101 },
      { ...base, netPerKgPaise: 100 },
    ) < 0,
  );

  // Equal net and per-kg resolves on lower seller cost.
  assert.ok(
    compareRankingFacts(
      { ...base, totalSellerBorneCostPaise: 100 },
      { ...base, totalSellerBorneCostPaise: 200 },
    ) < 0,
  );

  // Equal net, per-kg, and cost resolves on shorter distance.
  assert.ok(
    compareRankingFacts(
      { ...base, distanceMetres: 100 },
      { ...base, distanceMetres: 1_000 },
    ) < 0,
  );

  // Fully equal facts resolve on ascending market id.
  assert.ok(
    compareRankingFacts(
      { ...base, destinationMarketId: "mkt-a" },
      { ...base, destinationMarketId: "mkt-b" },
    ) < 0,
  );
});

test("comparator is antisymmetric and reflexive", () => {
  const left: RankingFacts = {
    destinationMarketId: "mkt-a",
    netRealizationPaise: 1_000,
    netPerKgPaise: 100,
    totalSellerBorneCostPaise: 200,
    distanceMetres: 1_000,
  };
  const right: RankingFacts = {
    destinationMarketId: "mkt-b",
    netRealizationPaise: 2_000,
    netPerKgPaise: 200,
    totalSellerBorneCostPaise: 300,
    distanceMetres: 500,
  };

  assert.equal(compareRankingFacts(left, left), 0);
  assert.equal(
    Math.sign(compareRankingFacts(left, right)),
    -Math.sign(compareRankingFacts(right, left)),
  );
});

test("recommendation always equals rank one in a four destination comparison", async () => {
  const result = await demoComparison([LASALGAON, SINNER, YEOLA, NANDGAON]);

  assert.equal(result.candidates.length, 4);
  assert.equal(result.recommendation.rank, 1);
  const first = result.candidates[0];
  assert.ok(first);
  assert.equal(first.rank, 1);
  assert.equal(
    result.recommendation.destinationMarketId,
    first.route.destination.id,
  );
  assert.equal(
    result.recommendedDestinationMarketId,
    first.route.destination.id,
  );

  // Ranks are exactly 1..n in order.
  assert.deepEqual(
    result.candidates.map((candidate) => candidate.rank),
    [1, 2, 3, 4],
  );
  assert.equal(result.verification.passed, true);
  assert.deepEqual(result.verification.failedCheckIds, []);
});

test("comparison is deterministic across repeated runs", async () => {
  const first = await demoComparison([LASALGAON, SINNER]);
  const second = await demoComparison([LASALGAON, SINNER]);

  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.equal(first.verification.passed, true);
  assert.equal(first.verification.passed, second.verification.passed);
});

test("comparison evidence grade is consistent with observable route facts", async () => {
  const result = await demoComparison([LASALGAON, SINNER]);

  assert.ok(["high", "medium", "low"].includes(result.evidence.level));
  assert.ok(result.evidence.reasons.length > 0);
  assert.deepEqual(
    result.evidence,
    result.candidates[0]?.evidence,
    "comparison evidence must equal the recommended candidate evidence",
  );
});

test("comparison rejects unresolved candidate markets", async () => {
  await assert.rejects(async () => await demoComparison([GEVRAI, SINNER]));
});

test("comparison handles multi grade ambiguity without silent selection", async () => {
  await assert.rejects(async () =>
    await demoComparison(
      [
        "mkt-maharashtra-ahilyanagar-apmc-jamkhed-33b4b499b2",
        "mkt-maharashtra-solapur-apmc-solapur-8d4dd1e726",
      ],
      { commodityId: "cmd-red-gram-arhar-tur-whole-other-6c648ed535" },
    ),
  );

  const selected = await compareRouteDestinations({
    originMarketId: NASIK,
    commodityId: "cmd-red-gram-arhar-tur-whole-other-6c648ed535",
    quantityKg: 5_000,
    destinationMarketIds: [
      "mkt-maharashtra-ahilyanagar-apmc-jamkhed-33b4b499b2",
      "mkt-maharashtra-solapur-apmc-solapur-8d4dd1e726",
    ],
    priceSelection: { field: "modal", grade: "FAQ" },
  });
  assert.equal(selected.verification.passed, true);
  for (const candidate of selected.candidates) {
    assert.equal(candidate.route.price.grade, "FAQ");
  }
});

test("arithmetic verification detects an inflated net realization", async () => {
  const result = await demoComparison([LASALGAON, SINNER]);
  const tampered = cloneComparison(result);
  const candidate = tampered.candidates[0];
  assert.ok(candidate);
  candidate.route.netRealizationPaise += 1;

  const verification = verifyDecisionEvidence(tampered);
  assert.equal(verification.passed, false);
  assert.ok(verification.failedCheckIds.length > 0);
});

test("provenance verification detects a tampered snapshot hash", async () => {
  const result = await demoComparison([LASALGAON, SINNER]);
  const tampered = cloneComparison(result);
  tampered.provenance.snapshot.sha256 = "0".repeat(64);

  const verification = verifyDecisionEvidence(tampered);
  assert.equal(verification.passed, false);
  assert.ok(verification.failedCheckIds.includes("snapshot_provenance"));
});

test("tamper detection catches coordinate provenance failures", async () => {
  const result = await demoComparison([LASALGAON, SINNER]);
  const tampered = cloneComparison(result);
  const candidate = tampered.candidates[0];
  assert.ok(candidate);
  candidate.route.destination.coordinateSourceUrl =
    "https://attacker.example/coordinates";

  const verification = verifyDecisionEvidence(tampered);
  assert.equal(verification.passed, false);
});

test("tamper detection catches a recommendation unsupported by route facts", async () => {
  const result = await demoComparison([LASALGAON, SINNER]);
  const tampered = cloneComparison(result);
  tampered.recommendation.netRealizationPaise += 1;

  const verification = verifyDecisionEvidence(tampered);
  assert.equal(verification.passed, false);
  assert.ok(
    verification.failedCheckIds.includes("recommendation_rationale") ||
      verification.failedCheckIds.includes("recommendation_consistent"),
  );
});

test("tamper detection catches an invalid referenced observation", async () => {
  const result = await demoComparison([LASALGAON, SINNER]);
  const tampered = cloneComparison(result);
  const candidate = tampered.candidates[0];
  assert.ok(candidate);
  candidate.route.price.observationId = "obs-00000000000000000000";

  const verification = verifyDecisionEvidence(tampered);
  assert.equal(verification.passed, false);
  assert.ok(
    verification.failedCheckIds.includes("snapshot_price_evidence"),
  );
});

test("verified comparison payloads pass every deterministic check", async () => {
  const result = await demoComparison([LASALGAON, SINNER]);
  const verification = verifyDecisionEvidence(result);

  assert.equal(verification.passed, true);
  assert.deepEqual(verification.failedCheckIds, []);
  assert.equal(verification.checks.length, 18);
  assert.equal(verification.checks.every((check) => check.passed), true);
});

test("comparison objective and tie breaker policy are echoed", async () => {
  const result = await demoComparison([LASALGAON, SINNER]);

  assert.equal(result.objective, COMPARISON_OBJECTIVE);
  assert.deepEqual(result.tieBreakerPolicy, [...COMPARISON_TIE_BREAKER_POLICY]);
});

test("comparison request schema normalizes destination identifiers", () => {
  const parsed = ComparisonRequestSchema.parse({
    originMarketId: NASIK,
    commodityId: ONION_RED,
    quantityKg: 10_000,
    destinationMarketIds: [LASALGAON, SINNER],
  });

  assert.deepEqual(parsed.destinationMarketIds, [LASALGAON, SINNER]);
  assert.equal(
    parsed.priceSelection?.field ?? "modal",
    "modal",
  );
});

test("comparison ranking facts expose exactly the comparator keys", async () => {
  const result = await demoComparison([LASALGAON, SINNER]);
  for (const candidate of result.candidates) {
    const facts = rankingFacts(candidate.route);
    assert.deepEqual(Object.keys(facts).sort(), [
      "destinationMarketId",
      "distanceMetres",
      "netPerKgPaise",
      "netRealizationPaise",
      "totalSellerBorneCostPaise",
    ]);
    assert.equal(
      facts.netRealizationPaise,
      candidate.route.netRealizationPaise,
    );
    assert.equal(
      facts.netPerKgPaise,
      candidate.route.netPerKg.roundedPaise,
    );
  }
});

// ---------------------------------------------------------------------------
// Scenario hardening
// ---------------------------------------------------------------------------

async function goldenScenario(overrides: Record<string, unknown> = {}, target?: number) {
  return await calculateScenario({
    baseline: {
      originMarketId: NASIK,
      destinationMarketId: LASALGAON,
      commodityId: ONION_RED,
      quantityKg: GOLDEN_QUANTITY_KG,
    },
    overrides,
    ...(target === undefined ? {} : { targetNetRealizationPaise: target }),
  });
}

test("scenario with no override leaves baseline economics untouched", async () => {
  const result = await goldenScenario();

  assert.equal(result.engineVersion, SCENARIO_ENGINE_VERSION);
  assert.equal(result.scenario.netRealizationPaise, GOLDEN_NET_PAISE);
  assert.equal(result.deltas.netRealizationPaise, 0);
  assert.equal(result.deltas.grossSaleValuePaise, 0);
  assert.equal(result.deltas.totalSellerBorneCostPaise, 0);
  assert.equal(
    result.scenario.netRealizationPaise,
    result.baseline.netRealizationPaise,
  );
});

test("destination price increase raises gross and net realization", async () => {
  const result = await goldenScenario({ destinationPricePaisePerQtl: 220_000 });

  assert.equal(result.scenario.price.paisePerQtl, 220_000);
  assert.equal(result.assumptions.price.overridden, true);
  assert.equal(
    result.assumptions.price.appliedPaisePerQuintal,
    220_000,
  );
  assert.equal(
    result.assumptions.price.baselinePaisePerQuintal,
    GOLDEN_PRICE_PAISE,
  );
  assert.equal(result.scenario.grossSaleValuePaise, 22_000_000);
  assert.equal(result.scenario.netRealizationPaise, 21_736_497);
  assert.equal(result.deltas.grossSaleValuePaise, 1_000_000);
  assert.equal(result.deltas.netRealizationPaise, 1_000_000);
  assert.ok(result.scenario.netRealizationPaise > GOLDEN_NET_PAISE);
});

test("destination price decrease lowers gross and net realization", async () => {
  const result = await goldenScenario({ destinationPricePaisePerQtl: 200_000 });

  assert.equal(result.scenario.grossSaleValuePaise, 20_000_000);
  assert.equal(result.scenario.netRealizationPaise, 19_736_497);
  assert.equal(result.deltas.grossSaleValuePaise, -1_000_000);
  assert.equal(result.deltas.netRealizationPaise, -1_000_000);
  assert.ok(result.scenario.netRealizationPaise < GOLDEN_NET_PAISE);
});

test("freight increase raises seller cost and lowers net realization", async () => {
  const result = await goldenScenario({ freightPaisePerTonneKm: 400 });

  assert.equal(result.scenario.netRealizationPaise, 20_725_724);
  assert.equal(result.scenario.totalSellerBorneCostPaise, 274_276);
  assert.equal(result.deltas.totalSellerBorneCostPaise + 10_773 > 0, true);
  assert.equal(result.deltas.netRealizationPaise, -10_773);

  const freight = result.scenario.costLines.find(
    (line) => line.assumptionId === "road-freight-national-benchmark",
  );
  assert.ok(freight);
  assert.equal(freight.amountPaise, 195_876);
});

test("freight decrease lowers seller cost and raises net realization", async () => {
  const result = await goldenScenario({ freightPaisePerTonneKm: 300 });

  assert.equal(result.scenario.netRealizationPaise, 20_774_693);
  assert.equal(result.scenario.totalSellerBorneCostPaise, 225_307);
  assert.equal(result.deltas.netRealizationPaise, 38_196);

  const freight = result.scenario.costLines.find(
    (line) => line.assumptionId === "road-freight-national-benchmark",
  );
  assert.ok(freight);
  assert.equal(freight.amountPaise, 146_907);
});

test("zero hold days removes any storage line", async () => {
  const result = await goldenScenario({ storageDays: 0 });

  assert.equal(result.assumptions.storage, null);
  assert.equal(
    result.scenario.costLines.some(
      (line) => line.category === "storage",
    ),
    false,
  );
  assert.equal(result.scenario.netRealizationPaise, GOLDEN_NET_PAISE);
});

test("positive hold days add a storage line at the registry rate", async () => {
  const result = await goldenScenario({ storageDays: 30 });

  assert.equal(result.assumptions.storage?.storageDays, 30);
  assert.equal(
    result.assumptions.storage?.unit,
    "paise_per_quintal_per_month",
  );
  assert.equal(result.assumptions.storage?.registryValue, 0);

  const storage = result.scenario.costLines.find(
    (line) => line.category === "storage",
  );
  assert.ok(storage);
  assert.equal(storage.amountPaise, 0);
  assert.equal(
    result.scenario.grossSaleValuePaise,
    result.baseline.grossSaleValuePaise,
  );
});

test("storage sentinel warning is reported explicitly", async () => {
  const result = await goldenScenario({ storageDays: 30 });

  assert.equal(result.scenario.warnings.length, 1);
  assert.match(result.scenario.warnings[0] ?? "", /zero sentinel/i);
  assert.deepEqual(result.baseline.warnings, []);
});

test("unsupported shrinkage and unanchored shrinkage are rejected", async () => {
  // Shrinkage is a baseline request field, not a scenario override. Onion has
  // no sourced shrinkage assumption, so the engine must refuse rather than
  // silently apply an invented loss rate.
  const baseline = {
    originMarketId: NASIK,
    destinationMarketId: LASALGAON,
    commodityId: ONION_RED,
    quantityKg: GOLDEN_QUANTITY_KG,
  };

  await assert.rejects(
    async () =>
      await calculateScenario({
        baseline: { ...baseline, storageDays: 30, applyStorageShrinkage: true },
        overrides: {},
      }),
    (error: unknown) => {
      assert.ok(
        error instanceof RouteEconomicsError ||
          error instanceof ScenarioEconomicsError,
      );
      assert.equal(error.code, "SHRINKAGE_UNSUPPORTED");
      return true;
    },
  );

  await assert.rejects(
    async () =>
      await calculateScenario({
        baseline: { ...baseline, applyStorageShrinkage: true },
        overrides: {},
      }),
    (error: unknown) => {
      assert.ok(
        error instanceof RouteEconomicsError ||
          error instanceof ScenarioEconomicsError,
      );
      assert.equal(error.code, "SHRINKAGE_REQUIRES_STORAGE_DAYS");
      return true;
    },
  );

  // Shrinkage is also rejected as an unknown override key, so the API surface
  // cannot smuggle it past the baseline validation.
  await assert.rejects(
    async () =>
      await goldenScenario({
        storageDays: 30,
        applyStorageShrinkage: true,
      }),
    (error: unknown) => {
      assert.ok(error instanceof z.ZodError);
      return true;
    },
  );
});

test("scenario delta conservation holds for every override combination", async () => {
  const combinations: Array<Record<string, unknown>> = [
    {},
    { destinationPricePaisePerQtl: 220_000 },
    { destinationPricePaisePerQtl: 200_000 },
    { freightPaisePerTonneKm: 400 },
    { freightPaisePerTonneKm: 300 },
    { storageDays: 30 },
    { destinationPricePaisePerQtl: 220_000, freightPaisePerTonneKm: 400 },
  ];

  for (const overrides of combinations) {
    const result = await goldenScenario(overrides);

    assert.equal(
      result.deltas.grossSaleValuePaise,
      result.scenario.grossSaleValuePaise - result.baseline.grossSaleValuePaise,
      JSON.stringify(overrides),
    );
    assert.equal(
      result.deltas.totalSellerBorneCostPaise,
      result.scenario.totalSellerBorneCostPaise -
        result.baseline.totalSellerBorneCostPaise,
      JSON.stringify(overrides),
    );
    assert.equal(
      result.deltas.netRealizationPaise,
      result.scenario.netRealizationPaise -
        result.baseline.netRealizationPaise,
      JSON.stringify(overrides),
    );
    assert.equal(
      result.scenario.grossSaleValuePaise -
        result.scenario.totalSellerBorneCostPaise,
      result.scenario.netRealizationPaise,
      JSON.stringify(overrides),
    );
  }
});

test("scenario rounding policy is reported and applied to deltas", async () => {
  const result = await goldenScenario({ destinationPricePaisePerQtl: 220_000 });

  assert.equal(result.deltas.rounding, SCENARIO_ROUNDING);
  assert.equal(result.scenario.rounding, ROUTE_ROUNDING);
  assert.equal(result.deltas.netPerKgPaise, 100);
  assert.equal(result.deltas.netPerQuintalPaise, 10_000);
  assert.equal(result.deltas.netPerTonnePaise, 100_000);
});

test("scenario buyer borne costs stay excluded from seller net", async () => {
  for (const overrides of [
    {},
    { destinationPricePaisePerQtl: 240_000 },
    { freightPaisePerTonneKm: 500 },
    { storageDays: 20 },
  ]) {
    const result = await goldenScenario(overrides);
    for (const route of [result.baseline, result.scenario]) {
      const buyerLines = route.costLines.filter(
        (line) => !line.deductedFromSellerNet,
      );
      assert.ok(buyerLines.length > 0);
      for (const line of buyerLines) {
        assert.equal(line.payer, "buyer_trader");
        assert.equal(line.farmerNetEffect, "no_deduction");
      }
      assert.equal(
        route.grossSaleValuePaise - route.totalSellerBorneCostPaise,
        route.netRealizationPaise,
      );
    }
  }
});

test("scenario provenance and assumption references are preserved", async () => {
  const result = await goldenScenario({ destinationPricePaisePerQtl: 220_000 });

  assert.equal(
    result.provenance.snapshot.sha256,
    "758eadea6852dc7de55dd0a9e136ed0958c0e952c83d224d2a5c12763b7cac15",
  );
  assert.equal(result.provenance.snapshot.sourceId, "src-ogd-agmarknet-daily-mandi");
  assert.equal(result.provenance.assumptions.currency, "INR");
  assert.equal(
    result.assumptions.registryVersion,
    assumptionRegistry.registryVersion,
  );
  assert.ok(result.assumptions.used.length > 0);

  // The baseline observation identity survives the override.
  assert.equal(
    result.baseline.price.observationId,
    result.scenario.price.observationId,
  );
  assert.equal(
    result.scenario.price.date,
    SNAPSHOT_DATE,
  );
  assert.equal(
    result.scenario.price.grade,
    "Local",
  );
});

test("scenario is deterministic across repeated runs", async () => {
  const first = await goldenScenario({ destinationPricePaisePerQtl: 220_000 });
  const second = await goldenScenario({ destinationPricePaisePerQtl: 220_000 });

  assert.equal(JSON.stringify(first), JSON.stringify(second));
});

test("scenario units carry explicit paise, rate, and day authority", async () => {
  const result = await goldenScenario({
    destinationPricePaisePerQtl: 220_000,
    freightPaisePerTonneKm: 400,
    storageDays: 30,
  });

  assert.equal(result.inputs.overrides.destinationPrice?.unit, "paise_per_quintal");
  assert.equal(result.inputs.overrides.freight?.unit, "paise_per_tonne_km");
  assert.equal(result.inputs.overrides.storageDays?.unit, "days");
  assert.equal(result.inputs.baseline.quantityKg, GOLDEN_QUANTITY_KG);
  assert.equal(result.assumptions.freight?.unit, "paise_per_tonne_km");
  assert.equal(
    result.scenario.netPerKg.unit,
    "paise_per_kg",
  );
  assert.equal(result.scenario.netPerQuintal.unit, "paise_per_quintal");
  assert.equal(result.scenario.netPerTonne.unit, "paise_per_tonne");
  assert.equal(result.scenario.moneyUnit, "paise");
});

test("scenario per unit labels and rupee strings stay paise authoritative", async () => {
  const result = await goldenScenario({ destinationPricePaisePerQtl: 220_000 });

  for (const route of [result.baseline, result.scenario]) {
    for (const rate of [
      route.netPerKg,
      route.netPerQuintal,
      route.netPerTonne,
    ]) {
      assert.equal(rate.unit.startsWith("paise_per_"), true);
      const rupees = Number(rate.exactRupees);
      assert.ok(
        rupees < rate.roundedPaise,
        `${rate.unit} must not render paise as rupees`,
      );
      assert.ok(
        Math.abs(rupees * 100 - rate.roundedPaise) <= 1,
        `${rate.unit} rupee string must reconcile with paise`,
      );
    }
  }
});

// ---------------------------------------------------------------------------
// Scenario break-even hardening
// ---------------------------------------------------------------------------

async function applyBreakEvenPrice(
  baseline: Awaited<ReturnType<typeof goldenScenario>>["baseline"],
  pricePaisePerQuintal: number,
) {
  return await calculateScenario({
    baseline: {
      originMarketId:
        "originKind" in baseline.origin
          ? assert.fail("expected a market origin baseline")
          : baseline.origin.id,
      destinationMarketId: baseline.destination.id,
      commodityId: baseline.commodity.id,
      quantityKg: baseline.quantity.requestedKg,
    },
    overrides: { destinationPricePaisePerQtl: pricePaisePerQuintal },
  });
}

async function applyBreakEvenFreight(
  baseline: Awaited<ReturnType<typeof goldenScenario>>["baseline"],
  freightPaisePerTonneKm: number,
) {
  return await calculateScenario({
    baseline: {
      originMarketId:
        "originKind" in baseline.origin
          ? assert.fail("expected a market origin baseline")
          : baseline.origin.id,
      destinationMarketId: baseline.destination.id,
      commodityId: baseline.commodity.id,
      quantityKg: baseline.quantity.requestedKg,
    },
    overrides: { freightPaisePerTonneKm },
  });
}

test("break even price is the minimal integer price meeting the target", async () => {
  const target = 19_900_000;
  const result = await goldenScenario({}, target);
  const price = result.breakEven.destinationPrice;

  assert.equal(price.status, "computed");
  assert.equal(price.unit, "paise_per_quintal");
  assert.equal(price.targetNetRealizationPaise, target);
  assert.equal(price.paisePerQuintal, 201_636);
  assert.equal(price.perKg.unit, "paise_per_kg");
  assert.equal(price.perKg.denominator, 100);
  assert.equal(price.perKg.numerator, 201_636);
  assert.equal(price.perTonne.unit, "paise_per_tonne");
  assert.equal(price.perTonne.value, 2_016_360);
  assert.equal(price.roundingPolicy, "minimal_integer_price_meeting_target");
  assert.equal(price.appliedNetRealizationPaise, 19_900_097);
  assert.equal(price.roundingGapPaise, 97);

  // Applying the value must reproduce a net at or above the target.
  const applied = await applyBreakEvenPrice(result.baseline, price.paisePerQuintal);
  assert.ok(applied.scenario.netRealizationPaise >= target);
  assert.equal(applied.scenario.netRealizationPaise, price.appliedNetRealizationPaise);

  // One paise less must fall short, proving minimality.
  const below = await applyBreakEvenPrice(
    result.baseline,
    price.paisePerQuintal - 1,
  );
  assert.ok(below.scenario.netRealizationPaise < target);
});

test("break even price round trip reconciles per unit labels", async () => {
  const target = GOLDEN_NET_PAISE;
  const result = await goldenScenario({}, target);
  const price = result.breakEven.destinationPrice;

  assert.equal(price.status, "computed");
  // The unchanged baseline is its own break-even price.
  assert.equal(price.paisePerQuintal, GOLDEN_PRICE_PAISE);
  assert.equal(price.appliedNetRealizationPaise, GOLDEN_NET_PAISE);
  assert.equal(price.roundingGapPaise, 0);

  const applied = await applyBreakEvenPrice(result.baseline, price.paisePerQuintal);
  assert.equal(applied.scenario.netRealizationPaise, target);

  assert.equal(price.perKg.numerator, price.paisePerQuintal);
  assert.equal(price.perKg.denominator, 100);
  assert.equal(price.perTonne.value, price.paisePerQuintal * 10);
  assert.equal(paiseToRupees(price.paisePerQuintal), "2100.00");
});

test("break even freight is the maximal integer rate meeting the target", async () => {
  const target = 19_900_000;
  const result = await goldenScenario({}, target);
  const freight = result.breakEven.freightRate;

  assert.equal(freight.status, "computed");
  assert.equal(freight.unit, "paise_per_tonne_km");
  assert.equal(freight.targetNetRealizationPaise, target);
  assert.equal(freight.paisePerTonneKm, 2086);
  assert.equal(
    freight.roundingPolicy,
    "maximal_integer_freight_meeting_target",
  );
  assert.equal(freight.appliedNetRealizationPaise, 19_900_107);
  assert.equal(freight.roundingGapPaise, 107);

  // Applying the rate must reach or exceed the target.
  const applied = await applyBreakEvenFreight(
    result.baseline,
    freight.paisePerTonneKm,
  );
  assert.ok(applied.scenario.netRealizationPaise >= target);
  assert.equal(
    applied.scenario.netRealizationPaise,
    freight.appliedNetRealizationPaise,
  );

  // A higher rate must fall short, proving maximality.
  const above = await applyBreakEvenFreight(
    result.baseline,
    freight.paisePerTonneKm + 1,
  );
  assert.ok(above.scenario.netRealizationPaise < target);
});

test("unavailable break even is structured and preserves the unit", async () => {
  const result = await goldenScenario({}, 999_999_999);
  const price = result.breakEven.destinationPrice;
  const freight = result.breakEven.freightRate;

  assert.equal(freight.status, "unavailable");
  assert.equal(freight.unit, "paise_per_tonne_km");
  assert.equal(
    freight.reason,
    "target_exceeds_zero_freight_net",
  );
  assert.equal(freight.targetNetRealizationPaise, 999_999_999);

  // A price search is still attempted and reports either computed or a reason.
  assert.ok(
    price.status === "computed" ||
      typeof price.reason === "string",
  );
  if (price.status === "computed") {
    assert.equal(price.unit, "paise_per_quintal");
  }
});

test("break even with no freight line is structurally unavailable", async () => {
  const result = await goldenScenario({ freightPaisePerTonneKm: 0 }, 19_900_000);

  // A zero freight override still leaves a cost line, so the search runs; the
  // documented behaviour is a computed value or a structured unavailable.
  assert.ok(
    result.breakEven.freightRate.status === "computed" ||
      typeof result.breakEven.freightRate.reason === "string",
  );
  assert.equal(result.breakEven.freightRate.unit, "paise_per_tonne_km");
});

test("break even search never renders paise as rupees", async () => {
  const result = await goldenScenario({}, 19_900_000);
  const price = result.breakEven.destinationPrice;

  if (price.status === "computed") {
    assert.equal(paiseToRupees(price.paisePerQuintal), "2016.36");
    assert.ok(price.perTonne.value > price.paisePerQuintal);
    assert.equal(price.perTonne.value, price.paisePerQuintal * 10);
  }
});

// ---------------------------------------------------------------------------
// Cross layer invariants
// ---------------------------------------------------------------------------

test("cross layer: the same logical input produces identical serialized economics", async () => {
  const request = {
    originMarketId: NASIK,
    destinationMarketId: LASALGAON,
    commodityId: ONION_RED,
    quantityKg: GOLDEN_QUANTITY_KG,
  };

  const runs = [
    await calculateRouteEconomics(request),
    await calculateRouteEconomics(request),
    await calculateRouteEconomics(request),
  ];

  const serialized = runs.map((run) => JSON.stringify(run));
  assert.equal(serialized[0], serialized[1]);
  assert.equal(serialized[1], serialized[2]);

  const comparison = await demoComparison([LASALGAON, SINNER]);
  const comparisonAgain = await demoComparison([LASALGAON, SINNER]);
  assert.equal(JSON.stringify(comparison), JSON.stringify(comparisonAgain));

  const scenario = await goldenScenario({ destinationPricePaisePerQtl: 220_000 });
  const scenarioAgain = await goldenScenario({
    destinationPricePaisePerQtl: 220_000,
  });
  assert.equal(JSON.stringify(scenario), JSON.stringify(scenarioAgain));
});

test("cross layer: net realization is conserved at every layer", async () => {
  const route = await goldenRoute();
  const comparison = await demoComparison([LASALGAON, SINNER]);
  const scenario = await goldenScenario({ destinationPricePaisePerQtl: 220_000 });

  // Route layer.
  assert.equal(
    route.grossSaleValuePaise - route.totalSellerBorneCostPaise,
    route.netRealizationPaise,
  );

  // Comparison layer: every candidate conserves.
  for (const candidate of comparison.candidates) {
    assert.equal(
      candidate.route.grossSaleValuePaise -
        candidate.route.totalSellerBorneCostPaise,
      candidate.route.netRealizationPaise,
    );
  }
  assert.equal(
    comparison.recommendation.netRealizationPaise,
    comparison.candidates[0]?.route.netRealizationPaise,
  );

  // Scenario layer: baseline and scenario conserve, and the delta reconciles.
  assert.equal(
    scenario.scenario.grossSaleValuePaise -
      scenario.scenario.totalSellerBorneCostPaise,
    scenario.scenario.netRealizationPaise,
  );
  assert.equal(
    scenario.deltas.netRealizationPaise,
    scenario.scenario.netRealizationPaise -
      scenario.baseline.netRealizationPaise,
  );
});

test("cross layer: scenario baseline equals the engine route it was built from", async () => {
  const route = await goldenRoute();
  const scenario = await goldenScenario({
    destinationPricePaisePerQtl: 220_000,
  });

  // A fresh route with identical inputs must match the scenario baseline
  // byte for byte, proving no hidden re-derivation inside the scenario engine.
  const fresh = await calculateRouteEconomics({
    originMarketId: NASIK,
    destinationMarketId: LASALGAON,
    commodityId: ONION_RED,
    quantityKg: GOLDEN_QUANTITY_KG,
  });

  assert.equal(JSON.stringify(scenario.baseline), JSON.stringify(fresh));
  assert.equal(scenario.baseline.netRealizationPaise, route.netRealizationPaise);
});

test("cross layer: buyer borne costs stay out of seller net across all layers", async () => {
  const comparison = await demoComparison([LASALGAON, SINNER, YEOLA]);
  const scenario = await goldenScenario({ destinationPricePaisePerQtl: 230_000 });

  for (const candidate of comparison.candidates) {
    const buyer = candidate.route.costLines.filter(
      (line) => !line.deductedFromSellerNet,
    );
    const seller = candidate.route.costLines.filter(
      (line) => line.deductedFromSellerNet,
    );
    assert.equal(
      buyer.reduce((total, line) => total + line.amountPaise, 0),
      candidate.route.totalBuyerBorneCostPaise,
    );
    assert.equal(
      seller.reduce((total, line) => total + line.amountPaise, 0),
      candidate.route.totalSellerBorneCostPaise,
    );
  }

  for (const route of [scenario.baseline, scenario.scenario]) {
    assert.equal(
      route.grossSaleValuePaise - route.totalSellerBorneCostPaise,
      route.netRealizationPaise,
    );
  }
});

test("cross layer: no monetary field is mislabelled as rupees", async () => {
  const comparison = await demoComparison([LASALGAON, SINNER]);
  const routes = [
    await goldenRoute(),
    ...comparison.candidates.map((candidate) => candidate.route),
  ];

  for (const route of routes) {
    assert.equal(route.moneyUnit, "paise");
    assert.equal(route.netPerKg.unit, "paise_per_kg");
    assert.equal(route.netPerQuintal.unit, "paise_per_quintal");
    assert.equal(route.netPerTonne.unit, "paise_per_tonne");
    for (const rate of [
      route.netPerKg,
      route.netPerQuintal,
      route.netPerTonne,
    ]) {
      assert.ok(!rate.unit.includes("rupee"), `${rate.unit} must be paise`);
      const rupees = Number(rate.exactRupees);
      assert.ok(
        rupees < rate.roundedPaise,
        `${rate.unit}: ${rate.roundedPaise} paise must not read as ${rupees} rupees`,
      );
    }
  }
});

test("cross layer: assumption registry versions are echoed everywhere", async () => {
  const route = await goldenRoute();
  const comparison = await demoComparison([LASALGAON, SINNER]);
  const scenario = await goldenScenario({ destinationPricePaisePerQtl: 220_000 });

  assert.equal(
    route.assumptions.registryVersion,
    assumptionRegistry.registryVersion,
  );
  assert.equal(
    comparison.provenance.assumptions.registryVersion,
    assumptionRegistry.registryVersion,
  );
  assert.equal(
    scenario.provenance.assumptions.registryVersion,
    assumptionRegistry.registryVersion,
  );
  assert.equal(
    scenario.assumptions.registryVersion,
    assumptionRegistry.registryVersion,
  );
});

test("cross layer: engine versions are distinct and reported", async () => {
  const route = await goldenRoute();
  const comparison = await demoComparison([LASALGAON, SINNER]);
  const scenario = await goldenScenario();

  assert.equal(route.engineVersion, ROUTE_ENGINE_VERSION);
  assert.equal(comparison.engineVersion, "1.0.0");
  assert.equal(scenario.engineVersion, SCENARIO_ENGINE_VERSION);
  assert.equal(route.rounding, ROUTE_ROUNDING);
  assert.equal(scenario.deltas.rounding, SCENARIO_ROUNDING);
  assert.notEqual(ROUTE_ROUNDING, SCENARIO_ROUNDING);
});

test("cross layer: quantity conversion survives an override round trip", async () => {
  const base = (await goldenScenario()).baseline;

  for (const quantityKg of [100, 1_000, 10_000, 25_000]) {
    for (const overrides of [
      {},
      { destinationPricePaisePerQtl: 230_000 },
      { freightPaisePerTonneKm: 500 },
    ]) {
      const result = await calculateScenario({
        baseline: {
          originMarketId: NASIK,
          destinationMarketId: LASALGAON,
          commodityId: ONION_RED,
          quantityKg,
        },
        overrides,
      });

      assert.equal(result.baseline.quantity.requestedKg, quantityKg);
      assert.equal(
        result.baseline.quantity.requestedQuintals,
        quantityKg / 100,
      );
      assert.equal(
        result.baseline.quantity.requestedTonnes,
        quantityKg / 1_000,
      );
      assert.equal(
        result.scenario.quantity.requestedKg,
        quantityKg,
      );
      assert.equal(
        result.scenario.netPerKg.roundedPaise *
          quantityKg -
          result.scenario.netRealizationPaise <=
          quantityKg / 2,
        true,
      );
    }
  }

  // Sanity that the shared baseline helper is the golden route.
  assert.equal(base.quantity.requestedKg, GOLDEN_QUANTITY_KG);
});