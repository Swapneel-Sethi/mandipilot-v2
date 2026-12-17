import assert from "node:assert/strict";
import test from "node:test";
import { guidedCompare, guidedOptions } from "../lib/guided/compare.ts";
import { verifyDecisionArtifact } from "../lib/decision/artifact.ts";
import { POST } from "../app/api/guided-compare/route.ts";

const options = guidedOptions();
const originId = options.origins[0].id;
const onion = options.commodities.find(c => c.label.toLowerCase().includes("onion"))!;
const other = options.commodities.find(c => !c.label.toLowerCase().includes("onion"))!;
const ids = ["commission", "hamali", "weighing", "bags", "grading", "first_mile", "farm_loading", "freight", "storage", "market_fee", "brokerage", "other_yard"];

test("all 12 seller deductions reconcile exactly with gross and planning net", async () => {
  for (const commodity of [onion, other]) for (const quantityQuintals of ["0.01", "10", "1000000"]) {
    const result = await guidedCompare({ commodityId: commodity.id, originId, quantityQuintals, snapshotSha256: options.snapshotSha256 });
    assert.ok(verifyDecisionArtifact(result.artifact).passed);
    assert.equal(result.expanded.length, result.artifact.rankedCandidates.length);
    for (const estimate of result.expanded) {
      const route = result.artifact.rankedCandidates.find(c => c.route.destination.id === estimate.destinationMarketId)!.route;
      assert.deepEqual(estimate.items.map(i => i.id), ids);
      assert.ok(estimate.items.every(item => item.treatment === "included" && Number.isSafeInteger(item.amountPaise) && item.amountPaise >= 0));
      assert.equal(estimate.totalSellerCostsPaise, estimate.items.reduce((sum, item) => sum + item.amountPaise, 0));
      assert.equal(estimate.planningNetPaise, route.grossSaleValuePaise - estimate.totalSellerCostsPaise);
      if (quantityQuintals === "10") for (const item of estimate.items.filter(i => i.id !== "freight" && i.id !== "weighing")) assert.ok(item.amountPaise > 0, item.id);
      assert.match(estimate.items.find(x => x.id === "brokerage")!.note, /same fee as adat/);
      assert.match(estimate.items.find(x => x.id === "market_fee")!.note, /buyer/);
    }
    for (let i = 1; i < result.expanded.length; i++) assert.ok(result.expanded[i - 1].planningNetPaise >= result.expanded[i].planningNetPaise);
  }
});

test("guided POST includes 12 deductions and rejects extra farmer inputs", async () => {
  const body = { commodityId: onion.id, originId, quantityQuintals: "10", snapshotSha256: options.snapshotSha256 };
  const call = (input: unknown) => POST(new Request("http://localhost/api/guided-compare", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }));
  const response = await call(body);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.expanded[0].items.map((x: {id: string}) => x.id), ids);
  assert.equal((await call({ ...body, storageDays: 5 })).status, 400);
});

test("report recomputes same 12 deductions and ranking after baseline verification", async () => {
  const { verifyStoredDecisionArtifact } = await import("../components/decision/verify-artifact-action.ts");
  for (const commodity of [onion, other]) {
    const result = await guidedCompare({ commodityId: commodity.id, originId, quantityQuintals: "10", snapshotSha256: options.snapshotSha256 });
    const outcome = await verifyStoredDecisionArtifact({ requestedId: result.artifact.decisionId, artifact: result.artifact });
    assert.equal(outcome.status, "verified");
    if (outcome.status !== "verified") throw new Error("not verified");
    assert.deepEqual(outcome.expanded, result.expanded);
    assert.equal(outcome.expanded![0].items.length, 12);
    const damaged = structuredClone(result.artifact);
    damaged.rankedCandidates[0].route.netRealizationPaise++;
    assert.equal((await verifyStoredDecisionArtifact({ requestedId: damaged.decisionId, artifact: damaged })).status, "rejected");
  }
});
