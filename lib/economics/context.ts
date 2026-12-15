import { AsyncLocalStorage } from "node:async_hooks";
import marketLocationsJson from "../../data/market-locations.json" with { type: "json" };
import { maharashtraRepository } from "../market/maharashtra.ts";
import { parseMarketLocationRegistry } from "../geo/market-locations.ts";
import { bundledMarketRepository, type MarketRepository } from "../market/repository.ts";

const registry = parseMarketLocationRegistry(marketLocationsJson);
type Location = (typeof registry.locations)[number];

/** Only an exact state/district/market identity can reuse an OSM coordinate. */
function identity(state: string, district: string, name: string): string {
  return JSON.stringify([state, district, name]);
}

export function createEconomicsContext(repository: MarketRepository) {
  const snapshot = repository.getSnapshot();
  const byIdentity = new Map<string, Location[]>();
  for (const location of registry.locations) {
    const key = identity(location.state, location.district, location.canonicalMarketName);
    const entries = byIdentity.get(key) ?? [];
    entries.push(location);
    byIdentity.set(key, entries);
  }
  const marketCounts = new Map<string, number>();
  for (const market of snapshot.markets) {
    const key = identity(market.state, market.district, market.name);
    marketCounts.set(key, (marketCounts.get(key) ?? 0) + 1);
  }
  const locationByMarketId = new Map<string, Location>();
  for (const market of snapshot.markets) {
    const key = identity(market.state, market.district, market.name);
    const candidates = byIdentity.get(key);
    if (marketCounts.get(key) === 1 && candidates?.length === 1) {
      locationByMarketId.set(market.id, { ...candidates[0], marketId: market.id });
    }
  }
  // Charge schedules and taxonomy are bound to bundled canonical identities.
  // Map only unique exact identities; unmatched entries retain their runtime ID
  // and therefore cannot accidentally acquire an unrelated schedule.
  const bundled = bundledMarketRepository.getSnapshot();
  const bundledMarkets = new Map<string, string[]>();
  for (const market of bundled.markets) {
    const key = identity(market.state, market.district, market.name);
    bundledMarkets.set(key, [...(bundledMarkets.get(key) ?? []), market.id]);
  }
  const scheduleMarketIds = new Map<string, string>();
  for (const market of snapshot.markets) {
    const key = identity(market.state, market.district, market.name);
    const ids = bundledMarkets.get(key);
    if (marketCounts.get(key) === 1 && ids?.length === 1) scheduleMarketIds.set(market.id, ids[0]);
  }
  const commodityKey = (name: string, variety: string | undefined) => JSON.stringify([name, variety ?? ""]);
  const bundledCommodities = new Map<string, string[]>();
  for (const item of bundled.commodities) {
    const key = commodityKey(item.name, item.variety);
    bundledCommodities.set(key, [...(bundledCommodities.get(key) ?? []), item.id]);
  }
  const commodityCounts = new Map<string, number>();
  for (const item of snapshot.commodities) {
    const key = commodityKey(item.name, item.variety);
    commodityCounts.set(key, (commodityCounts.get(key) ?? 0) + 1);
  }
  const scheduleCommodityIds = new Map<string, string>();
  for (const item of snapshot.commodities) {
    const key = commodityKey(item.name, item.variety);
    const ids = bundledCommodities.get(key);
    if (commodityCounts.get(key) === 1 && ids?.length === 1) scheduleCommodityIds.set(item.id, ids[0]);
  }
  return {
    repository,
    snapshot,
    scheduleMarketIds,
    scheduleCommodityIds,
    marketById: new Map(snapshot.markets.map(m => [m.id, m])),
    commodityById: new Map(snapshot.commodities.map(c => [c.id, c])),
    observationById: new Map(snapshot.priceObservations.map(o => [o.id, o])),
    sourceById: new Map(snapshot.sources.map(s => [s.id, s])),
    locationByMarketId,
  };
}

export type EconomicsContext = ReturnType<typeof createEconomicsContext>;
const contexts = new WeakMap<MarketRepository, EconomicsContext>();
const storage = new AsyncLocalStorage<EconomicsContext>();
export function economicsContext(): EconomicsContext {
  return storage.getStore() ?? contextFor(maharashtraRepository(bundledMarketRepository));
}
export function contextFor(repository: MarketRepository): EconomicsContext {
  let context = contexts.get(repository);
  if (!context) {
    context = createEconomicsContext(repository);
    contexts.set(repository, context);
  }
  return context;
}
export function withEconomicsContext<T>(repository: MarketRepository, operation: () => T): T {
  return storage.run(contextFor(repository), operation);
}
