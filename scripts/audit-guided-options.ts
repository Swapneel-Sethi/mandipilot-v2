import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createMarketRepository, bundledMarketRepository } from "../lib/market/repository.ts";
import { maharashtraRepository } from "../lib/market/maharashtra.ts";
import { withEconomicsContext } from "../lib/economics/context.ts";
import { guidedCompare, guidedOptions } from "../lib/guided/compare.ts";

// Optional path allows auditing a captured snapshot; repository creation checks
// the schema, references and canonical hash before any test is run.
const repository = maharashtraRepository(process.argv[2]
  ? createMarketRepository(JSON.parse(readFileSync(process.argv[2], "utf8")))
  : bundledMarketRepository);
await withEconomicsContext(repository, async () => {
  const options = guidedOptions();
  const errors: string[] = [];
  let successful = 0;
  for (const commodity of options.commodities) {
    for (const origin of options.origins) {
      for (const quantityQuintals of ["0.01", "10", "1000000"]) {
        try {
          const result = await guidedCompare({ commodityId: commodity.id, originId: origin.id, quantityQuintals, snapshotSha256: options.snapshotSha256 });
          assert.ok(result.artifact.rankedCandidates.length >= 2);
          assert.ok(result.artifact.rankedCandidates.every(candidate => candidate.route.price.date === result.selection.date && candidate.route.price.grade === result.selection.grade));
          assert.equal(result.expanded.length, result.artifact.rankedCandidates.length);
          for (const estimate of result.expanded) {
            const route = result.artifact.rankedCandidates.find(candidate => candidate.route.destination.id === estimate.destinationMarketId)!.route;
            assert.equal(estimate.items.length, 12);
            for (const id of ["commission", "market_fee", "brokerage"]) {
              const line = estimate.items.find(item => item.id === id);
              assert.equal(line?.treatment, "not_deducted");
              assert.equal(line?.amountPaise, 0);
            }
            assert.equal(estimate.totalSellerCostsPaise, estimate.items.reduce((sum, item) => sum + item.amountPaise, 0));
            assert.equal(estimate.planningNetPaise, route.grossSaleValuePaise - estimate.totalSellerCostsPaise);
          }
          for (let i = 1; i < result.expanded.length; i++) assert.ok(result.expanded[i - 1].planningNetPaise >= result.expanded[i].planningNetPaise);
          successful++;
        } catch (error) {
          errors.push(`${commodity.label} / ${origin.district} / ${quantityQuintals}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
  }
  console.log(JSON.stringify({ snapshot: options.snapshotSha256, commodities: options.commodities.length, origins: options.origins.length, successful, failed: errors.length, errors: errors.slice(0, 30) }));
  if (errors.length) process.exitCode = 1;
});
