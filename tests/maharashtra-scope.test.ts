import test from "node:test";
import assert from "node:assert/strict";
import { bundledMarketRepository, createMarketRepository } from "../lib/market/repository.ts";
import { maharashtraSnapshot, maharashtraRepository } from "../lib/market/maharashtra.ts";
import { computeSnapshotSha256 } from "../lib/market/snapshot-hash.ts";
import { GET as markets } from "../app/api/markets/route.ts";
import { GET as sources } from "../app/api/sources/route.ts";
import { repositoryForArtifact } from "../lib/market/artifact-repository.ts";

test("derived scope is complete, stable, verified and never mutates its source", () => {
  const source = bundledMarketRepository.getSnapshot();
  const scoped = maharashtraSnapshot(source);
  assert.ok(source.markets.some(m => m.state !== "Maharashtra"));
  assert.ok(scoped.markets.every(m => m.state === "Maharashtra"));
  const ids = new Set(scoped.markets.map(m => m.id));
  assert.ok(scoped.priceObservations.every(o => ids.has(o.marketId)));
  assert.equal(scoped.metadata.sha256, computeSnapshotSha256(scoped));
  assert.notEqual(scoped.metadata.sha256, source.metadata.sha256);
  assert.equal(createMarketRepository(scoped).listMarkets().length, scoped.markets.length);
  assert.equal(maharashtraSnapshot(scoped).metadata.sha256, scoped.metadata.sha256);
  assert.equal(source.metadata.sha256, computeSnapshotSha256(source));
});

test("public API scope and artifact resolver share scoped identity", async () => {
  const response = await markets(new Request("http://localhost/api/markets?limit=500"));
  const body = await response.json();
  const source = await (await sources()).json();
  const scoped = maharashtraRepository(bundledMarketRepository);
  assert.ok(body.markets.every((m: { state: string }) => m.state === "Maharashtra"));
  assert.equal(body.snapshot.sha256, scoped.getSnapshotMetadata().sha256);
  assert.equal(source.snapshot.sha256, body.snapshot.sha256);
  const resolved = await repositoryForArtifact({ provenance: { snapshot: { sha256: body.snapshot.sha256 } } }, scoped);
  assert.equal(resolved?.getSnapshotMetadata().sha256, body.snapshot.sha256);
});

test("legacy Maharashtra artifacts retain their exact historical identity", async () => {
  const { withEconomicsContext } = await import("../lib/economics/context.ts");
  const { executeAgentTool } = await import("../lib/agent/tools.ts");
  const { verifyDecisionArtifact } = await import("../lib/decision/artifact.ts");
  const old = await withEconomicsContext(bundledMarketRepository, () => executeAgentTool("compare_routes", {
    originMarketId: "mkt-maharashtra-nashik-apmc-nasik-210c732adc",
    commodityId: "cmd-onion-red-4d86651905", quantityKg: 10_000,
    destinationMarketIds: ["mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b", "mkt-maharashtra-nashik-apmc-sinner-baea073944"],
    priceSelection: { field: "modal", grade: "Local" },
  }));
  const artifact = old.authoritative?.decisionArtifact;
  assert.ok(artifact);
  const resolved = await repositoryForArtifact(artifact, maharashtraRepository(bundledMarketRepository));
  assert.equal(resolved, bundledMarketRepository);
  assert.equal(withEconomicsContext(resolved, () => verifyDecisionArtifact(artifact).passed), true);
  const altered = structuredClone(artifact);
  altered.rankedCandidates[0].route.destination.state = "Gujarat";
  assert.equal(await repositoryForArtifact(altered, maharashtraRepository(bundledMarketRepository)), null);
  const search = await withEconomicsContext(resolved, () => executeAgentTool("search_markets", { state: "Gujarat", limit: 50 }));
  assert.equal(JSON.parse(search.output).status, "unavailable");
});

test("legacy capture-time fallback is not carried into scoped provenance", () => {
  const raw = bundledMarketRepository.getSnapshot();
  delete raw.sources[0].publishedOrUpdatedAt;
  raw.metadata.sourceUpdatedAt = raw.metadata.capturedAt;
  raw.metadata.sha256 = computeSnapshotSha256(raw);
  const scoped = maharashtraSnapshot(raw);
  assert.equal(scoped.metadata.sourceUpdatedAt, undefined);
  assert.equal(scoped.metadata.sha256, computeSnapshotSha256(scoped));
  assert.equal(raw.metadata.sourceUpdatedAt, raw.metadata.capturedAt);
});

test("geographic and market route boundaries reject out-of-state origins", async () => {
  const { resolveOriginLocation } = await import("../lib/geo/origin.ts");
  const { calculateRouteEconomics } = await import("../lib/economics/route.ts");
  const resolved = resolveOriginLocation("Nashik");
  assert.equal(resolved.status, "resolved");
  if (resolved.status !== "resolved") return;
  await assert.rejects(calculateRouteEconomics({
    origin: { ...resolved.origin, state: "Gujarat" },
    destinationMarketId: "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b",
    commodityId: "cmd-onion-red-4d86651905", quantityKg: 10_000,
    priceSelection: { field: "modal", grade: "Local" },
  }), /Only Maharashtra origins/);
});
