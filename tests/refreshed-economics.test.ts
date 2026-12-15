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
