import assert from "node:assert/strict";
import test from "node:test";
import {
  RouteEconomicsError,
  RouteRequestSchema,
  calculateRouteEconomics,
} from "../lib/economics/route.ts";
import { getAssumption } from "../lib/economics/assumptions.ts";

const NASHIK = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";
const LASALGAON = "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b";
const BHANDARA = "mkt-maharashtra-bhandara-apmc-bhandara-dca2640d2b";
const JAMKHED = "mkt-maharashtra-ahilyanagar-apmc-jamkhed-33b4b499b2";
const DEVALA = "mkt-maharashtra-nashik-apmc-devala-4cc3f231de";

const ONION_RED = "cmd-onion-red-4d86651905";
const RICE_1009 = "cmd-rice-1009-kar-f910c2bae2";
const RED_GRAM = "cmd-red-gram-arhar-tur-whole-other-6c648ed535";

function baseRequest() {
  return {
    originMarketId: NASHIK,
    destinationMarketId: LASALGAON,
    commodityId: ONION_RED,
    quantityKg: 10_000,
  };
}

async function expectCode(
  run: () => unknown,
  code: string,
): Promise<RouteEconomicsError> {
  try {
    await run();
  } catch (error) {
    assert.ok(
      error instanceof RouteEconomicsError,
      `Expected RouteEconomicsError, received ${String(error)}`,
    );
    assert.equal(error.code, code);
    return error;
  }
  assert.fail(`Expected route error ${code}`);
}

test("computes deterministic onion route with exact conservation", async () => {
  const first = await calculateRouteEconomics(baseRequest());
  const second = await calculateRouteEconomics(baseRequest());

  assert.deepEqual(first, second);
  assert.equal(first.engineVersion, "1.4.0");
  assert.equal(first.distance.method, "great_circle_fallback");
  assert.ok(first.distance.metres > 0);
  assert.match(first.distance.note, /No road-distance multiplier/i);

  assert.equal(first.price.observationId, "obs-88d5c279ce92d2d330e8");
  assert.equal(first.price.grade, "Local");
  assert.equal(first.price.field, "modal");
  assert.equal(first.price.paisePerQtl, 210_000);

  assert.equal(first.grossSaleValuePaise, 21_000_000);
  assert.equal(first.totalSellerBorneCostPaise, 454_803);
  assert.equal(first.netRealizationPaise, 20_545_197);
  assert.deepEqual(first.netPerKg, {
    roundedPaise: 2_055,
    unit: "paise_per_kg",
    exactRupees: "20.545197",
  });
  assert.deepEqual(first.netPerQuintal, {
    roundedPaise: 205_452,
    unit: "paise_per_quintal",
    exactRupees: "2054.5197",
  });
  assert.deepEqual(first.netPerTonne, {
    roundedPaise: 2_054_520,
    unit: "paise_per_tonne",
    exactRupees: "20545.197",
  });

  assert.equal(
    first.netRealizationPaise,
    first.grossSaleValuePaise - first.totalSellerBorneCostPaise,
  );
  assert.equal(first.quantity.requestedKg, 10_000);
  assert.equal(first.quantity.requestedQuintals, 100);
  assert.equal(first.quantity.requestedTonnes, 10);
  assert.equal(first.quantity.saleableKg, 10_000);
  assert.equal(first.quantity.saleableQuintals, 100);
  assert.equal(first.quantity.saleableTonnes, 10);
  assert.equal(first.quantity.shrinkageKg, 0);
  assert.ok(first.warnings.some(warning => /assumes packed/i.test(warning)));
});

function roundDiv(numerator: bigint, denominator: bigint): number {
  return Number(
    (numerator + denominator / BigInt(2)) / denominator,
  );
}

test("golden demo derives cost lines and net rates from registry units", async () => {
  const result = await calculateRouteEconomics(baseRequest());
  const { requestedKg, requestedQuintals, requestedTonnes } = result.quantity;

  assert.equal(requestedKg, 10_000);
  assert.equal(requestedQuintals, 100);
  assert.equal(requestedTonnes, 10);
  assert.equal(
    requestedQuintals,
    requestedKg / result.conversions.kilogramsPerQuintal,
  );
  assert.equal(
    requestedTonnes,
    requestedKg / result.conversions.kilogramsPerTonne,
  );
  assert.equal(
    requestedTonnes * result.conversions.quintalsPerTonne,
    requestedQuintals,
  );

  const gross = roundDiv(
    BigInt(result.price.paisePerQtl) * BigInt(requestedKg),
    BigInt(100),
  );
  assert.equal(result.grossSaleValuePaise, gross);

  const lineFor = (assumptionId: string) => {
    const line = result.costLines.find(
      (candidate) => candidate.assumptionId === assumptionId,
    );
    assert.ok(line, `Missing cost line ${assumptionId}`);
    return line;
  };

  const freight = getAssumption("road-freight-national-benchmark");
  const expectedFreight = roundDiv(
    BigInt(requestedKg) *
      BigInt(result.distance.metres) *
      BigInt(freight.value),
    BigInt(result.conversions.kilogramsPerTonne) *
      BigInt(result.conversions.metresPerKilometre),
  );
  assert.equal(
    lineFor("road-freight-national-benchmark").amountPaise,
    expectedFreight,
  );

  const commission = getAssumption("commission-adati-maharashtra");
  const expectedCommission = roundDiv(
    BigInt(gross) * BigInt(commission.value),
    BigInt(10_000),
  );
  assert.equal(
    lineFor("commission-adati-maharashtra").amountPaise,
    expectedCommission,
  );

  const marketFee = getAssumption("market-fee-maharashtra-apmc");
  // Lasalgaon override: 100 bps (from market-charges.json)
  const expectedMarketFee = roundDiv(
    BigInt(gross) * BigInt(100),
    BigInt(10_000),
  );
  assert.equal(
    lineFor("market-fee-maharashtra-apmc").amountPaise,
    expectedMarketFee,
  );

  const supervision = getAssumption("supervision-cost-maharashtra-apmc");
  const expectedSupervision = roundDiv(
    BigInt(gross) * BigInt(supervision.value),
    BigInt(10_000),
  );
  assert.equal(
    lineFor("supervision-cost-maharashtra-apmc").amountPaise,
    expectedSupervision,
  );

  for (const assumptionId of [
    "loading-hamali-lasalgaon",
    "unloading-utarai-lasalgaon",
    "weighing-tolai-lasalgaon",
  ]) {
    const assumption = getAssumption(assumptionId);
    const expected = roundDiv(
      BigInt(requestedKg) * BigInt(assumption.value),
      BigInt(result.conversions.kilogramsPerQuintal),
    );
    assert.equal(lineFor(assumptionId).amountPaise, expected);
  }

  const sellerBorne = result.costLines.filter(
    (line) => line.deductedFromSellerNet,
  );
  const sellerTotal = sellerBorne.reduce(
    (total, line) => total + line.amountPaise,
    0,
  );
  assert.equal(sellerTotal, result.totalSellerBorneCostPaise);
  assert.equal(
    result.grossSaleValuePaise - sellerTotal,
    result.netRealizationPaise,
  );

  assert.equal(
    result.costLines
      .filter((line) => line.payer === "buyer_trader")
      .every((line) => line.deductedFromSellerNet === false),
    true,
  );

  assert.equal(
    result.netPerKg.roundedPaise,
    roundDiv(BigInt(result.netRealizationPaise), BigInt(requestedKg)),
  );
  assert.equal(
    result.netPerTonne.roundedPaise,
    roundDiv(
      BigInt(result.netRealizationPaise) *
        BigInt(result.conversions.kilogramsPerTonne),
      BigInt(requestedKg),
    ),
  );
  assert.equal(result.netPerKg.unit, "paise_per_kg");
  assert.equal(result.netPerTonne.unit, "paise_per_tonne");
  assert.equal(result.netPerKg.exactRupees, "20.545197");
  assert.equal(result.netPerTonne.exactRupees, "20545.197");
});

test("keeps buyer-borne market fees out of seller net realization", async () => {
  const result = await calculateRouteEconomics(baseRequest());

  const marketFee = result.costLines.find(
    (line) => line.assumptionId === "market-fee-maharashtra-apmc",
  );
  const supervision = result.costLines.find(
    (line) => line.assumptionId === "supervision-cost-maharashtra-apmc",
  );

  assert.ok(marketFee);
  assert.ok(supervision);
  assert.equal(marketFee.payer, "buyer_trader");
  assert.equal(marketFee.farmerNetEffect, "no_deduction");
  assert.equal(marketFee.deductedFromSellerNet, false);
  assert.equal(marketFee.amountPaise, 210_000);

  assert.equal(supervision.payer, "buyer_trader");
  assert.equal(supervision.farmerNetEffect, "no_deduction");
  assert.equal(supervision.deductedFromSellerNet, false);
  assert.equal(supervision.amountPaise, 10_500);

  assert.equal(result.totalBuyerBorneCostPaise, 1_060_500);
  assert.ok(
    result.costLines.every(
      (line) =>
        line.deductedFromSellerNet ===
        (line.payer === "farmer_seller" &&
          line.farmerNetEffect === "deduct"),
    ),
  );
});

test("selects observed price date, grade, and field deterministically", async () => {
  const ambiguous = await expectCode(
    async () =>
      await calculateRouteEconomics({
        originMarketId: NASHIK,
        destinationMarketId: JAMKHED,
        commodityId: RED_GRAM,
        quantityKg: 5_000,
      }),
    "PRICE_SELECTION_AMBIGUOUS",
  );

  assert.deepEqual(ambiguous.details.grades, ["FAQ", "Non-FAQ"]);

  const faq = await calculateRouteEconomics({
    originMarketId: NASHIK,
    destinationMarketId: JAMKHED,
    commodityId: RED_GRAM,
    quantityKg: 5_000,
    priceSelection: { grade: "FAQ", field: "modal" },
  });
  const min = await calculateRouteEconomics({
    originMarketId: NASHIK,
    destinationMarketId: JAMKHED,
    commodityId: RED_GRAM,
    quantityKg: 5_000,
    priceSelection: { grade: "FAQ", field: "min" },
  });
  const max = await calculateRouteEconomics({
    originMarketId: NASHIK,
    destinationMarketId: JAMKHED,
    commodityId: RED_GRAM,
    quantityKg: 5_000,
    priceSelection: { grade: "FAQ", field: "max" },
  });

  assert.equal(faq.price.grade, "FAQ");
  assert.equal(faq.price.field, "modal");
  assert.equal(min.price.paisePerQtl, 850_000);
  assert.equal(max.price.paisePerQtl, 890_000);
  assert.ok(min.grossSaleValuePaise < faq.grossSaleValuePaise);
  assert.ok(faq.grossSaleValuePaise < max.grossSaleValuePaise);
});

test("rejects unresolved markets instead of inventing coordinates", async () => {
  const error = await expectCode(
    async () =>
      await calculateRouteEconomics({
        ...baseRequest(),
        destinationMarketId: DEVALA,
      }),
    "UNRESOLVED_MARKET",
  );

  assert.equal(error.details.marketId, DEVALA);
  assert.equal(error.details.role, "destination");
});

test("rejects unknown markets and commodities", async () => {
  await expectCode(
    async () =>
      await calculateRouteEconomics({
        ...baseRequest(),
        destinationMarketId: "mkt-does-not-exist",
      }),
    "UNKNOWN_MARKET",
  );

  await expectCode(
    async () =>
      await calculateRouteEconomics({
        ...baseRequest(),
        commodityId: "cmd-does-not-exist",
      }),
    "UNKNOWN_COMMODITY",
  );
});

test("rejects routes without supported destination price evidence", async () => {
  await expectCode(
    async () =>
      await calculateRouteEconomics({
        ...baseRequest(),
        destinationMarketId: BHANDARA,
      }),
    "NO_PRICE_OBSERVATION",
  );
});

test("applies a disclosed storage estimate only when requested", async () => {
  const baseline = await calculateRouteEconomics(baseRequest());

  assert.equal(
    baseline.costLines.some((line) => line.category === "storage"),
    false,
  );

  const stored = await calculateRouteEconomics({
    ...baseRequest(),
    storageDays: 30,
  });

  const storage = stored.costLines.find(
    (line) => line.assumptionId === "storage-mswc-bajari-proxy",
  );
  assert.ok(storage);
  assert.equal(storage.amountPaise, 164_000);
  assert.equal(storage.source, "model_assumption");
  assert.match(storage.sourceUrl ?? "", /mswarehousing/);
  assert.equal(stored.netRealizationPaise, baseline.netRealizationPaise - storage.amountPaise);
  assert.ok(stored.warnings.some(warning => /benchmark.*estimate/i.test(warning)));
});

test("applies supported rice shrinkage only when explicitly requested", async () => {
  const baseline = await calculateRouteEconomics({
    originMarketId: NASHIK,
    destinationMarketId: BHANDARA,
    commodityId: RICE_1009,
    quantityKg: 10_000,
    storageDays: 180,
  });

  assert.equal(baseline.quantity.shrinkageKg, 0);
  assert.equal(baseline.quantity.saleableKg, 10_000);
  assert.equal(
    baseline.costLines.some((line) => line.assumptionId.includes("shrinkage")),
    false,
  );

  const shrunk = await calculateRouteEconomics({
    originMarketId: NASHIK,
    destinationMarketId: BHANDARA,
    commodityId: RICE_1009,
    quantityKg: 10_000,
    storageDays: 180,
    applyStorageShrinkage: true,
  });

  assert.equal(shrunk.quantity.shrinkageKg, 8);
  assert.equal(shrunk.quantity.saleableKg, 9_992);

  const shrinkage = shrunk.costLines.find(
    (line) => line.assumptionId === "storage-shrinkage-rice-cag",
  );
  assert.ok(shrinkage);
  assert.equal(shrinkage.amountPaise, 56_800);
  assert.equal(shrinkage.payer, "farmer_seller");
  assert.equal(shrinkage.deductedFromSellerNet, true);
  assert.equal(
    shrunk.netRealizationPaise,
    shrunk.grossSaleValuePaise - shrunk.totalSellerBorneCostPaise,
  );
});

test("rejects unsupported or unanchored shrinkage requests", async () => {
  await expectCode(
    async () =>
      await calculateRouteEconomics({
        ...baseRequest(),
        storageDays: 30,
        applyStorageShrinkage: true,
      }),
    "SHRINKAGE_UNSUPPORTED",
  );

  await expectCode(
    async () =>
      await calculateRouteEconomics({
        ...baseRequest(),
        applyStorageShrinkage: true,
      }),
    "SHRINKAGE_REQUIRES_STORAGE_DAYS",
  );
});

test("request schema rejects invalid quantities, days, and extra fields", () => {
  assert.equal(
    RouteRequestSchema.safeParse({ ...baseRequest(), quantityKg: 0 }).success,
    false,
  );
  assert.equal(
    RouteRequestSchema.safeParse({ ...baseRequest(), quantityKg: 10.5 })
      .success,
    false,
  );
  assert.equal(
    RouteRequestSchema.safeParse({ ...baseRequest(), storageDays: -1 })
      .success,
    false,
  );
  assert.equal(
    RouteRequestSchema.safeParse({ ...baseRequest(), unknownField: true })
      .success,
    false,
  );
  assert.equal(RouteRequestSchema.safeParse(baseRequest()).success, true);
});
