import marketSnapshotJson from "../../data/market-snapshot.json" with {
  type: "json",
};
import { MarketSnapshotSchema } from "./snapshot-schema.ts";
import { marketCharges } from "./market-charges.ts";
import {
  commodityGroupsMatch,
  getCommodityGroups,
} from "./market-charges.ts";
import {
  assumptionRegistry,
  getAssumption,
  type EconomicAssumption,
  type AssumptionScopeType,
} from "../economics/assumptions.ts";
import marketEconomicsJson from "../../data/market-economics.json" with {
  type: "json",
};

export const MARKET_CHARGE_RESOLUTION_VERSION = "1.0.0";

export type ChargeSource =
  | "market_schedule"
  | "statewide_rule"
  | "statewide_guidance"
  | "official_benchmark"
  | "model_assumption"
  | "unresolved";

export interface ResolvedAssumption {
  assumption: EconomicAssumption;
  source: ChargeSource;
  scope: AssumptionScopeType;
  sourceUrl?: string;
  sourceTitle?: string;
  appliesTo?: string;
  override?: import("./market-charges").MarketCharge;
  unresolved?: boolean;
}

export interface RouteProvenance {
  observationSource: string;
  observationSourceId: string;
  observationDate: string;
  sourceHash: string;
  freightSource: string;
  freightSourceId?: string;
  freightSourceUrl?: string;
  freightAppliedValue?: number;
  freightRegistryValue?: number;
  assumptionRegistryVersion: string;
  snapshotId?: string;
  snapshotSha256?: string;
  snapshotCapturedAt?: string;
}

export interface ChargeResolutionResult {
  resolved: boolean;
  reason?: string;
  assumption?: EconomicAssumption;
  source?: ChargeSource;
  scope?: AssumptionScopeType;
  sourceUrl?: string;
  sourceTitle?: string;
  appliesTo?: string;
  override?: import("./market-charges").MarketCharge;
  unresolved?: boolean;
}

type MarketEconomicsRecord = {
  marketId: string;
  coverageStatus: string;
  unresolvedChargeTypes: string[];
};

type MarketEconomicsData = {
  markets: MarketEconomicsRecord[];
};

const marketEconomics = marketEconomicsJson as MarketEconomicsData;

const marketEconomicsById = new Map(
  marketEconomics.markets.map((r) => [r.marketId, r]),
);

/**
 * Get the unresolved charge types for a market from the economics registry.
 */
function getUnresolvedChargeTypes(
  marketId: string | undefined,
): string[] {
  if (marketId === undefined) return [];
  const record = marketEconomicsById.get(marketId);
  if (record === undefined) return [];
  return record.unresolvedChargeTypes ?? [];
}

/**
 * Check whether a charge type is unresolved for a given market.
 */
function isChargeUnresolved(
  marketId: string | undefined,
  assumptionId: string,
): boolean {
  const unresolved = getUnresolvedChargeTypes(marketId);
  return unresolved.includes(assumptionId);
}

/**
 * Resolve an economic assumption for a given market and commodity.
 *
 * Resolution priority:
 *   1. Market-specific override (from market-charges.json)
 *   2. Statewide statutory rule (from assumption registry with scopeType statewide_statutory)
 *   3. Statewide guidance (from assumption registry with scopeType statewide_guidance)
 *   4. Official benchmark (from assumption registry with scopeType official_benchmark)
 *   5. Model assumption (from assumption registry with scopeType model_assumption)
 *   6. Unresolved - no applicable data
 *
 * Market-specific assumptions (scopeType: market_specific) are NOT applied
 * to markets other than their source market. If no market-specific override
 * exists for the given market, the assumption is unresolved.
 */
export function resolveAssumption(
  assumptionId: string,
  marketId?: string,
  commodityId?: string,
): ResolvedAssumption {
  const global = getAssumption(assumptionId);
  const scope = global.scopeType;

  // Step 1: Check for market-specific override (from market-charges.json)
  for (const schedule of marketCharges.charges) {
    if (schedule.marketId !== marketId) continue;

    // Exact commodityId match takes priority
    if (
      schedule.commodityId !== null &&
      schedule.commodityId !== undefined &&
      schedule.commodityId !== commodityId
    ) {
      continue;
    }

    // Commodity group applicability: no wildcard schedules.
    const commodityGroups = getCommodityGroups(commodityId);
    if (!commodityGroupsMatch(schedule.commodityGroups, commodityGroups)) {
      continue;
    }

    const override = schedule.charges.find((c) => c.assumptionId === assumptionId);
    if (override) {
      // Charge-level commodity group also restricts applicability
      if (!commodityGroupsMatch(override.commodityGroups, commodityGroups)) {
        continue;
      }
      return {
        assumption: {
          ...global,
          value: override.value,
          unit: override.unit,
          basis: override.basis ?? global.basis,
          evidenceKind: override.evidenceKind,
          sourceUrl: override.sourceUrl,
          sourceTitle: override.sourceTitle,
          sourceNote: override.appliesTo,
          appliesTo: override.appliesTo,
        },
        source: "market_schedule",
        scope,
        sourceUrl: override.sourceUrl,
        sourceTitle: override.sourceTitle,
        appliesTo: override.appliesTo,
        override,
      };
    }
  }

  // Step 2: Statewide statutory rule - exact rate unresolved without market override
  if (scope === "statewide_statutory") {
    // The statutory framework applies (buyer pays, within range), but the
    // exact rate is unknown without a market-specific override.
    return {
      assumption: global,
      source: "unresolved",
      scope,
      sourceUrl: global.sourceUrl,
      sourceTitle: global.sourceTitle,
      appliesTo: global.appliesTo,
      unresolved: true,
    };
  }

  // Step 3: Statewide guidance - published rate may be applied statewide
  if (scope === "statewide_guidance") {
    return {
      assumption: global,
      source: "statewide_guidance",
      scope,
      sourceUrl: global.sourceUrl,
      sourceTitle: global.sourceTitle,
      appliesTo: global.appliesTo,
    };
  }

  // Step 4: Official benchmark
  if (scope === "official_benchmark") {
    return {
      assumption: global,
      source: "official_benchmark",
      scope,
      sourceUrl: global.sourceUrl,
      sourceTitle: global.sourceTitle,
      appliesTo: global.appliesTo,
    };
  }

  // Step 5: Model assumption
  if (scope === "model_assumption") {
    return {
      assumption: global,
      source: "model_assumption",
      scope,
      sourceUrl: global.sourceUrl,
      sourceTitle: global.sourceTitle,
      appliesTo: global.appliesTo,
    };
  }

  // Step 6: market_specific assumptions without a market override are unresolved
  // Also check if this charge is explicitly marked unresolved for the market
  if (isChargeUnresolved(marketId, assumptionId)) {
    return {
      assumption: global,
      source: "unresolved",
      scope,
      sourceUrl: global.sourceUrl,
      sourceTitle: global.sourceTitle,
      appliesTo: global.appliesTo,
      unresolved: true,
    };
  }

  // Any remaining market_specific assumption without a market override is unresolved
  if (scope === "market_specific") {
    return {
      assumption: global,
      source: "unresolved",
      scope,
      sourceUrl: global.sourceUrl,
      sourceTitle: global.sourceTitle,
      appliesTo: global.appliesTo,
      unresolved: true,
    };
  }

  return {
    assumption: global,
    source: "unresolved",
    scope,
    sourceUrl: global.sourceUrl,
    sourceTitle: global.sourceTitle,
    appliesTo: global.appliesTo,
    unresolved: true,
  };
}

/**
 * Resolve all assumptions needed for a route calculation.
 * Returns a map of assumptionId -> resolved result.
 */
export function resolveAssumptionsForRoute(
  assumptionIds: string[],
  marketId?: string,
  commodityId?: string,
): Map<string, ResolvedAssumption> {
  const resolved = new Map<string, ResolvedAssumption>();
  for (const id of assumptionIds) {
    resolved.set(id, resolveAssumption(id, marketId, commodityId));
  }
  return resolved;
}

/**
 * Build provenance metadata for a route result.
 */
export function buildRouteProvenance(
  snapshot: typeof marketSnapshotJson,
  source: import("../market/snapshot-schema").SourceRef,
  routeDistanceSource: string,
  routeDistanceSourceId?: string,
  routeDistanceSourceUrl?: string,
  freightAppliedValue?: number,
  freightRegistryValue?: number,
): RouteProvenance {
  return {
    observationSource: source.url,
    observationSourceId: source.id,
    observationDate: snapshot.metadata.capturedAt,
    sourceHash: source.hash,
    freightSource: routeDistanceSource,
    freightSourceId: routeDistanceSourceId,
    freightSourceUrl: routeDistanceSourceUrl,
    freightAppliedValue: freightAppliedValue,
    freightRegistryValue: freightRegistryValue,
    assumptionRegistryVersion: assumptionRegistry.registryVersion,
    snapshotId: undefined,
    snapshotSha256: snapshot.metadata.sha256,
    snapshotCapturedAt: snapshot.metadata.capturedAt,
  };
}
