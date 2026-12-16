import assert from "node:assert/strict";
import test from "node:test";
import snapshotJson from "../data/market-snapshot.json" with { type: "json" };
import { createMarketRepository, bundledMarketRepository } from "../lib/market/repository.ts";
import { computeSnapshotSha256 } from "../lib/market/snapshot-hash.ts";
import { MarketSnapshotSchema } from "../lib/market/snapshot-schema.ts";
import { withEconomicsContext, contextFor } from "../lib/economics/context.ts";
import { executeAgentTool } from "../lib/agent/tools.ts";
import { verifyDecisionArtifact } from "../lib/decision/artifact.ts";
import { repositoryForArtifact } from "../lib/market/artifact-repository.ts";

function makeRefresh() {
  const snapshot = MarketSnapshotSchema.parse(structuredClone(snapshotJson));
  // Reproduce pre-fix Blob IDs while preserving exact market identity.
  const ids = new Map(snapshot.markets.map((market, index) => [market.id, `mkt-live-${index}`]));
  snapshot.markets.forEach(market => { market.id = ids.get(market.id)!; });
  const commodityIds = new Map(snapshot.commodities.map((item, index) => [item.id, `cmd-live-${index}`]));
  snapshot.commodities.forEach(item => { item.id = commodityIds.get(item.id)!; });
  snapshot.priceObservations.forEach((row, index) => {
    row.marketId = ids.get(row.marketId)!;
    row.commodityId = commodityIds.get(row.commodityId)!;
    row.id = `obs-live-${index}`;
    row.date = "2026-12-14";
    row.minPaisePerQtl += 100;
    row.modalPaisePerQtl += 100;
    row.maxPaisePerQtl += 100;
  });
  snapshot.metadata.capturedAt = "2026-12-14T13:20:06.721Z";
  snapshot.metadata.sourceUpdatedAt = "2026-12-14T11:01:22Z";
  snapshot.sources[0].capturedAt = snapshot.metadata.capturedAt;
  snapshot.metadata.sha256 = computeSnapshotSha256(snapshot);
  return createMarketRepository(snapshot);
}

test("refreshed IDs and prices flow from search through verified decision and provenance", async () => {
  const refreshed = makeRefresh();
  await withEconomicsContext(refreshed, async () => {
    const search = JSON.parse((await executeAgentTool("search_markets", { state: "Maharashtra", commodityQuery: "apples", limit: 50 })).output);
    const apple = refreshed.listCommodities().find(c => c.name === "Apple" && c.variety === "Other")!;
    assert.ok(apple.id.startsWith("cmd-live-"));
    const rows = search.rows.filter((r: { commodityId: string; marketName: string; hasValidatedCoordinates: boolean }) => r.commodityId === apple.id && r.marketName !== "APMC Nasik" && r.hasValidatedCoordinates).slice(0, 4);
    assert.equal(rows.length, 4);
    assert.ok(rows.every((r: { marketId: string }) => r.marketId.startsWith("mkt-live-")));
    const result = await executeAgentTool("compare_routes", { originLocation: "Nashik", commodityId: apple.id, quantityKg: 30_000, destinationMarketIds: rows.map((r: { marketId: string }) => r.marketId), priceSelection: { field: "modal", grade: "Local" } });
    assert.equal(result.display?.kind, "tool", result.output);
    const artifact = result.authoritative?.decisionArtifact;
    assert.ok(artifact);
    assert.equal(artifact.provenance.snapshot.sha256, refreshed.getSnapshotMetadata().sha256);
    assert.ok(artifact.rankedCandidates.every(c => c.route.price.date === "2026-12-14"));
    assert.equal(verifyDecisionArtifact(artifact).passed, true);
    assert.equal(await repositoryForArtifact(artifact, refreshed), refreshed);
    assert.equal(withEconomicsContext(bundledMarketRepository, () => verifyDecisionArtifact(artifact).passed), false);
  });
});

test("concurrent requests pin their own immutable snapshot context", async () => {
  const refreshed = makeRefresh();
  const [live, bundled] = await Promise.all([refreshed, bundledMarketRepository].map(repo => withEconomicsContext(repo, async () => {
    await new Promise(resolve => setTimeout(resolve, 10));
    return JSON.parse((await executeAgentTool("get_provenance", {})).output).snapshot.sha256;
  })));
  assert.equal(live, refreshed.getSnapshotMetadata().sha256);
  assert.equal(bundled, bundledMarketRepository.getSnapshotMetadata().sha256);
});

test("unmatched and ambiguous market identities never inherit coordinates", () => {
  const snapshot = MarketSnapshotSchema.parse(structuredClone(snapshotJson));
  const first = snapshot.markets.find(m => m.id === "mkt-maharashtra-pune-apmc-pune-7a29569517")!;
  snapshot.markets.push({ ...first, id: "mkt-duplicate-identity" });
  snapshot.metadata.marketCount = snapshot.markets.length;
  snapshot.metadata.sha256 = computeSnapshotSha256(snapshot);
  const context = contextFor(createMarketRepository(snapshot));
  assert.equal(context.locationByMarketId.has(first.id), false);
  assert.equal(context.locationByMarketId.has("mkt-duplicate-identity"), false);
});

test("overview resolves canonical defaults and coordinates on refreshed identities", async () => {
  const { loadOverviewOpportunities, loadOverviewKpis } = await import("../components/overview/overview-data.ts");
  const refreshed = makeRefresh();
  await withEconomicsContext(refreshed, async () => {
    const result = await loadOverviewOpportunities();
    assert.equal(result.status, "available", result.reason ?? "");
    assert.equal(result.context.originMarketName, "APMC Nasik");
    assert.ok(result.context.originMarketId.startsWith("mkt-live-"));
    assert.ok(result.context.commodityId.startsWith("cmd-live-"));
    assert.equal(result.verificationPassed, true);
    assert.ok(result.rows.length >= 2);
    assert.ok(result.rows.every(row => row.observationDate === "2026-12-14"));
    assert.equal(loadOverviewKpis().status, "available");
  });
});

test("artifact survives JSON transport when official source update time is unknown", async () => {
  const snapshot = MarketSnapshotSchema.parse(structuredClone(snapshotJson));
  delete snapshot.metadata.sourceUpdatedAt;
  delete snapshot.sources[0].publishedOrUpdatedAt;
  snapshot.metadata.sha256 = computeSnapshotSha256(snapshot);
  const repository = createMarketRepository(snapshot);
  await withEconomicsContext(repository, async () => {
    const result = await executeAgentTool("compare_routes", {
      originLocation: "Nashik", commodityId: "cmd-onion-red-4d86651905", quantityKg: 10_000,
      destinationMarketIds: ["mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b", "mkt-maharashtra-nashik-apmc-sinner-baea073944"],
      priceSelection: {field: "modal", grade: "Local"},
    });
    const artifact = result.authoritative?.decisionArtifact;
    assert.ok(artifact, result.output);
    assert.equal(verifyDecisionArtifact(artifact).passed, true);
    const transported = JSON.parse(JSON.stringify(artifact));
    assert.equal(verifyDecisionArtifact(transported).passed, true, JSON.stringify(verifyDecisionArtifact(transported).failedCheckIds));
  });
});

test("supplemental live identities use reviewed town proxies without rewriting historical provenance", async () => {
  const { compareRouteDestinations, verifyDecisionEvidence } = await import("../lib/economics/compare.ts");
  const { createDecisionArtifact, verifyDecisionArtifact } = await import("../lib/decision/artifact.ts");
  const { calculateScenario } = await import("../lib/economics/scenario.ts");
  const snapshot = MarketSnapshotSchema.parse(structuredClone(snapshotJson));
  const existing = snapshot.markets.find(m => m.id === "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b")!;
  const id = "mkt-maharashtra-nashik-apmc-malegaon-7cbef104f4";
  snapshot.markets.push({ ...existing, id, name: "APMC Malegaon" });
  const row = snapshot.priceObservations.find(o => o.marketId === existing.id && o.commodityId === "cmd-onion-red-4d86651905")!;
  snapshot.priceObservations.push({ ...row, id: "obs-test-malegaon", marketId: id });
  snapshot.metadata.rowCount = snapshot.priceObservations.length;
  snapshot.metadata.marketCount = snapshot.markets.length;
  snapshot.metadata.sha256 = computeSnapshotSha256(snapshot);
  const repo = createMarketRepository(snapshot);
  await withEconomicsContext(repo, async () => {
    const comparison = await compareRouteDestinations({ originMarketId: "mkt-maharashtra-nashik-apmc-nasik-210c732adc", commodityId: row.commodityId, quantityKg: 10_000, destinationMarketIds: [id, "mkt-maharashtra-nashik-apmc-sinner-baea073944"], priceSelection: { field: "modal", grade: "Local" } });
    const route = comparison.candidates.find(candidate => candidate.route.destination.id === id)!.route;
    assert.equal(route.destination.coordinateSourceUrl, "https://www.openstreetmap.org/node/245689525");
    assert.equal(route.destination.coordinatePrecision, "town_centroid");
    assert.equal(verifyDecisionEvidence(comparison).passed, true);
    const artifact = JSON.parse(JSON.stringify(createDecisionArtifact({ comparison })));
    assert.equal(verifyDecisionArtifact(artifact).passed, true);
    // The original live-only supplement existed at the previous generation.
    const historical = structuredClone(comparison);
    historical.provenance.marketLocations.generatedAt = "2026-12-15T22:29:39.112Z";
    assert.equal(verifyDecisionEvidence(historical).passed, true);
    const historicalArtifact = JSON.parse(JSON.stringify(createDecisionArtifact({ comparison: historical })));
    assert.equal(verifyDecisionArtifact(historicalArtifact).passed, true);
    const forgery = structuredClone(comparison);
    forgery.provenance.marketLocations.generatedAt = "2026-12-15T22:13:36.742Z";
    assert.ok(verifyDecisionEvidence(forgery).failedCheckIds.includes("snapshot_provenance"));
    const scenario = await calculateScenario({ baseline: { originMarketId: comparison.request.originMarketId!, destinationMarketId: id, commodityId: row.commodityId, quantityKg: 10_000, priceSelection: { field: "modal", grade: "Local" } }, overrides: { storageDays: 30 } });
    assert.equal(scenario.baseline.destination.coordinateSourceUrl, route.destination.coordinateSourceUrl);
  });
});

test("all supplemental identities require exact unique state, district and market name", async () => {
  const { supplementalLocations, SupplementalLocationsSchema } = await import("../lib/geo/supplemental-market-locations.ts");
  const snapshot = MarketSnapshotSchema.parse(structuredClone(snapshotJson));
  const template = snapshot.markets[0];
  for (const { location } of supplementalLocations.entries) {
    snapshot.markets.push({ ...template, id: location.marketId, state: location.state, district: location.district, name: location.canonicalMarketName });
    snapshot.markets.push({ ...template, id: `${location.marketId}-wrong-district`, state: location.state, district: "Wrong District", name: location.canonicalMarketName });
  }
  snapshot.metadata.marketCount = snapshot.markets.length;
  snapshot.metadata.sha256 = computeSnapshotSha256(snapshot);
  const repository = createMarketRepository(snapshot);
  const context = contextFor(repository);
  await withEconomicsContext(repository, async () => {
    const provenance = JSON.parse((await executeAgentTool("get_provenance", {})).output);
    assert.equal(provenance.marketLocations.generatedAt, supplementalLocations.generatedAt);
    assert.equal(provenance.marketLocations.resolvedMarketCount, context.locationByMarketId.size);
    assert.equal(provenance.marketLocations.unresolvedMarketCount, snapshot.markets.length - context.locationByMarketId.size);
  });
  for (const { location, registeredAt } of supplementalLocations.entries) {
    assert.equal(context.locationByMarketId.get(location.marketId)?.sourceUrl, location.sourceUrl);
    assert.equal(context.locationAvailableAtByMarketId.get(location.marketId), registeredAt);
    assert.equal(context.locationByMarketId.has(`${location.marketId}-wrong-district`), false);
  }
  const malformed = structuredClone(supplementalLocations);
  malformed.entries.push(structuredClone(malformed.entries[0]));
  assert.equal(SupplementalLocationsSchema.safeParse(malformed).success, false);
  malformed.entries.pop();
  malformed.entries[0].registeredAt = "2000-01-01T00:00:00.000Z";
  assert.equal(SupplementalLocationsSchema.safeParse(malformed).success, false);
});

test("newly reviewed locations cannot be attributed to a previous supplemental generation", async () => {
  const { compareRouteDestinations, verifyDecisionEvidence } = await import("../lib/economics/compare.ts");
  const snapshot = MarketSnapshotSchema.parse(structuredClone(snapshotJson));
  const template = snapshot.markets.find(m => m.id === "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b")!;
  const id = "mkt-maharashtra-akola-apmc-akot-3a048511a1";
  snapshot.markets.push({ ...template, id, name: "APMC Akot", district: "Akola" });
  const row = snapshot.priceObservations.find(o => o.marketId === template.id && o.commodityId === "cmd-onion-red-4d86651905")!;
  snapshot.priceObservations.push({ ...row, id: "obs-test-akot", marketId: id });
  snapshot.metadata.rowCount = snapshot.priceObservations.length;
  snapshot.metadata.marketCount = snapshot.markets.length;
  snapshot.metadata.sha256 = computeSnapshotSha256(snapshot);
  await withEconomicsContext(createMarketRepository(snapshot), async () => {
    const comparison = await compareRouteDestinations({ originMarketId: "mkt-maharashtra-nashik-apmc-nasik-210c732adc", commodityId: row.commodityId, quantityKg: 10_000, destinationMarketIds: [id, "mkt-maharashtra-nashik-apmc-sinner-baea073944"], priceSelection: { field: "modal", grade: "Local" } });
    assert.equal(verifyDecisionEvidence(comparison).passed, true);
    const backdated = structuredClone(comparison);
    backdated.provenance.marketLocations.generatedAt = "2026-12-15T22:29:39.112Z";
    assert.ok(verifyDecisionEvidence(backdated).failedCheckIds.includes("snapshot_provenance"));
  });
});
