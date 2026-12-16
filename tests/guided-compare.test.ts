import assert from "node:assert/strict";
import test from "node:test";
import { comparablePriceGroups, groupComparableObservations, guidedCompare, guidedOptions, guidedOrigins, quintalsToKg } from "../lib/guided/compare.ts";
import { verifyDecisionArtifact } from "../lib/decision/artifact.ts";
import { resolveOriginLocation } from "../lib/geo/origin.ts";
import { economicsContext } from "../lib/economics/context.ts";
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
  const snapshotSha256 = guidedOptions().snapshotSha256;
  assert.equal((await POST(request({ commodityId: ONION_RED, originId: origin.id, quantityQuintals: "0.001", snapshotSha256 }))).status, 400);
  const changed = await POST(request({ commodityId: ONION_RED, originId: origin.id, quantityQuintals: "100", snapshotSha256: "0".repeat(64) }));
  assert.equal(changed.status, 409);
  assert.equal((await changed.json()).error.code, "SNAPSHOT_CHANGED");
  const response = await POST(request({ commodityId: ONION_RED, originId: origin.id, quantityQuintals: "100", snapshotSha256 }));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(verifyDecisionArtifact(result.artifact).passed, true);
});


test("options exactly match the comparison eligibility rule", () => {
  const options = guidedOptions();
  const listed = new Set(options.commodities.map(item => item.id));
  const commodities = economicsContext().repository.listCommodities();
  assert.ok(listed.size > 0 && listed.size < commodities.length);
  for (const item of commodities) {
    assert.equal(listed.has(item.id), comparablePriceGroups(item.id).length > 0, item.name);
  }
  assert.equal(listed.has("cmd-onion-1st-sort-de848458f9"), false);
});

test("eligibility requires two distinct mapped markets with matching date and grade", () => {
  const rows = economicsContext().repository.getPriceObservations({ commodityId: ONION_RED });
  const a = rows[0];
  const b = rows.find(row => row.marketId !== a.marketId)!;
  const mapped = new Set([a.marketId, b.marketId]);
  const matching = { ...b, date: a.date, grade: a.grade };
  assert.equal(groupComparableObservations([a], mapped).length, 0);
  assert.equal(groupComparableObservations([a, matching], new Set([a.marketId])).length, 0);
  assert.equal(groupComparableObservations([a, { ...matching, date: "2000-01-01" }], mapped).length, 0);
  assert.equal(groupComparableObservations([a, { ...matching, grade: "different grade" }], mapped).length, 0);
  assert.equal(groupComparableObservations([a, { ...matching, marketId: a.marketId }], mapped).length, 0);
  assert.equal(groupComparableObservations([a, a, matching], mapped).length, 0);
  assert.equal(groupComparableObservations([a, matching], mapped).length, 1);
});

test("every offered commodity can be verified in a real comparison", async () => {
  const options = guidedOptions();
  for (const commodity of options.commodities) {
    const result = await guidedCompare({ commodityId: commodity.id, originId: origin.id, quantityQuintals: "10", snapshotSha256: options.snapshotSha256 });
    assert.ok(result.artifact.rankedCandidates.length >= 2, commodity.label);
    assert.equal(verifyDecisionArtifact(result.artifact).passed, true, commodity.label);
  }
});

test("loss-making guided routes are returned as signed verified results, not server errors", async () => {
  const options = guidedOptions();
  const pune = options.origins.find(item => item.district === "Pune")!;
  const coriander = "cmd-coriander-leaves-other-a43b42bb61";
  assert.ok(options.commodities.some(item => item.id === coriander));
  const response = await POST(request({ commodityId: coriander, originId: pune.id, quantityQuintals: "100", snapshotSha256: options.snapshotSha256 }));
  assert.equal(response.status, 200, await response.clone().text());
  const result = await response.json();
  assert.equal(verifyDecisionArtifact(result.artifact).passed, true);
  const losses = result.artifact.rankedCandidates.filter((item: { route: { netRealizationPaise: number } }) => item.route.netRealizationPaise < 0);
  assert.ok(losses.length > 0);
  for (const item of losses) {
    assert.equal(item.route.netRealizationPaise, item.route.grossSaleValuePaise - item.route.totalSellerBorneCostPaise);
    assert.ok(item.route.warnings.some((warning: string) => /loss/i.test(warning)));
  }
});

test("guided options identify their actual source and disclose fallback", () => {
  const options = guidedOptions();
  const source = economicsContext().repository.getSourceMetadata();
  assert.equal(options.source.publisher, source.publisher);
  assert.equal(options.source.method, source.method);
  assert.equal(options.source.url, source.url);
});
