import marketSnapshotJson from "../../data/market-snapshot.json" with {
  type: "json",
};
import { MarketSnapshotSchema } from "./snapshot-schema.ts";
import { marketCharges } from "./market-charges.ts";
import {
  assumptionRegistry,
  getAssumption,
  type EconomicAssumption,
} from "../economics/assumptions.ts";

export const MARKET_CHARGE_RESOLUTION_VERSION = "1.0.0";

export type ChargeSource =
  | "market_schedule"
  | "statewide_rule"
  | "official_benchmark"
  | "model_assumption"
  | "unresolved";

export interface ResolvedAssumption {
  assumption: EconomicAssumption;
  source: ChargeSource;
  sourceUrl?: string;
  sourceTitle?: string;
  appliesTo?: string;
  override?: import("./market-charges").MarketCharge;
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
  sourceUrl?: string;
  sourceTitle?: string;
  appliesTo?: string;
  override?: import("./market-charges").MarketCharge;
}

/**
 * Resolve an economic assumption for a given market and commodity.
 *
 * Resolution priority:
 *   1. Market-specific override (from market-charges.json)
 *   2. Commodity-specific override (from market-charges.json)
 *   3. Global assumption registry (assumptions.json)
 *   4. Unresolved - no data available
 *
 * Returns the resolved assumption plus provenance information about where
 * each value came from.
 */
export function resolveAssumption(
  assumptionId: string,
  marketId?: string,
  commodityId?: string,
): ResolvedAssumption {
  const overrides = marketCharges.charges;

  // Step 1: Check for market-specific override with commodity match
  for (const schedule of marketCharges.charges) {
    if (schedule.marketId !== marketId) continue;
    if (
      schedule.commodityId !== null &&
      schedule.commodityId !== undefined &&
      schedule.commodityId !== commodityId
    ) {
      continue;
    }

    const override = schedule.charges.find((c) => c.assumptionId === assumptionId);
    if (override) {
      const global = getAssumption(assumptionId);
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
        sourceUrl: override.sourceUrl,
        sourceTitle: override.sourceTitle,
        appliesTo: override.appliesTo,
        override,
      };
    }
  }

  // Step 2: Check for commodity-only override (marketId undefined or null)
  for (const schedule of marketCharges.charges) {
    if (schedule.marketId !== undefined && schedule.marketId !== null) continue;
    if (
      schedule.commodityId !== null &&
      schedule.commodityId !== undefined &&
      schedule.commodityId !== commodityId
    ) {
      continue;
    }

    const override = schedule.charges.find((c) => c.assumptionId === assumptionId);
    if (override) {
      const global = getAssumption(assumptionId);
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
        source: "statewide_rule",
        sourceUrl: override.sourceUrl,
        sourceTitle: override.sourceTitle,
        appliesTo: override.appliesTo,
        override,
      };
    }
  }

  // Step 3: Fall back to global assumption registry
  const global = getAssumption(assumptionId);
  return {
    assumption: global,
    source: "official_benchmark",
    sourceUrl: global.sourceUrl,
    sourceTitle: global.sourceTitle,
    appliesTo: global.appliesTo,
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