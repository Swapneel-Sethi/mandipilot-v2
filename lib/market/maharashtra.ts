import type { MarketSnapshot } from "./snapshot-schema.ts";
import { computeSnapshotSha256 } from "./snapshot-hash.ts";
import { createMarketRepository, type MarketRepository } from "./repository.ts";

/** Build a deterministic, independently hashed subset of an already verified
 * source snapshot. Never mutate the upstream snapshot or claim its hash for
 * the subset. The source reference remains the original dataset provenance. */
export function maharashtraSnapshot(snapshot: MarketSnapshot): MarketSnapshot {
  const markets = snapshot.markets.filter(m => m.state.trim().toLowerCase() === "maharashtra");
  const marketIds = new Set(markets.map(m => m.id));
  const observations = snapshot.priceObservations.filter(o => marketIds.has(o.marketId));
  const commodityIds = new Set(observations.map(o => o.commodityId));
  const commodities = snapshot.commodities.filter(c => commodityIds.has(c.id));
  if (!markets.length || !observations.length || !commodities.length) {
    throw new Error("Snapshot contains no Maharashtra observations");
  }
  // Avoid changing the identity of a snapshot already in the intended scope.
  const metadata = { ...snapshot.metadata };
  // Old refreshes substituted capture time when the source did not report an
  // update. Do not carry that invented timestamp into a newly derived view.
  if (snapshot.sources[0]?.publishedOrUpdatedAt === undefined) delete metadata.sourceUpdatedAt;
  if (markets.length === snapshot.markets.length &&
      commodities.length === snapshot.commodities.length &&
      observations.length === snapshot.priceObservations.length &&
      metadata.sourceUpdatedAt === snapshot.metadata.sourceUpdatedAt) return snapshot;
  const scoped: MarketSnapshot = {
    ...snapshot,
    metadata: { ...metadata, rowCount: observations.length, marketCount: markets.length, commodityCount: commodities.length, sha256: "" },
    markets, commodities, priceObservations: observations,
  };
  scoped.metadata.sha256 = computeSnapshotSha256(scoped);
  return scoped;
}

const scopedCache = new WeakMap<MarketRepository, MarketRepository>();
export function maharashtraRepository(source: MarketRepository): MarketRepository {
  const cached = scopedCache.get(source);
  if (cached) return cached;
  const scoped = maharashtraSnapshot(source.getSnapshot());
  const result = scoped.metadata.sha256 === source.getSnapshotMetadata().sha256 ? source : createMarketRepository(scoped);
  scopedCache.set(source, result);
  return result;
}
