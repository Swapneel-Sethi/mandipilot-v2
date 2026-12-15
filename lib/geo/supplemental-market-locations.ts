import { z } from "zod";
import marketLocationsJson from "../../data/market-locations.json" with { type: "json" };
import supplementalJson from "../../data/market-locations-supplemental.json" with { type: "json" };
import { MarketLocationSchema, parseMarketLocationRegistry } from "./market-locations.ts";

// Supplemental records describe exact market identities from later snapshots.
// The town point is a geographic proxy, never evidence of an APMC yard itself.
export const SupplementalLocationsSchema = z.strictObject({
  schemaVersion: z.literal("1.0.0"),
  generatedAt: z.iso.datetime({ offset: true }),
  scope: z.string().min(1),
  entries: z.array(z.strictObject({
    registeredAt: z.iso.datetime({ offset: true }),
    location: MarketLocationSchema,
  })),
}).superRefine((registry, ctx) => {
  const ids = new Set<string>();
  const identities = new Set<string>();
  for (const [index, { registeredAt, location }] of registry.entries.entries()) {
    const identity = JSON.stringify([location.state, location.district, location.canonicalMarketName]);
    if (ids.has(location.marketId) || identities.has(identity)) {
      ctx.addIssue({ code: "custom", path: ["entries", index], message: "Duplicate supplemental market identity" });
    }
    ids.add(location.marketId);
    identities.add(identity);
    if (Date.parse(registeredAt) > Date.parse(registry.generatedAt) || Date.parse(location.capturedAt) > Date.parse(registeredAt)) {
      ctx.addIssue({ code: "custom", path: ["entries", index], message: "Coordinate and registration must predate the registry generation" });
    }
  }
});

export const supplementalLocations = SupplementalLocationsSchema.parse(supplementalJson);
const original = parseMarketLocationRegistry(marketLocationsJson);
if (Date.parse(supplementalLocations.generatedAt) < Date.parse(original.generatedAt)) {
  throw new Error("Combined location generation cannot predate the primary registry");
}
const originalIds = new Set(original.locations.map(location => location.marketId));
const originalIdentities = new Set(original.locations.map(location => JSON.stringify([location.state, location.district, location.canonicalMarketName])));
for (const { location } of supplementalLocations.entries) {
  if (originalIds.has(location.marketId) || originalIdentities.has(JSON.stringify([location.state, location.district, location.canonicalMarketName]))) {
    throw new Error(`Supplemental location duplicates primary market ${location.marketId}`);
  }
}

export const LOCATION_GENERATED_AT = supplementalLocations.generatedAt;
