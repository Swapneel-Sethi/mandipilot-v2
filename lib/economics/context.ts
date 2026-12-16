import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import locationHistory from "../../data/market-location-history.json" with { type: "json" };
import marketLocationsJson from "../../data/market-locations.json" with { type: "json" };
import { maharashtraRepository } from "../market/maharashtra.ts";
import { parseMarketLocationRegistry, supportedLocationGeneration } from "../geo/market-locations.ts";
import { LOCATION_GENERATED_AT, supplementalLocations } from "../geo/supplemental-market-locations.ts";
import { correctedMarketLocation } from "../geo/market-location-corrections.ts";
import { bundledMarketRepository, type MarketRepository } from "../market/repository.ts";

const registry = parseMarketLocationRegistry(marketLocationsJson);
type Location = (typeof registry.locations)[number];

// Pin exact records, not merely their capture dates: a coordinate can have been
// captured long before it was reviewed and added to the registry.
const locationAvailability = new Map<string, { generatedAt: string; sha256: string }>();
for (const generation of locationHistory.generations) {
  if (!supportedLocationGeneration(generation.generatedAt, LOCATION_GENERATED_AT) || Date.parse(generation.generatedAt) > Date.parse(LOCATION_GENERATED_AT)) {
    throw new Error(`Unsupported location history generation ${generation.generatedAt}`);
  }
  for (const record of generation.records) {
    if (locationAvailability.has(record.marketId)) throw new Error(`Duplicate location history for ${record.marketId}`);
    locationAvailability.set(record.marketId, { generatedAt: generation.generatedAt, sha256: record.sha256 });
  }
}
for (const location of registry.locations) {
  const history = locationAvailability.get(location.marketId);
  const digest = createHash("sha256").update(JSON.stringify(location)).digest("hex");
  if (!history || history.sha256 !== digest || Date.parse(location.capturedAt) > Date.parse(history.generatedAt)) {
    throw new Error(`Missing or altered location history for ${location.marketId}`);
  }
}
for (const { location, registeredAt } of supplementalLocations.entries) {
  const history = locationAvailability.get(location.marketId);
  const digest = createHash("sha256").update(JSON.stringify(location)).digest("hex");
  if (!history || history.sha256 !== digest || history.generatedAt !== registeredAt) {
    throw new Error(`Missing or altered supplemental location history for ${location.marketId}`);
  }
}
if (locationAvailability.size !== registry.locations.length + supplementalLocations.entries.length) {
  throw new Error("Stale location history");
}

/** Only an exact state/district/market identity can reuse an OSM coordinate. */
function identity(state: string, district: string, name: string): string {
  return JSON.stringify([state, district, name]);
}

export function createEconomicsContext(repository: MarketRepository) {
  const snapshot = repository.getSnapshot();
  const byIdentity = new Map<string, Array<{ location: Location; availableAt: string }>>();
  const entries = [
    ...registry.locations.map(location => ({
      location,
      availableAt: locationAvailability.get(location.marketId)!.generatedAt,
    })),
    ...supplementalLocations.entries.map(({ location, registeredAt }) => ({ location, availableAt: registeredAt })),
  ];
  for (const entry of entries) {
    const { location } = entry;
    const key = identity(location.state, location.district, location.canonicalMarketName);
    const matches = byIdentity.get(key) ?? [];
    matches.push(entry);
    byIdentity.set(key, matches);
  }
  const marketCounts = new Map<string, number>();
  for (const market of snapshot.markets) {
    const key = identity(market.state, market.district, market.name);
    marketCounts.set(key, (marketCounts.get(key) ?? 0) + 1);
  }
  const locationByMarketId = new Map<string, Location>();
  const originalLocationByMarketId = new Map<string, Location>();
  const locationAvailableAtByMarketId = new Map<string, string>();
  for (const market of snapshot.markets) {
    const key = identity(market.state, market.district, market.name);
    const candidates = byIdentity.get(key);
    if (marketCounts.get(key) === 1 && candidates?.length === 1) {
      const original = candidates[0].location;
      originalLocationByMarketId.set(market.id, original);
      locationByMarketId.set(market.id, { ...correctedMarketLocation(original, LOCATION_GENERATED_AT), marketId: market.id });
      locationAvailableAtByMarketId.set(market.id, candidates[0].availableAt);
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
    locationForGeneration: (marketId: string, generation: string) => {
      const original = originalLocationByMarketId.get(marketId);
      return original === undefined ? undefined : { ...correctedMarketLocation(original, generation), marketId };
    },
    locationAvailableAtByMarketId,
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
