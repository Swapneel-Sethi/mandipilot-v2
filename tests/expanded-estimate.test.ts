import assert from "node:assert/strict";
import test from "node:test";
import { guidedCompare, guidedOptions } from "../lib/guided/compare.ts";
import { verifyDecisionArtifact } from "../lib/decision/artifact.ts";
import { POST } from "../app/api/guided-compare/route.ts";

const options = guidedOptions();
const originId = options.origins[0].id;
const onion = options.commodities.find(c => c.label.toLowerCase().includes("onion"))!;
const other = options.commodities.find(c => !c.label.toLowerCase().includes("onion"))!;

test("expanded planning net handles all 18 items, preserves baseline and avoids packing overlap", async () => {
  for (const commodity of [onion, other]) for (const quantityQuintals of ["0.01", "10", "1000000"]) {
    const result = await guidedCompare({ commodityId: commodity.id, originId, quantityQuintals, snapshotSha256: options.snapshotSha256 });
    assert.ok(verifyDecisionArtifact(result.artifact).passed);
    assert.equal(result.expanded.length, result.artifact.rankedCandidates.length);
    for (const estimate of result.expanded) {
      const route = result.artifact.rankedCandidates.find(c => c.route.destination.id === estimate.destinationMarketId)!.route;
      const item = (id: string) => estimate.items.find(x => x.id === id)!;
      assert.equal(estimate.items.length, 18);
      assert.equal(new Set(estimate.items.map(x => x.id)).size, 18);
      assert.equal(estimate.planningNetPaise, route.netRealizationPaise - estimate.additionalCostPaise);
      const packagingTopup = route.costLines.some(l => l.chargeType === "packing_material" && l.deductedFromSellerNet) ? 0 : item("bags").amountPaise!;
      assert.equal(estimate.additionalCostPaise, packagingTopup + item("grading").amountPaise! + item("farm_loading").amountPaise! + item("other_yard").amountPaise! + (item("transit_loss").amountPaise ?? 0));
      assert.equal(item("market_fee").treatment, "buyer_borne");
      assert.equal(item("tax").amountPaise, null);
      assert.equal(item("storage").treatment, "conditional");
      assert.equal(item("brokerage").treatment, "conditional");
    }
    for (let i = 1; i < result.expanded.length; i++) assert.ok(result.expanded[i - 1].planningNetPaise >= result.expanded[i].planningNetPaise);
  }
});

test("guided POST includes expanded estimates and rejects extra farmer cost inputs", async () => {
  const body = { commodityId: onion.id, originId, quantityQuintals: "10", snapshotSha256: options.snapshotSha256 };
  const call = (input: unknown) => POST(new Request("http://localhost/api/guided-compare", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }));
  const response = await call(body);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.expanded[0].items.length, 18);
  assert.equal((await call({ ...body, storageDays: 5 })).status, 400);
});

test("decision report verification recomputes the same planning ranking and all 18 cost lines", async () => {
  const { verifyStoredDecisionArtifact } = await import("../components/decision/verify-artifact-action.ts");
  for (const commodity of [onion, other]) {
    const result = await guidedCompare({ commodityId: commodity.id, originId, quantityQuintals: "10", snapshotSha256: options.snapshotSha256 });
    const outcome = await verifyStoredDecisionArtifact({ requestedId: result.artifact.decisionId, artifact: result.artifact });
    assert.equal(outcome.status, "verified");
    if (outcome.status !== "verified") throw new Error("not verified");
    assert.deepEqual(outcome.expanded, result.expanded);
    assert.equal(outcome.expanded![0].items.length, 18);
    const damaged = structuredClone(result.artifact);
    damaged.rankedCandidates[0].route.netRealizationPaise++;
    assert.equal((await verifyStoredDecisionArtifact({ requestedId: damaged.decisionId, artifact: damaged })).status, "rejected");
  }
});
