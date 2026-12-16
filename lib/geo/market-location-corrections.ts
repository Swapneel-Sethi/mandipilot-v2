import { createHash } from "node:crypto";
import { z } from "zod";
import correctionsJson from "../../data/market-location-corrections.json" with { type: "json" };
import historyJson from "../../data/market-location-correction-history.json" with { type: "json" };
import primaryJson from "../../data/market-locations.json" with { type: "json" };
import { MarketLocationSchema, parseMarketLocationRegistry, supportedLocationGeneration } from "./market-locations.ts";
import { LOCATION_GENERATED_AT } from "./supplemental-market-locations.ts";

const schema = z.strictObject({
  schemaVersion: z.literal("1.0.0"),
  generatedAt: z.iso.datetime({ offset: true }),
  corrections: z.array(z.strictObject({
    registeredAt: z.iso.datetime({ offset: true }),
    previousSha256: z.hash("sha256"),
    correctedSha256: z.hash("sha256"),
    location: MarketLocationSchema,
  })),
});
const corrections = schema.parse(correctionsJson);
const history = z.strictObject({ generations: z.array(z.strictObject({
  generatedAt: z.iso.datetime({ offset: true }), marketId: z.string().min(1), sha256: z.hash("sha256"),
})) }).parse(historyJson);
const original = parseMarketLocationRegistry(primaryJson);
const originals = new Map(original.locations.map(location => [location.marketId, location]));
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
if (Date.parse(corrections.generatedAt) > Date.parse(LOCATION_GENERATED_AT)) throw new Error("Corrections exceed location generation");
const byId = new Map<string, (typeof corrections.corrections)[number]>();
for (const correction of corrections.corrections) {
  const { location, registeredAt } = correction;
  const previous = originals.get(location.marketId);
  const pinned = history.generations.filter(entry => entry.marketId === location.marketId);
  if (!previous || byId.has(location.marketId) || pinned.length !== 1 ||
      pinned[0].generatedAt !== registeredAt || pinned[0].sha256 !== correction.correctedSha256 ||
      !supportedLocationGeneration(registeredAt, LOCATION_GENERATED_AT) ||
      previous.canonicalMarketName !== location.canonicalMarketName || previous.district !== location.district || previous.state !== location.state ||
      digest(previous) !== correction.previousSha256 || digest(location) !== correction.correctedSha256 ||
      Date.parse(location.capturedAt) > Date.parse(registeredAt) || Date.parse(registeredAt) > Date.parse(corrections.generatedAt)) {
    throw new Error(`Invalid location correction for ${location.marketId}`);
  }
  byId.set(location.marketId, correction);
}
if (history.generations.length !== byId.size) throw new Error("Stale location correction history");

/** Select only a reviewed correction available in the claimed generation. */
export function correctedMarketLocation(location: z.infer<typeof MarketLocationSchema>, generation: string) {
  const correction = byId.get(location.marketId);
  return correction && Date.parse(generation) >= Date.parse(correction.registeredAt) ? correction.location : location;
}
