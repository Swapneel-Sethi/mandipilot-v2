import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { displayableSellerCostWarnings, sellerCostDetailsFromArtifact } from "../lib/economics/seller-cost-details.ts";
import { calculateRouteEconomics } from "../lib/economics/route.ts";
import { loadOverviewOpportunities } from "../components/overview/overview-data.ts";

const nashik = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";
const lasalgaon = "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b";
const onion = "cmd-onion-red-4d86651905";

test("Ask breakdown uses the matching route's exact seller lines, not buyer charges", async () => {
  const route = await calculateRouteEconomics({ originMarketId: nashik, destinationMarketId: lasalgaon, commodityId: onion, quantityKg: 10_000 });
  const artifact = { rankedCandidates: [{ route }] };
  const details = sellerCostDetailsFromArtifact(artifact, lasalgaon, route.totalSellerBorneCostPaise);
  assert.ok(details);
  const sellerLines = details.costLines.filter(line => line.deductedFromSellerNet);
  assert.ok(sellerLines.length > 1);
  assert.equal(sellerLines.reduce((sum, line) => sum + line.amountPaise, 0), route.totalSellerBorneCostPaise);
  assert.ok(details.costLines.some(line => !line.deductedFromSellerNet));
  assert.ok(sellerLines.every(line => line.basis.length > 0));
  assert.equal(sellerCostDetailsFromArtifact(artifact, nashik, route.totalSellerBorneCostPaise), null);
  assert.equal(sellerCostDetailsFromArtifact(artifact, lasalgaon, route.totalSellerBorneCostPaise + 1), null);
  const tampered = structuredClone(artifact);
  tampered.rankedCandidates[0].route.costLines.find(line => line.deductedFromSellerNet)!.amountPaise++;
  assert.equal(sellerCostDetailsFromArtifact(tampered, lasalgaon, route.totalSellerBorneCostPaise), null);
});

test("Overview breakdown carries every route cost line and unresolved charge without fabrication", async () => {
  const data = await loadOverviewOpportunities();
  assert.equal(data.status, "available");
  for (const row of data.rows) {
    const route = await calculateRouteEconomics({ originMarketId: data.context.originMarketId, destinationMarketId: row.destinationMarketId, commodityId: data.context.commodityId, quantityKg: data.context.quantityKg, priceSelection: { field: data.context.priceField, grade: data.context.grade } });
    assert.deepEqual(row.sellerCostDetails.costLines, route.costLines);
    assert.deepEqual(row.sellerCostDetails.unresolvedSellerChargeTypes, route.unresolvedSellerChargeTypes);
    assert.equal(row.sellerCostDetails.totalSellerBorneCostPaise, row.sellerBorneCostPaise);
  }
});

test("breakdowns are available on Ask, Overview and decision comparisons", () => {
  for (const path of ["../components/ask/agent-console.tsx", "../components/overview/opportunity-table.tsx", "../components/decision/route-comparison.tsx"]) {
    assert.match(readFileSync(new URL(path, import.meta.url), "utf8"), /<SellerCostDetails/);
  }
  const component = readFileSync(new URL("../components/decision/seller-cost-details.tsx", import.meta.url), "utf8");
  assert.match(component, /line\.basis/);
  assert.match(component, /Not quantified \(not assumed zero\)/);
  assert.match(component, /deductedFromSellerNet/);
  assert.match(component, /<ChargeSourceLookup/);
  assert.match(component, /incomplete/);
});

test("old unrelated Lasalgaon template warnings are not displayed for a Nagpur result", () => {
  const warnings = ["Unresolved seller charge: hamali at Loading labour at Lasalgaon APMC, per quintal. No exact official market schedule located.", "Distance is an estimate."];
  assert.deepEqual(displayableSellerCostWarnings(warnings), ["Distance is an estimate."]);
  assert.equal(warnings.length, 2, "historical artifacts remain unchanged");
});

test("breakdown research receives the destination and commodity from the matched route", async () => {
  const route = await calculateRouteEconomics({ originMarketId: nashik, destinationMarketId: lasalgaon, commodityId: onion, quantityKg: 10_000 });
  const details = sellerCostDetailsFromArtifact({ rankedCandidates: [{ route }] }, lasalgaon, route.totalSellerBorneCostPaise);
  assert.equal(details?.destination?.id, lasalgaon);
  assert.equal(details?.commodity?.id, onion);
  assert.equal(details?.quantity?.requestedKg, 10_000);
  assert.equal(details?.grossSaleValuePaise, route.grossSaleValuePaise);
  assert.equal(details?.netRealizationPaise, route.netRealizationPaise);
});
