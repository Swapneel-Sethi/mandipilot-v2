import assert from "node:assert/strict";
import test from "node:test";
import { guidedCostCoverage } from "../lib/economics/cost-coverage.ts";
import { calculateRouteEconomics } from "../lib/economics/route.ts";
import { comparablePriceGroups, guidedCompare, guidedOptions } from "../lib/guided/compare.ts";
import { verifyDecisionArtifact } from "../lib/decision/artifact.ts";

const origin = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";
const destination = "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b";
const onion = "cmd-onion-red-4d86651905";
const packingId = "onion-packing-western-maharashtra-proxy";

async function onionRoute(quantityKg: number) {
  return calculateRouteEconomics({ originMarketId: origin, destinationMarketId: destination, commodityId: onion, quantityKg });
}

test("onion bag proxy is seller-borne, prorated and sourced without changing farmer inputs", async () => {
  for (const quantityKg of [1, 100, 10_000, 100_000_000]) {
    const route = await onionRoute(quantityKg);
    const line = route.costLines.find(x => x.assumptionId === packingId);
    assert.ok(line);
    assert.equal(line.amountPaise, quantityKg * 20);
    assert.equal(line.payer, "farmer_seller");
    assert.equal(line.deductedFromSellerNet, true);
    assert.equal(line.source, "model_assumption");
    assert.match(line.sourceUrl!, /extensionjournal/);
    assert.equal(route.netRealizationPaise, route.grossSaleValuePaise - route.totalSellerBorneCostPaise);
    assert.ok(route.warnings.some(w => /bag cost.*proxy/i.test(w)));
  }
});

test("18-item coverage distinguishes estimates, buyer charges and unknowns", async () => {
  const route = await onionRoute(10_000);
  const coverage = guidedCostCoverage(route);
  assert.equal(coverage.length, 18);
  assert.equal(new Set(coverage.map(item => item.id)).size, 18);
  assert.deepEqual(coverage.find(x => x.id === "bags")?.amountPaise, 200_000);
  assert.equal(coverage.find(x => x.id === "market_fee")?.status, "not_deducted");
  for (const id of ["stitching", "cleaning", "grading", "first_mile", "farm_loading", "storage", "transit_loss", "payment_delay", "cash_deduction", "brokerage", "other_yard", "tax"]) {
    const item = coverage.find(x => x.id === id)!;
    assert.equal(item.status, "not_estimated", id);
    assert.equal(item.amountPaise, undefined, id);
  }
});

test("bag proxy is not applied to unrelated commodities", async () => {
  const options = guidedOptions();
  const nonOnion = options.commodities.find(c => !c.label.toLowerCase().includes("onion") && comparablePriceGroups(c.id).length)!;
  const result = await guidedCompare({ commodityId: nonOnion.id, originId: options.origins[0].id, quantityQuintals: "10", snapshotSha256: options.snapshotSha256 });
  for (const candidate of result.artifact.rankedCandidates) {
    assert.ok(!candidate.route.costLines.some(line => line.assumptionId === packingId));
    assert.equal(guidedCostCoverage(candidate.route).find(x => x.id === "bags")?.status, "not_estimated");
  }
  assert.equal(verifyDecisionArtifact(result.artifact).passed, true);
});

test("guided onion comparison keeps a verified artifact with the packing deduction", async () => {
  const options = guidedOptions();
  const result = await guidedCompare({ commodityId: onion, originId: options.origins[0].id, quantityQuintals: "10", snapshotSha256: options.snapshotSha256 });
  assert.equal(verifyDecisionArtifact(result.artifact).passed, true);
  for (const candidate of result.artifact.rankedCandidates) {
    const line = candidate.route.costLines.find(x => x.assumptionId === packingId);
    assert.equal(line?.amountPaise, 20_000);
  }
  const tampered = structuredClone(result.artifact);
  tampered.rankedCandidates[0].route.costLines.find(line => line.assumptionId === packingId)!.amountPaise++;
  assert.equal(verifyDecisionArtifact(tampered).passed, false);
});
