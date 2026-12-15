import assert from "node:assert/strict";
import test from "node:test";
import { createDecisionArtifact, verifyDecisionArtifact } from "../lib/decision/artifact.ts";
import { calculateScenario } from "../lib/economics/scenario.ts";
import { POST as compareApi } from "../app/api/compare/route.ts";
import { POST as scenarioApi } from "../app/api/scenario/route.ts";
import { economicsContext } from "../lib/economics/context.ts";
import { calculateRouteEconomics } from "../lib/economics/route.ts";
import { compareRouteDestinations, verifyDecisionEvidence } from "../lib/economics/compare.ts";

const NASIK = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";
const LASALGAON = "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b";
const SINNER = "mkt-maharashtra-nashik-apmc-sinner-baea073944";
const MAIZE = "cmd-maize-other-2779938414";
const ONION = "cmd-onion-red-4d86651905";

test("partial official schedule uses an overlap-aware, source-linked handling top-up", async () => {
  const route = await calculateRouteEconomics({ originMarketId: NASIK, destinationMarketId: LASALGAON, commodityId: MAIZE, quantityKg: 10_000 });
  assert.deepEqual(route.unresolvedSellerChargeTypes, []);
  assert.deepEqual(route.unresolvedBuyerChargeTypes, []);
  assert.ok(route.costLines.some(line => line.assumptionId === "unloading-utarai-lasalgaon" && line.amountPaise === 8_700));
  assert.ok(!route.costLines.some(line => line.assumptionId === "handling-warai-lasalgaon"));
  const handling = route.costLines.find(line => line.assumptionId === "labour-hamali-khamgaon-estimate");
  const weighing = route.costLines.find(line => line.assumptionId === "weighing-tolai-khamgaon-estimate");
  assert.ok(handling && weighing);
  assert.equal(handling.amountPaise, 31_300);
  assert.equal(weighing.amountPaise, 80_000);
  assert.equal(8_700 + handling.amountPaise + weighing.amountPaise, 120_000);
  assert.match(handling.basis, /less.*included specific handling/i);
  assert.match(weighing.basis, /less.*included handling/i);
  for (const line of [handling, weighing]) {
    assert.equal(line.source, "model_assumption");
    assert.match(line.sourceUrl ?? "", /^https:\/\//);
    assert.equal(line.deductedFromSellerNet, true);
  }
  assert.equal(route.netRealizationPaise, route.grossSaleValuePaise - route.totalSellerBorneCostPaise);
});

test("fallback buyer estimates do not masquerade as local official rates or reduce seller net", async () => {
  const route = await calculateRouteEconomics({ originMarketId: NASIK, destinationMarketId: SINNER, commodityId: ONION, quantityKg: 10_000 });
  for (const id of ["buyer-commission-onion-proxy", "buyer-market-fee-proxy"]) {
    const line = route.costLines.find(item => item.assumptionId === id);
    assert.ok(line, id);
    assert.equal(line.source, "model_assumption");
    assert.equal(line.payer, "buyer_trader");
    assert.equal(line.deductedFromSellerNet, false);
    assert.match(line.sourceUrl ?? "", /^https:\/\//);
  }
  assert.deepEqual(route.unresolvedBuyerChargeTypes, []);
  assert.match(route.warnings.join(" "), /payer.*requires confirmation/i);
  assert.equal(route.economicCoverageStatus, "PROVISIONAL");
});

test("all located Maharashtra snapshot market-commodity observations get quantified charge models", async () => {
  const ctx = economicsContext();
  const observations = ctx.snapshot.priceObservations.filter(obs => ctx.locationByMarketId.has(obs.marketId));
  assert.ok(observations.length > 500);
  const coveredMarkets = new Set<string>();
  let checked = 0;
  for (const obs of observations) {
    // Test actual observed prices. Loss-making routes must remain visible,
    // rather than failing or being clamped to a fabricated zero.
    const route = await calculateRouteEconomics({ originMarketId: obs.marketId, destinationMarketId: obs.marketId,
      commodityId: obs.commodityId, quantityKg: 10_000,
      priceSelection: { field: "modal", date: obs.date, grade: obs.grade } });
    assert.deepEqual(route.unresolvedSellerChargeTypes, [], obs.id);
    assert.deepEqual(route.unresolvedBuyerChargeTypes, [], obs.id);
    assert.equal(route.netRealizationPaise, route.grossSaleValuePaise - route.totalSellerBorneCostPaise, obs.id);
    assert.ok(route.costLines.every(line => Number.isSafeInteger(line.amountPaise) && line.amountPaise >= 0 && /^https:\/\//.test(line.sourceUrl ?? "")), obs.id);
    coveredMarkets.add(obs.marketId);
    checked++;
  }
  assert.ok(coveredMarkets.size > 100);
  assert.equal(checked, observations.length);
});

test("comparison artifact validation rejects a tampered proxy calculation", async () => {
  const comparison = await compareRouteDestinations({ originMarketId: NASIK, commodityId: ONION, quantityKg: 10_000,
    destinationMarketIds: [LASALGAON, SINNER], priceSelection: { field: "modal", grade: "Local" } });
  const tampered = structuredClone(comparison);
  const route = tampered.candidates.find(candidate => candidate.route.destination.id === SINNER)!.route;
  const line = route.costLines.find(item => item.assumptionId === "buyer-market-fee-proxy")!;
  line.amountPaise++;
  // Maintain arithmetic so the assumption check, not only the sum, catches it.
  route.totalBuyerBorneCostPaise++;
  const verification = verifyDecisionEvidence(tampered);
  assert.equal(verification.passed, false);
  assert.ok(verification.failedCheckIds.includes("assumption_provenance"));
});


test("negative net routes stay signed and verifiable through comparison and scenario APIs", async () => {
  const origin = "mkt-maharashtra-ahilyanagar-apmc-rahata-374ffc2a92";
  const commodity = "cmd-methi-leaves-other-d4140dcb01";
  const destinations = [origin, "mkt-maharashtra-ahilyanagar-apmc-shrirampur-489f52eda6"];
  const priceSelection = { field: "modal" as const, grade: "Local" };
  const comparison = await compareRouteDestinations({ originMarketId: origin, commodityId: commodity, quantityKg: 10_000, destinationMarketIds: destinations, priceSelection });
  assert.ok(comparison.candidates.every(item => item.route.netRealizationPaise < 0));
  assert.ok(comparison.candidates[0].route.netRealizationPaise >= comparison.candidates[1].route.netRealizationPaise);
  assert.match(comparison.candidates[0].route.netPerKg.exactRupees, /^-/);
  assert.ok(comparison.candidates[0].route.warnings.some(item => /projects a loss/i.test(item)));
  const artifact = createDecisionArtifact({ comparison, createdAt: "2026-12-15T18:30:00Z" });
  assert.equal(verifyDecisionArtifact(artifact).passed, true);
  const scenario = await calculateScenario({ baseline: { originMarketId: origin, destinationMarketId: origin, commodityId: commodity, quantityKg: 10_000, priceSelection }, overrides: { storageDays: 30 } });
  assert.ok(scenario.baseline.netRealizationPaise < 0);
  assert.ok(scenario.scenario.netRealizationPaise < scenario.baseline.netRealizationPaise);
  const response = await compareApi(new Request("http://localhost/api/compare", {method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({ originMarketId: origin, commodityId: commodity, quantityKg:10_000, quantityUnit:"kg", destinationMarketIds:destinations, priceSelection })}));
  assert.equal(response.status, 200, await response.clone().text());
  const body = await response.json();
  const scenarioResponse = await scenarioApi(new Request("http://localhost/api/scenario", {method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({baseline: body.decisionArtifact, overrides:{storageDays:30}})}));
  assert.equal(scenarioResponse.status, 200, await scenarioResponse.clone().text());
  const scenarioBody = await scenarioResponse.json();
  assert.ok(scenarioBody.scenario.netRealizationPaise < 0);
});

test("newly sourced coordinates cannot claim the historical location registry", async () => {
  const comparison = await compareRouteDestinations({
    originMarketId: NASIK, commodityId: ONION, quantityKg: 10_000,
    destinationMarketIds: [LASALGAON, "mkt-maharashtra-nashik-apmc-umrane-5aa0b06fc0"],
    priceSelection: { field: "modal", grade: "Local" },
  });
  assert.equal(verifyDecisionEvidence(comparison).passed, true);
  const tampered = structuredClone(comparison);
  tampered.provenance.marketLocations.generatedAt = "2026-12-11T15:33:40.384Z";
  const result = verifyDecisionEvidence(tampered);
  assert.equal(result.passed, false);
  assert.ok(result.failedCheckIds.includes("snapshot_provenance"));
  const route = comparison.candidates.find(item => item.route.destination.id.endsWith("5aa0b06fc0"))!.route;
  assert.equal(route.destination.coordinatePrecision, "town_centroid");
  assert.equal(route.destination.coordinateSourceUrl, "https://www.openstreetmap.org/node/12619108259");
});
