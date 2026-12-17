import { readFileSync } from "node:fs";
import { createMarketRepository, bundledMarketRepository } from "../lib/market/repository.ts";
import { maharashtraRepository } from "../lib/market/maharashtra.ts";
import { withEconomicsContext } from "../lib/economics/context.ts";
import { guidedCompare, guidedOptions } from "../lib/guided/compare.ts";

// Enumerate the union actually selected by the guided comparison, not a
// hand-maintained list. An optional validated snapshot path allows repeating
// this inventory when the active snapshot changes.
const repository = maharashtraRepository(process.argv[2]
  ? createMarketRepository(JSON.parse(readFileSync(process.argv[2], "utf8")))
  : bundledMarketRepository);
await withEconomicsContext(repository, async () => {
  const options = guidedOptions();
  const markets = new Map<string, { id: string; name: string; district: string }>();
  const errors: string[] = [];
  for (const commodity of options.commodities) {
    for (const origin of options.origins) {
      try {
        const result = await guidedCompare({ commodityId: commodity.id, originId: origin.id, quantityQuintals: "1", snapshotSha256: options.snapshotSha256 });
        for (const { route } of result.artifact.rankedCandidates) {
          const { id, name, district } = route.destination;
          markets.set(id, { id, name, district });
        }
      } catch (error) {
        errors.push(`${commodity.label} / ${origin.district}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
  console.log(JSON.stringify({
    snapshotSha256: options.snapshotSha256,
    snapshotCapturedAt: options.snapshotCapturedAt,
    commodities: options.commodities.length,
    origins: options.origins.length,
    candidateMarketCount: markets.size,
    markets: [...markets.values()].sort((a, b) => a.district.localeCompare(b.district) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
    errors,
  }, null, 2));
  if (errors.length) process.exitCode = 1;
});
