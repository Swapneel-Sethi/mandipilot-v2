import { economicsContext } from "../lib/economics/context.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { ZodError } from "zod";
import { LOCATION_GENERATED_AT } from "../lib/geo/supplemental-market-locations.ts";
import marketLocationsJson from "../data/market-locations.json" with {
  type: "json",
};
import marketSnapshotJson from "../data/market-snapshot.json" with {
  type: "json",
};
import {
  assumptionRegistry,
  getAssumption,
} from "../lib/economics/assumptions.ts";
import {
  MAX_FREIGHT_OVERRIDE_PAISE_PER_TONNE_KM,
  MAX_PRICE_OVERRIDE_PAISE_PER_QTL,
  MAX_STORAGE_DAYS,
  RouteEconomicsError,
  calculateRouteEconomics,
} from "../lib/economics/route.ts";
import {
  ScenarioRequestSchema,
  ScenarioResultSchema,
  calculateScenario,
} from "../lib/economics/scenario.ts";

const NASHIK = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";
const LASALGAON = "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b";
const JAMKHED = "mkt-maharashtra-ahilyanagar-apmc-jamkhed-33b4b499b2";
const DEVALA = "mkt-maharashtra-nashik-apmc-devala-4cc3f231de";
const ONION_RED = "cmd-onion-red-4d86651905";
const RED_GRAM = "cmd-red-gram-arhar-tur-whole-other-6c648ed535";

const BASELINE = {
  originMarketId: NASHIK,
  destinationMarketId: LASALGAON,
  commodityId: ONION_RED,
  quantityKg: 10_000,
  priceSelection: { field: "modal" as const },
};

async function expectRouteError(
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

function roundRatio(
  value: number,
  multiplier: number,
  divisor: number,
): number {
  const numerator = BigInt(value) * BigInt(multiplier);
  const negative = numerator < BigInt(0);
  const absolute = negative ? -numerator : numerator;
  const rounded =
    (absolute + BigInt(divisor) / BigInt(2)) / BigInt(divisor);
  return Number(negative ? -rounded : rounded);
}

function storageLine(
  result: Awaited<ReturnType<typeof calculateScenario>>,
) {
  return result.scenario.costLines.find(
    (line) => line.category === "storage",
  );
}

function computedBreakEvenPrice(
  result: Awaited<ReturnType<typeof calculateScenario>>,
) {
  const breakEven = result.breakEven.destinationPrice;
  if (breakEven.status !== "computed") {
    assert.fail(`Expected a computed break-even price, received ${breakEven.status}`);
  }
  return breakEven;
}

function computedBreakEvenFreight(
  result: Awaited<ReturnType<typeof calculateScenario>>,
) {
  const breakEven = result.breakEven.freightRate;
  if (breakEven.status !== "computed") {
    assert.fail(
      `Expected a computed break-even freight rate, received ${breakEven.status}`,
    );
  }
  return breakEven;
}

test("unchanged baseline scenario is a zero-delta scenario", async () => {
  const result = await calculateScenario({ baseline: BASELINE });

  assert.deepEqual(result.baseline, result.scenario);
  assert.deepEqual(result.deltas, {
    grossSaleValuePaise: 0,
    totalSellerBorneCostPaise: 0,
    netRealizationPaise: 0,
    netPerKgPaise: 0,
    netPerQuintalPaise: 0,
    netPerTonnePaise: 0,
    rounding: "half_away_from_zero",
  });
  assert.deepEqual(result.inputs.overrides, {
    destinationPrice: null,
    freight: null,
    storageDays: null,
  });
  assert.equal(
    result.inputs.targetNetRealizationPaise,
    result.baseline.netRealizationPaise,
  );
  assert.equal(result.breakEven.destinationPrice.status, "computed");
  assert.equal(
    result.breakEven.destinationPrice.paisePerQuintal,
    210_000,
  );
  assert.deepEqual(result.breakEven.destinationPrice.perKg, {
    numerator: 210_000,
    denominator: 100,
    unit: "paise_per_kg",
  });
  assert.deepEqual(result.breakEven.destinationPrice.perTonne, {
    value: 2_100_000,
    unit: "paise_per_tonne",
  });
  assert.equal(result.breakEven.destinationPrice.roundingGapPaise, 0);
  assert.equal(result.breakEven.freightRate.status, "computed");
  assert.equal(result.breakEven.freightRate.paisePerTonneKm, 378);
  assert.equal(result.breakEven.freightRate.roundingGapPaise, 0);
  assert.equal(ScenarioResultSchema.safeParse(result).success, true);
});

test("higher destination price raises gross, commission, and net", async () => {
  const result = await calculateScenario({
    baseline: BASELINE,
    overrides: { destinationPricePaisePerQtl: 220_000 },
  });

  assert.equal(result.scenario.price.paisePerQtl, 220_000);
  assert.equal(result.scenario.grossSaleValuePaise, 22_000_000);
  assert.equal(result.scenario.totalSellerBorneCostPaise, 454_803);
  assert.equal(result.scenario.netRealizationPaise, 21_545_197);
  assert.deepEqual(result.deltas, {
    grossSaleValuePaise: 1_000_000,
    totalSellerBorneCostPaise: 0,
    netRealizationPaise: 1_000_000,
    netPerKgPaise: 100,
    netPerQuintalPaise: 10_000,
    netPerTonnePaise: 100_000,
    rounding: "half_away_from_zero",
  });
  assert.equal(result.inputs.overrides.destinationPrice?.value, 220_000);
  assert.equal(
    result.inputs.overrides.destinationPrice?.unit,
    "paise_per_quintal",
  );
  assert.equal(result.assumptions.price.overridden, true);
  assert.equal(result.assumptions.price.appliedPaisePerQuintal, 220_000);
  assert.equal(result.assumptions.price.baselinePaisePerQuintal, 210_000);

  const commission = result.scenario.costLines.find(
    (line) => line.assumptionId === "commission-adati-maharashtra",
  );
  assert.ok(commission);
  assert.equal(commission.amountPaise, 880_000);
  assert.equal(commission.deductedFromSellerNet, false);

  const marketFee = result.scenario.costLines.find(
    (line) => line.assumptionId === "market-fee-maharashtra-apmc",
  );
  assert.ok(marketFee);
  assert.equal(marketFee.amountPaise, 220_000);
  assert.equal(marketFee.deductedFromSellerNet, false);

  assert.equal(
    computedBreakEvenPrice(result).paisePerQuintal,
    210_000,
  );
});

test("lower destination price lowers gross, commission, and net", async () => {
  const result = await calculateScenario({
    baseline: BASELINE,
    overrides: { destinationPricePaisePerQtl: 200_000 },
  });

  assert.equal(result.scenario.price.paisePerQtl, 200_000);
  assert.equal(result.scenario.grossSaleValuePaise, 20_000_000);
  assert.equal(result.scenario.totalSellerBorneCostPaise, 454_803);
  assert.equal(result.scenario.netRealizationPaise, 19_545_197);
  assert.deepEqual(result.deltas, {
    grossSaleValuePaise: -1_000_000,
    totalSellerBorneCostPaise: 0,
    netRealizationPaise: -1_000_000,
    netPerKgPaise: -100,
    netPerQuintalPaise: -10_000,
    netPerTonnePaise: -100_000,
    rounding: "half_away_from_zero",
  });
  assert.equal(
    computedBreakEvenPrice(result).paisePerQuintal,
    210_000,
  );
});

test("freight increases and decreases move seller costs inversely to net", async () => {
  const raised = await calculateScenario({
    baseline: BASELINE,
    overrides: { freightPaisePerTonneKm: 400 },
  });

  assert.equal(raised.scenario.price.paisePerQtl, 210_000);
  assert.equal(raised.scenario.totalSellerBorneCostPaise, 465_576);
  assert.equal(raised.scenario.netRealizationPaise, 20_534_424);
  assert.equal(raised.deltas.totalSellerBorneCostPaise, 10_773);
  assert.equal(raised.deltas.netRealizationPaise, -10_773);
  assert.equal(raised.deltas.netPerKgPaise, -1);
  assert.equal(raised.deltas.netPerQuintalPaise, -108);
  assert.equal(raised.deltas.netPerTonnePaise, -1_077);
  assert.equal(raised.assumptions.freight.registryValuePaisePerTonneKm, 378);
  assert.equal(raised.assumptions.freight.appliedValuePaisePerTonneKm, 400);
  assert.equal(raised.assumptions.freight.overridden, true);
  const raisedFreight = raised.scenario.costLines.find(
    (line) => line.category === "freight",
  );
  assert.ok(raisedFreight);
  assert.equal(raisedFreight.amountPaise, 195_876);
  assert.match(raisedFreight.basis, /Scenario freight override applied/);
  assert.equal(computedBreakEvenFreight(raised).paisePerTonneKm, 378);

  const lowered = await calculateScenario({
    baseline: BASELINE,
    overrides: { freightPaisePerTonneKm: 300 },
  });

  assert.equal(lowered.scenario.totalSellerBorneCostPaise, 416_607);
  assert.equal(lowered.scenario.netRealizationPaise, 20_583_393);
  assert.equal(lowered.deltas.totalSellerBorneCostPaise, -38_196);
  assert.equal(lowered.deltas.netRealizationPaise, 38_196);
  const loweredFreight = lowered.scenario.costLines.find(
    (line) => line.category === "freight",
  );
  assert.ok(loweredFreight);
  assert.equal(loweredFreight.amountPaise, 146_907);
  assert.equal(lowered.assumptions.freight.appliedValuePaisePerTonneKm, 300);
  assert.equal(computedBreakEvenFreight(lowered).paisePerTonneKm, 378);
});

test("zero hold days removes baseline storage cost", async () => {
  const withStorage = await calculateScenario({
    baseline: { ...BASELINE, storageDays: 30 },
  });
  assert.ok(storageLine(withStorage));

  const result = await calculateScenario({
    baseline: { ...BASELINE, storageDays: 30 },
    overrides: { storageDays: 0 },
  });

  assert.equal(storageLine(result), undefined);
  assert.equal(result.baseline.quantity.requestedKg, 10_000);
  assert.equal(result.scenario.quantity.requestedKg, 10_000);
  assert.equal(result.deltas.netRealizationPaise, 164_000);
  assert.equal(result.deltas.totalSellerBorneCostPaise, -164_000);
  assert.equal(result.inputs.overrides.storageDays?.value, 0);
  assert.equal(result.inputs.overrides.storageDays?.unit, "days");
  assert.equal(result.assumptions.storage, null);
});

test("positive hold days adds the registry storage model without inventing rates", async () => {
  const result = await calculateScenario({
    baseline: BASELINE,
    overrides: { storageDays: 31 },
  });

  const storage = storageLine(result);
  assert.ok(storage);
  assert.equal(storage.assumptionId, "storage-mswc-bajari-proxy");
  assert.equal(storage.amountPaise, 328_000);
  assert.match(storage.basis, /1640 paise\/quintal\/month/);
  assert.match(storage.basis, /2 month\(s\)/);
  assert.match(storage.basis, /ceil\(storageDays \/ 30\)/);
  assert.equal(result.deltas.netRealizationPaise, -328_000);
  assert.equal(result.assumptions.storage?.storageDays, 31);
  assert.equal(
    result.assumptions.storage?.assumptionId,
    "storage-mswc-bajari-proxy",
  );
  assert.equal(result.assumptions.storage?.registryValue, 1640);
  assert.ok(
    result.scenario.warnings.some((warning) =>
      warning.includes("dry-warehouse benchmark"),
    ),
  );
});

test("rejects unsupported shrinkage and missing storage days", async () => {
  const unsupported = await expectRouteError(
    async () =>
      await calculateScenario({
        baseline: {
          ...BASELINE,
          storageDays: 10,
          applyStorageShrinkage: true,
        },
      }),
    "SHRINKAGE_UNSUPPORTED",
  );
  assert.equal(unsupported.details.commodityId, ONION_RED);
  assert.deepEqual(unsupported.details.supportedCommodities, [
    "Rice",
    "Wheat",
  ]);

  const missingDays = await expectRouteError(
    async () =>
      await calculateScenario({
        baseline: { ...BASELINE, applyStorageShrinkage: true },
      }),
    "SHRINKAGE_REQUIRES_STORAGE_DAYS",
  );
  assert.equal(missingDays.details.storageDays, null);
});

test("break-even destination price is the minimal integer price meeting the target", async () => {
  const target = 20_396_497;
  const result = await calculateScenario({
    baseline: BASELINE,
    targetNetRealizationPaise: target,
  });
  const breakEven = result.breakEven.destinationPrice;

  assert.equal(breakEven.status, "computed");
  assert.equal(breakEven.paisePerQuintal, 208_513);
  assert.deepEqual(breakEven.perKg, {
    numerator: 208_513,
    denominator: 100,
    unit: "paise_per_kg",
  });
  assert.deepEqual(breakEven.perTonne, {
    value: 2_085_130,
    unit: "paise_per_tonne",
  });
  assert.equal(breakEven.appliedNetRealizationPaise, 20_396_497);
  assert.equal(breakEven.roundingGapPaise, 0);
  assert.equal(breakEven.validated, true);

  const applied = await calculateRouteEconomics({
    ...BASELINE,
    pricePaisePerQtlOverride: 208_513,
  });
  assert.equal(applied.netRealizationPaise, 20_396_497);
  assert.ok(applied.netRealizationPaise >= target);

  const previous = await calculateRouteEconomics({
    ...BASELINE,
    pricePaisePerQtlOverride: 208_512,
  });
  assert.ok(previous.netRealizationPaise < target);
});

test("break-even freight is the maximal integer rate meeting the target", async () => {
  const target = 19_900_000;
  const result = await calculateScenario({
    baseline: BASELINE,
    targetNetRealizationPaise: target,
  });
  const breakEven = result.breakEven.freightRate;

  assert.equal(breakEven.status, "computed");
  assert.equal(breakEven.paisePerTonneKm, 1695);
  assert.equal(breakEven.appliedNetRealizationPaise, 19_900_275);
  assert.equal(breakEven.roundingGapPaise, 275);
  assert.equal(breakEven.validated, true);

  const applied = await calculateRouteEconomics({
    ...BASELINE,
    freightPaisePerTonneKmOverride: 1695,
  });
  assert.equal(applied.netRealizationPaise, 19_900_275);

  const next = await calculateRouteEconomics({
    ...BASELINE,
    freightPaisePerTonneKmOverride: 1696,
  });
  assert.ok(next.netRealizationPaise < target);

  const unreachable = await calculateScenario({
    baseline: BASELINE,
    targetNetRealizationPaise: 21_000_000,
  });
  assert.deepEqual(unreachable.breakEven.freightRate, {
    status: "unavailable",
    unit: "paise_per_tonne_km",
    targetNetRealizationPaise: 21_000_000,
    reason: "target_exceeds_zero_freight_net",
  });
});

test("keeps quantity and net unit conversions exact", async () => {
  const result = await calculateScenario({
    baseline: BASELINE,
    overrides: {
      destinationPricePaisePerQtl: 220_000,
      freightPaisePerTonneKm: 400,
      storageDays: 30,
    },
  });
  const route = result.scenario;

  assert.deepEqual(route.conversions, {
    kilogramsPerQuintal: 100,
    kilogramsPerTonne: 1_000,
    quintalsPerTonne: 10,
    metresPerKilometre: 1_000,
  });
  assert.equal(route.quantity.requestedKg, 10_000);
  assert.equal(route.quantity.requestedQuintals, 100);
  assert.equal(route.quantity.requestedTonnes, 10);
  assert.equal(
    route.netPerKg.roundedPaise,
    roundRatio(route.netRealizationPaise, 1, route.quantity.requestedKg),
  );
  assert.equal(
    route.netPerQuintal.roundedPaise,
    roundRatio(route.netRealizationPaise, 100, route.quantity.requestedKg),
  );
  assert.equal(
    route.netPerTonne.roundedPaise,
    roundRatio(route.netRealizationPaise, 1_000, route.quantity.requestedKg),
  );
  assert.equal(result.deltas.netPerKgPaise, 83);
  assert.equal(result.deltas.netPerQuintalPaise, 8_252);
  assert.equal(result.deltas.netPerTonnePaise, 82_523);
  assert.equal(
    result.deltas.netPerKgPaise,
    roundRatio(result.deltas.netRealizationPaise, 1, 10_000),
  );
  assert.equal(
    result.deltas.netPerQuintalPaise,
    roundRatio(result.deltas.netRealizationPaise, 100, 10_000),
  );
  assert.equal(
    result.deltas.netPerTonnePaise,
    roundRatio(result.deltas.netRealizationPaise, 1_000, 10_000),
  );

  const breakEven = result.breakEven.destinationPrice;
  assert.equal(breakEven.status, "computed");
  assert.equal(breakEven.perTonne.value, breakEven.paisePerQuintal * 10);
  assert.equal(breakEven.perKg.numerator, breakEven.paisePerQuintal);
  assert.equal(breakEven.perKg.denominator, 100);
});

test("all scenario money is integer paise, never rendered as rupees", async () => {
  const result = await calculateScenario({
    baseline: BASELINE,
    overrides: {
      destinationPricePaisePerQtl: 220_000,
      freightPaisePerTonneKm: 400,
      storageDays: 30,
    },
  });

  for (const value of [
    result.deltas.grossSaleValuePaise,
    result.deltas.totalSellerBorneCostPaise,
    result.deltas.netRealizationPaise,
    result.deltas.netPerKgPaise,
    result.deltas.netPerQuintalPaise,
    result.deltas.netPerTonnePaise,
  ]) {
    assert.ok(Number.isInteger(value));
  }
  assert.equal(result.breakEven.destinationPrice.status, "computed");
  assert.equal(
    result.breakEven.destinationPrice.unit,
    "paise_per_quintal",
  );
  assert.equal(result.breakEven.destinationPrice.perKg.unit, "paise_per_kg");
  assert.equal(
    result.breakEven.destinationPrice.perTonne.unit,
    "paise_per_tonne",
  );
  assert.equal(
    result.breakEven.freightRate.unit,
    "paise_per_tonne_km",
  );
  assert.ok(
    !JSON.stringify(result.breakEven).toLowerCase().includes("rupee"),
  );
  assert.ok(!JSON.stringify(result.breakEven).includes("₹"));
});

test("scenario results are deterministic and schema-valid", async () => {
  const request = {
    baseline: BASELINE,
    overrides: {
      destinationPricePaisePerQtl: 220_000,
      freightPaisePerTonneKm: 400,
      storageDays: 30,
    },
    targetNetRealizationPaise: 20_000_000,
  };

  const first = await calculateScenario(request);
  const second = await calculateScenario(request);
  assert.deepEqual(first, second);
  assert.equal(ScenarioResultSchema.safeParse(first).success, true);
  assert.equal(ScenarioRequestSchema.safeParse(request).success, true);
});

test("rejects invalid values and unsupported inputs instead of clamping", async () => {
  await assert.rejects(
    async () => await calculateScenario({ baseline: { ...BASELINE, quantityKg: -1 } }),
    ZodError,
  );
  await assert.rejects(
    async () => await calculateScenario({ baseline: { ...BASELINE, quantityKg: 0 } }),
    ZodError,
  );
  await assert.rejects(
    async () => await calculateScenario({ baseline: { ...BASELINE, storageDays: -1 } }),
    ZodError,
  );
  await assert.rejects(
    async () =>
      await calculateScenario({
        baseline: { ...BASELINE, storageDays: MAX_STORAGE_DAYS + 1 },
      }),
    ZodError,
  );
  await assert.rejects(
    async () =>
      await calculateScenario({
        baseline: BASELINE,
        overrides: { destinationPricePaisePerQtl: -1 },
      }),
    ZodError,
  );
  await assert.rejects(
    async () =>
      await calculateScenario({
        baseline: BASELINE,
        overrides: {
          destinationPricePaisePerQtl:
            MAX_PRICE_OVERRIDE_PAISE_PER_QTL + 1,
        },
      }),
    ZodError,
  );
  await assert.rejects(
    async () =>
      await calculateScenario({
        baseline: BASELINE,
        overrides: { destinationPricePaisePerQtl: 1.5 },
      }),
    ZodError,
  );
  await assert.rejects(
    async () =>
      await calculateScenario({
        baseline: BASELINE,
        overrides: { freightPaisePerTonneKm: -1 },
      }),
    ZodError,
  );
  await assert.rejects(
    async () =>
      await calculateScenario({
        baseline: BASELINE,
        overrides: {
          freightPaisePerTonneKm:
            MAX_FREIGHT_OVERRIDE_PAISE_PER_TONNE_KM + 1,
        },
      }),
    ZodError,
  );
  await assert.rejects(
    async () =>
      await calculateScenario({
        baseline: BASELINE,
        targetNetRealizationPaise: -1,
      }),
    ZodError,
  );
  assert.equal(
    ScenarioRequestSchema.safeParse({
      baseline: { ...BASELINE, pricePaisePerQtlOverride: 210_000 },
    }).success,
    false,
  );
  assert.equal(
    ScenarioRequestSchema.safeParse({
      baseline: BASELINE,
      overrides: { unsupportedOverride: 1 },
    }).success,
    false,
  );

  const unknownCommodity = await expectRouteError(
    async () =>
      await calculateScenario({
        baseline: { ...BASELINE, commodityId: "cmd-not-real" },
      }),
    "UNKNOWN_COMMODITY",
  );
  assert.equal(unknownCommodity.details.commodityId, "cmd-not-real");

  const unresolved = await expectRouteError(
    async () =>
      await calculateScenario({
        baseline: { ...BASELINE, destinationMarketId: DEVALA },
      }),
    "UNRESOLVED_MARKET",
  );
  assert.equal(unresolved.details.marketId, DEVALA);
  assert.equal(unresolved.details.role, "destination");

  const ambiguous = await expectRouteError(
    async () =>
      await calculateScenario({
        baseline: {
          ...BASELINE,
          destinationMarketId: JAMKHED,
          commodityId: RED_GRAM,
          quantityKg: 5_000,
        },
      }),
    "PRICE_SELECTION_AMBIGUOUS",
  );
  assert.equal(ambiguous.details.destinationMarketId, JAMKHED);
  assert.ok(Array.isArray(ambiguous.details.grades));
});

test("reconciles provenance and every assumption reference", async () => {
  const result = await calculateScenario({ baseline: BASELINE });
  const snapshotSource = marketSnapshotJson.sources[0];
  assert.ok(snapshotSource);

  assert.equal(
    result.provenance.snapshot.sha256,
    economicsContext().snapshot.metadata.sha256,
  );
  assert.equal(
    result.provenance.snapshot.capturedAt,
    marketSnapshotJson.metadata.capturedAt,
  );
  assert.equal(result.provenance.snapshot.sourceId, snapshotSource.id);
  assert.equal(result.provenance.snapshot.sourceUrl, snapshotSource.url);
  assert.equal(
    result.provenance.marketLocations.schemaVersion,
    marketLocationsJson.schemaVersion,
  );
  assert.equal(
    result.provenance.marketLocations.generatedAt,
    LOCATION_GENERATED_AT,
  );
  assert.equal(
    result.provenance.marketLocations.sourceId,
    marketLocationsJson.sourceMetadata.id,
  );
  assert.equal(
    result.provenance.marketLocations.publisher,
    marketLocationsJson.sourceMetadata.publisher,
  );
  assert.equal(
    result.provenance.marketLocations.license,
    marketLocationsJson.sourceMetadata.license,
  );
  assert.equal(
    result.provenance.assumptions.registryVersion,
    assumptionRegistry.registryVersion,
  );
  assert.equal(
    result.provenance.assumptions.publishedAt,
    assumptionRegistry.publishedAt,
  );
  assert.equal(result.provenance.assumptions.currency, "INR");

  assert.equal(result.assumptions.freight.assumptionId, "road-freight-national-benchmark");
  assert.equal(
    result.assumptions.freight.registryValuePaisePerTonneKm,
    getAssumption("road-freight-national-benchmark").value,
  );
  assert.equal(result.assumptions.freight.overridden, false);
  assert.equal(result.assumptions.storage, null);
  assert.equal(
    result.assumptions.price.observationId,
    result.baseline.price.observationId,
  );
  assert.equal(result.assumptions.price.date, result.baseline.price.date);
  assert.equal(result.assumptions.price.grade, result.baseline.price.grade);
  assert.equal(result.assumptions.price.field, "modal");
  assert.equal(result.assumptions.price.appliedPaisePerQuintal, 210_000);
  assert.equal(result.assumptions.price.overridden, false);

  assert.equal(
    result.assumptions.used.length,
    result.baseline.assumptions.used.length,
  );
  assert.deepEqual(
    result.assumptions.used.map((used) => used.id),
    [...result.assumptions.used.map((used) => used.id)].sort(),
  );
  for (const used of result.baseline.assumptions.used) {
    assert.ok(
      result.assumptions.used.some(
        (candidate) =>
          candidate.id === used.id && candidate.version === used.version,
      ),
    );
  }
  for (const used of result.assumptions.used) {
    assert.equal(getAssumption(used.id).version, used.version);
  }
  for (const used of result.baseline.assumptions.used) {
    assert.equal(getAssumption(used.id).version, used.version);
  }
  for (const used of result.scenario.assumptions.used) {
    assert.equal(getAssumption(used.id).version, used.version);
  }
});

test("conserves scenario arithmetic across price, freight, and storage overrides", async () => {
  const result = await calculateScenario({
    baseline: BASELINE,
    overrides: {
      destinationPricePaisePerQtl: 220_000,
      freightPaisePerTonneKm: 400,
      storageDays: 30,
    },
  });

  assert.equal(result.baseline.grossSaleValuePaise, 21_000_000);
  assert.equal(result.baseline.totalSellerBorneCostPaise, 454_803);
  assert.equal(result.baseline.netRealizationPaise, 20_545_197);
  assert.equal(result.scenario.grossSaleValuePaise, 22_000_000);
  assert.equal(result.scenario.totalSellerBorneCostPaise, 629_576);
  assert.equal(result.scenario.netRealizationPaise, 21_370_424);
  assert.deepEqual(result.deltas, {
    grossSaleValuePaise: 1_000_000,
    totalSellerBorneCostPaise: 174_773,
    netRealizationPaise: 825_227,
    netPerKgPaise: 83,
    netPerQuintalPaise: 8_252,
    netPerTonnePaise: 82_523,
    rounding: "half_away_from_zero",
  });

  assert.equal(
    result.scenario.netRealizationPaise,
    result.baseline.netRealizationPaise +
      result.deltas.netRealizationPaise,
  );
  assert.equal(
    result.scenario.grossSaleValuePaise,
    result.baseline.grossSaleValuePaise +
      result.deltas.grossSaleValuePaise,
  );
  assert.equal(
    result.scenario.totalSellerBorneCostPaise,
    result.baseline.totalSellerBorneCostPaise +
      result.deltas.totalSellerBorneCostPaise,
  );
  assert.equal(
    result.deltas.netRealizationPaise,
    result.deltas.grossSaleValuePaise -
      result.deltas.totalSellerBorneCostPaise,
  );
  assert.equal(
    result.scenario.netRealizationPaise,
    result.scenario.grossSaleValuePaise -
      result.scenario.totalSellerBorneCostPaise,
  );

  const marketFee = result.scenario.costLines.find(
    (line) => line.assumptionId === "market-fee-maharashtra-apmc",
  );
  assert.ok(marketFee);
  assert.equal(marketFee.amountPaise, 220_000);
  assert.equal(marketFee.payer, "buyer_trader");
  assert.equal(marketFee.deductedFromSellerNet, false);

  const supervision = result.scenario.costLines.find(
    (line) => line.assumptionId === "supervision-cost-maharashtra-apmc",
  );
  assert.ok(supervision);
  assert.equal(supervision.amountPaise, 11_000);
  assert.equal(supervision.payer, "buyer_trader");
  assert.equal(supervision.deductedFromSellerNet, false);

  assert.equal(
    storageLine(result)?.amountPaise,
    164_000,
  );
  assert.equal(
    result.breakEven.destinationPrice.status,
    "computed",
  );
  assert.equal(
    result.breakEven.destinationPrice.paisePerQuintal,
    211_748,
  );
  assert.equal(
    result.breakEven.destinationPrice.appliedNetRealizationPaise,
    20_545_224,
  );
  assert.equal(
    result.breakEven.destinationPrice.roundingGapPaise,
    27,
  );
  assert.equal(result.breakEven.freightRate.status, "computed");
  assert.equal(result.breakEven.freightRate.paisePerTonneKm, 2_085);
  assert.equal(
    result.breakEven.freightRate.appliedNetRealizationPaise,
    20_545_296,
  );
  assert.equal(result.breakEven.freightRate.roundingGapPaise, 99);
});
