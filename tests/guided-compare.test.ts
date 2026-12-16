import assert from "node:assert/strict";
import test from "node:test";
import { guidedCompare, guidedOptions, guidedOrigins, quintalsToKg } from "../lib/guided/compare.ts";
import { verifyDecisionArtifact } from "../lib/decision/artifact.ts";
import { resolveOriginLocation } from "../lib/geo/origin.ts";
import { GET, POST } from "../app/api/guided-compare/route.ts";

const ONION_RED = "cmd-onion-red-4d86651905";
const origin = guidedOrigins().find(item => item.district === "Nashik")!;

function request(body: unknown) {
  return new Request("http://localhost/api/guided-compare", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

test("quintals are converted exactly to whole kilograms and bounded", () => {
  assert.equal(quintalsToKg("1.01"), 101);
  assert.equal(quintalsToKg("0.01"), 1);
  assert.equal(quintalsToKg("1000000"), 100_000_000);
  for (const bad of ["0", "-1", "0.001", "1000000.01", "1e2", "abc", ""]) assert.equal(quintalsToKg(bad), null);
});

test("each offered district resolves to the intended registry locality", () => {
  assert.ok(guidedOrigins().length > 20);
  for (const item of guidedOrigins()) {
    const resolved = resolveOriginLocation(item.reference);
    assert.equal(resolved.status, "resolved", item.district);
    if (resolved.status === "resolved") assert.equal(resolved.origin.district, item.district);
  }
});

test("guided results compare closest eligible markets on matching evidence and verify", async () => {
  assert.ok(guidedOptions().commodities.some(item => item.id === ONION_RED));
  const result = await guidedCompare({ commodityId: ONION_RED, originId: origin.id, quantityQuintals: "100.01" });
  assert.equal(result.selection.scope, "district");
  assert.ok(result.selection.candidatePoolSize >= result.artifact.rankedCandidates.length);
  assert.equal(result.artifact.rankedCandidates.length, 4);
  assert.equal(verifyDecisionArtifact(result.artifact).passed, true);
  for (const candidate of result.artifact.rankedCandidates) {
    const route = candidate.route;
    assert.equal(route.quantity.requestedKg, 10001);
    assert.equal(route.destination.district, "Nashik");
    assert.equal(route.price.date, result.selection.date);
    assert.equal(route.price.grade, result.selection.grade);
    assert.equal(route.netRealizationPaise, route.grossSaleValuePaise - route.totalSellerBorneCostPaise);
  }
});

test("falls back beyond district and handles unavailable commodities honestly", async () => {
  const localOnion = "cmd-onion-local-3c8412d72d";
  const fallback = await guidedCompare({ commodityId: localOnion, originId: origin.id, quantityQuintals: "10" });
  assert.equal(fallback.selection.scope, "maharashtra");
  await assert.rejects(guidedCompare({ commodityId: "cmd-onion-1st-sort-de848458f9", originId: origin.id, quantityQuintals: "10" }), { code: "NO_COMPARABLE_MARKETS" });
  await assert.rejects(guidedCompare({ commodityId: ONION_RED, originId: "invalid", quantityQuintals: "10" }), { code: "INVALID_ORIGIN" });
});

test("guided API validates input and produces a verified artifact", async () => {
  assert.equal((await GET()).status, 200);
  assert.equal((await POST(request({ commodityId: ONION_RED, originId: origin.id, quantityQuintals: "0.001" }))).status, 400);
  const response = await POST(request({ commodityId: ONION_RED, originId: origin.id, quantityQuintals: "100" }));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(verifyDecisionArtifact(result.artifact).passed, true);
});
