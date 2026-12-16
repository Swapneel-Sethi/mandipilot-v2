import { economicsContext } from "../../lib/economics/context.ts";
import { compareRouteDestinations } from "../../lib/economics/compare.ts";
import type { ComparisonResult } from "../../lib/economics/compare.ts";
import { calculateRouteEconomics } from "../../lib/economics/route.ts";
import type { SellerCostDetailsData } from "../../lib/economics/seller-cost-details.ts";

/**
 * Server-side Overview data loader.
 *
 * Every value comes from the validated market repository. No value is
 * synthesised, averaged, interpolated, or fabricated, and no grade is ever
 * merged into another. The functions return plain serialisable objects so the
 * presentational components never touch the repository or the filesystem.
 */

/** Initial Overview commodity: the validated golden-demo context. */
export const OVERVIEW_DEFAULT_COMMODITY_ID = "cmd-onion-red-4d86651905";

/** Rows rendered in the compact Overview list, with the remainder counted. */
export const OVERVIEW_SPREAD_ROW_LIMIT = 12;

export type OverviewKpis = {
  priceObservations: number;
  marketsCovered: number;
  commoditiesCovered: number;
  observedGrades: number;
  latestObservationDate: string | null;
};

export type OverviewKpiResult =
  | { status: "available"; kpis: OverviewKpis }
  | { status: "unavailable"; reason: string };

export type OverviewPriceRow = {
  observationId: string;
  marketId: string;
  marketName: string;
  district: string;
  state: string;
  commodityId: string;
  commodityName: string;
  commodityVariety: string | null;
  date: string;
  grade: string;
  minPaisePerQtl: number;
  maxPaisePerQtl: number;
  modalPaisePerQtl: number;
  sourceId: string;
};

export type OverviewPriceSummary = {
  observationCount: number;
  marketCount: number;
  gradeCount: number;
  minModalPaisePerQtl: number | null;
  maxModalPaisePerQtl: number | null;
  /** Defined as max observed modal minus min observed modal, across all rows. */
  spreadPaisePerQtl: number | null;
  minObservedPaisePerQtl: number | null;
  maxObservedPaisePerQtl: number | null;
};

export type OverviewPriceSpread = {
  status: "available" | "empty" | "unavailable";
  reason: string | null;
  rows: OverviewPriceRow[];
  rowsReturned: number;
  rowsTotal: number;
  summary: OverviewPriceSummary;
  /** Markets exposing more than one grade for this commodity and date. */
  ambiguousMarketIds: string[];
  ambiguousGradesByMarket: Record<string, string[]>;
};

const EMPTY_SUMMARY: OverviewPriceSummary = {
  observationCount: 0,
  marketCount: 0,
  gradeCount: 0,
  minModalPaisePerQtl: null,
  maxModalPaisePerQtl: null,
  spreadPaisePerQtl: null,
  minObservedPaisePerQtl: null,
  maxObservedPaisePerQtl: null,
};

function compareText(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

/**
 * Snapshot-wide metrics. Every count is derived from the validated repository,
 * so it reconciles with `metadata` rather than duplicating it.
 */
export function loadOverviewKpis(): OverviewKpiResult {
  const marketRepository = economicsContext().repository;
  try {
    const metadata = marketRepository.getSnapshotMetadata();
    const observations = marketRepository.getPriceObservations();

    const markets = new Set<string>();
    const commodities = new Set<string>();
    const grades = new Set<string>();
    let latestObservationDate: string | null = null;

    for (const observation of observations) {
      markets.add(observation.marketId);
      commodities.add(observation.commodityId);
      grades.add(observation.grade);
      if (
        latestObservationDate === null ||
        observation.date > latestObservationDate
      ) {
        latestObservationDate = observation.date;
      }
    }

    return {
      status: "available",
      kpis: {
        // Declared metadata stays authoritative for the headline counts.
        priceObservations: metadata.rowCount,
        marketsCovered: metadata.marketCount,
        commoditiesCovered: metadata.commodityCount,
        observedGrades: grades.size,
        latestObservationDate,
      },
    };
  } catch (error) {
    return {
      status: "unavailable",
      reason: `Validated snapshot could not be read: ${String(error)}`,
    };
  }
}

/**
 * Observed price spread for one commodity.
 *
 * Rows are one observation per market and grade, so multi-grade markets stay
 * separate and are reported as ambiguous instead of being merged or averaged.
 */
export function loadOverviewPriceSpread(
  commodityId: string,
): OverviewPriceSpread {
  const marketRepository = economicsContext().repository;
  let observations;
  try {
    observations = marketRepository.getPriceObservations({ commodityId });
  } catch (error) {
    return {
      status: "unavailable",
      reason: `Validated snapshot could not be read: ${String(error)}`,
      rows: [],
      rowsReturned: 0,
      rowsTotal: 0,
      summary: EMPTY_SUMMARY,
      ambiguousMarketIds: [],
      ambiguousGradesByMarket: {},
    };
  }

  if (observations.length === 0) {
    return {
      status: "empty",
      reason: "No validated observation available",
      rows: [],
      rowsReturned: 0,
      rowsTotal: 0,
      summary: EMPTY_SUMMARY,
      ambiguousMarketIds: [],
      ambiguousGradesByMarket: {},
    };
  }

  const rows: OverviewPriceRow[] = observations.map((observation) => ({
    observationId: observation.id,
    marketId: observation.marketId,
    marketName: observation.market.name,
    district: observation.market.district,
    state: observation.market.state,
    commodityId: observation.commodityId,
    commodityName: observation.commodity.name,
    commodityVariety: observation.commodity.variety ?? null,
    date: observation.date,
    grade: observation.grade,
    minPaisePerQtl: observation.minPaisePerQtl,
    maxPaisePerQtl: observation.maxPaisePerQtl,
    modalPaisePerQtl: observation.modalPaisePerQtl,
    sourceId: observation.sourceId,
  }));

  // Deterministic order: descending observed modal price, then stable identity.
  rows.sort(
    (left, right) =>
      right.modalPaisePerQtl - left.modalPaisePerQtl ||
      compareText(left.marketName, right.marketName) ||
      compareText(left.grade, right.grade) ||
      compareText(left.observationId, right.observationId),
  );

  const gradesByMarket = new Map<string, Set<string>>();
  for (const row of rows) {
    if (!gradesByMarket.has(row.marketId)) {
      gradesByMarket.set(row.marketId, new Set());
    }
    gradesByMarket.get(row.marketId)?.add(row.grade);
  }

  const ambiguousMarketIds = [...gradesByMarket.entries()]
    .filter(([, grades]) => grades.size > 1)
    .map(([marketId]) => marketId)
    .sort(compareText);

  const ambiguousGradesByMarket: Record<string, string[]> = {};
  for (const marketId of ambiguousMarketIds) {
    ambiguousGradesByMarket[marketId] = [
      ...(gradesByMarket.get(marketId) ?? []),
    ].sort(compareText);
  }

  // Reduced with a loop so a commodity with many observations cannot hit the
  // spread-argument limit.
  let minModalPaisePerQtl = Number.POSITIVE_INFINITY;
  let maxModalPaisePerQtl = Number.NEGATIVE_INFINITY;
  let minObservedPaisePerQtl = Number.POSITIVE_INFINITY;
  let maxObservedPaisePerQtl = Number.NEGATIVE_INFINITY;

  for (const row of rows) {
    if (row.modalPaisePerQtl < minModalPaisePerQtl) {
      minModalPaisePerQtl = row.modalPaisePerQtl;
    }
    if (row.modalPaisePerQtl > maxModalPaisePerQtl) {
      maxModalPaisePerQtl = row.modalPaisePerQtl;
    }
    if (row.minPaisePerQtl < minObservedPaisePerQtl) {
      minObservedPaisePerQtl = row.minPaisePerQtl;
    }
    if (row.maxPaisePerQtl > maxObservedPaisePerQtl) {
      maxObservedPaisePerQtl = row.maxPaisePerQtl;
    }
  }

  return {
    status: "available",
    reason: null,
    rows: rows.slice(0, OVERVIEW_SPREAD_ROW_LIMIT),
    rowsReturned: Math.min(rows.length, OVERVIEW_SPREAD_ROW_LIMIT),
    rowsTotal: rows.length,
    summary: {
      observationCount: rows.length,
      marketCount: gradesByMarket.size,
      gradeCount: new Set(rows.map((row) => row.grade)).size,
      minModalPaisePerQtl,
      maxModalPaisePerQtl,
      // spread = max observed modal - min observed modal
      spreadPaisePerQtl: maxModalPaisePerQtl - minModalPaisePerQtl,
      minObservedPaisePerQtl,
      maxObservedPaisePerQtl,
    },
    ambiguousMarketIds,
    ambiguousGradesByMarket,
  };
}

// ---------------------------------------------------------------------------
// Route opportunity data
// ---------------------------------------------------------------------------

/** Origin of the default Overview opportunity context. */
export const OVERVIEW_DEFAULT_ORIGIN_ID = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";

/** Quantity of the default Overview opportunity context, in kilograms. */
export const OVERVIEW_DEFAULT_QUANTITY_KG = 10_000;

/** Price field of the default Overview opportunity context. */
export const OVERVIEW_DEFAULT_PRICE_FIELD = "modal";

/** Grade of the default Overview opportunity context. */
export const OVERVIEW_DEFAULT_GRADE = "Local";

/** Destinations compared in the compact Overview table. */
export const OVERVIEW_OPPORTUNITY_DESTINATION_LIMIT = 4;

export const OVERVIEW_OBJECTIVE = "maximize_seller_net_realization" as const;

export type OverviewOpportunityContext = {
  originMarketId: string;
  originMarketName: string;
  originDistrict: string;
  commodityId: string;
  commodityName: string;
  commodityVariety: string | null;
  quantityKg: number;
  priceField: "modal" | "min" | "max";
  grade: string;
  objective: typeof OVERVIEW_OBJECTIVE;
};

export type OverviewOpportunityRow = {
  rank: number;
  destinationMarketId: string;
  destinationMarketName: string;
  district: string;
  state: string;
  /** Observed from the snapshot. */
  observationId: string;
  observationDate: string;
  grade: string;
  priceField: "modal" | "min" | "max";
  pricePaisePerQtl: number;
  sourceId: string;
  /** Derived by the route engine. */
  distanceMetres: number;
  distanceEstimated: boolean;
  sellerBorneCostPaise: number;
  sellerCostDetails: SellerCostDetailsData;
  buyerBorneCostPaise: number;
  netRealizationPaise: number;
  netPerKgPaise: number;
  evidenceLevel: "high" | "medium" | "low";
  evidenceReasonCodes: string[];
  assumptionAppliesTo: Array<{ id: string; appliesTo: string }>;
};

export type OverviewOpportunities = {
  status: "available" | "empty" | "unavailable";
  reason: string | null;
  context: OverviewOpportunityContext;
  rows: OverviewOpportunityRow[];
  recommendedRank: number;
  selectionBasis: "highest_net_realization" | "tie_breaker" | null;
  verificationPassed: boolean;
  verificationFailedCheckIds: string[];
  candidateCountConsidered: number;
  /** Eligible destinations found before the nearest-few cap was applied. */
  candidatePoolSize: number;
};

const UNAVAILABLE_OPPORTUNITIES = (
  reason: string,
  context: OverviewOpportunityContext,
): OverviewOpportunities => ({
  status: "unavailable",
  reason,
  context,
  rows: [],
  recommendedRank: 0,
  selectionBasis: null,
  verificationPassed: false,
  verificationFailedCheckIds: [],
  candidateCountConsidered: 0,
  candidatePoolSize: 0,
});

function buildContext(
  originMarketId: string,
  commodityId: string,
  quantityKg: number,
  priceField: "modal" | "min" | "max",
  grade: string,
): OverviewOpportunityContext | null {
  const marketRepository = economicsContext().repository;
  let origin;
  let commodity;
  try {
    origin = marketRepository.getMarketById(originMarketId);
    commodity = marketRepository.getCommodityById(commodityId);
  } catch {
    // An unresolvable reference is reported, never fabricated.
    return null;
  }

  return {
    originMarketId,
    originMarketName: origin.name,
    originDistrict: origin.district,
    commodityId,
    commodityName: commodity.name,
    commodityVariety: commodity.variety ?? null,
    quantityKg,
    priceField,
    grade,
    objective: OVERVIEW_OBJECTIVE,
  };
}

/** Select by distance and market identity, never by coordinate uniqueness. */
export function selectNearestOpportunityMarkets(
  candidates: ReadonlyArray<{ marketId: string; distanceMetres: number }>,
): string[] {
  return [...candidates]
    .sort((left, right) => left.distanceMetres - right.distanceMetres || left.marketId.localeCompare(right.marketId))
    .slice(0, OVERVIEW_OPPORTUNITY_DESTINATION_LIMIT)
    .map(candidate => candidate.marketId);
}

/**
 * Ranked route opportunities for the Overview.
 *
 * Destination selection is structural, never a hand-picked list: only markets
 * in the origin's district that have a validated coordinate record and a
 * current observation resolvable by the route engine are considered. Distinct
 * market identities remain separate even when coordinates coincide, and the
 * nearest few are compared. Rank order,
 * economics, and evidence grade all come from the existing comparison engine;
 * nothing is recomputed here.
 */
export async function loadOverviewOpportunities(
  originMarketId?: string,
  commodityId?: string,
  quantityKg: number = OVERVIEW_DEFAULT_QUANTITY_KG,
  priceField: "modal" | "min" | "max" = OVERVIEW_DEFAULT_PRICE_FIELD,
  grade: string = OVERVIEW_DEFAULT_GRADE,
): Promise<OverviewOpportunities> {
  const active = economicsContext();
  const marketRepository = active.repository;
  // Defaults refer to bundled canonical entities; refreshed feeds can assign
  // different IDs. Only unique exact identity matches are eligible.
  const runtimeId = (index: Map<string, string>, canonical: string): string => {
    const matches = [...index].filter(([, id]) => id === canonical);
    return matches.length === 1 ? matches[0][0] : canonical;
  };
  originMarketId ??= runtimeId(active.scheduleMarketIds, OVERVIEW_DEFAULT_ORIGIN_ID);
  commodityId ??= runtimeId(active.scheduleCommodityIds, OVERVIEW_DEFAULT_COMMODITY_ID);
  const context = buildContext(
    originMarketId,
    commodityId,
    quantityKg,
    priceField,
    grade,
  );
  if (context === null) {
    return UNAVAILABLE_OPPORTUNITIES(
      "Requested market or commodity could not be resolved",
      {
        originMarketId,
        originMarketName: originMarketId,
        originDistrict: "Unknown",
        commodityId,
        commodityName: commodityId,
        commodityVariety: null,
        quantityKg,
        priceField,
        grade,
        objective: OVERVIEW_OBJECTIVE,
      },
    );
  }

  let observations;
  try {
    observations = marketRepository.getPriceObservations({ commodityId });
  } catch (error) {
    return UNAVAILABLE_OPPORTUNITIES(
      `Validated snapshot could not be read: ${String(error)}`,
      context,
    );
  }

  if (observations.length === 0) {
    return {
      ...UNAVAILABLE_OPPORTUNITIES(
        "No validated observation available",
        context,
      ),
      status: "empty",
    };
  }

  // Latest observation date in the snapshot, so the table is never stale.
  const latestDate = observations
    .map((observation) => observation.date)
    .sort()
    .at(-1);
  if (latestDate === undefined) {
    return UNAVAILABLE_OPPORTUNITIES(
      "Snapshot has no observation date",
      context,
    );
  }

  // Eligible destinations must sit in the origin district: that keeps the
  // comparison inside the documented golden-demo scope without naming markets.
  const originDistrict = marketRepository.getMarketById(originMarketId).district;
  const candidates: Array<{
    marketId: string;
    distanceMetres: number;
  }> = [];

  for (const observation of observations) {
    if (observation.date !== latestDate || observation.grade !== grade) {
      continue;
    }
    const market = marketRepository.getMarketById(observation.marketId);
    if (market.district !== originDistrict) {
      continue;
    }

    // A validated coordinate record and a resolvable route are both required.
    let distanceMetres: number;
    try {
      distanceMetres = (
        await calculateRouteEconomics({
          originMarketId,
          destinationMarketId: observation.marketId,
          commodityId,
          quantityKg,
          priceSelection: { field: priceField, grade },
        })
      ).distance.metres;
    } catch {
      continue;
    }

    if (!active.locationByMarketId.has(observation.marketId)) {
      continue;
    }

    // Market identity is the market id. Distinct markets are kept separate
    // even when they resolve to the same coordinates, because the snapshot
    // registry treats each as its own market with its own observation.
    candidates.push({
      marketId: observation.marketId,
      distanceMetres,
    });
  }

  if (candidates.length < 2) {
    return {
      ...UNAVAILABLE_OPPORTUNITIES(
        "No validated route opportunity available",
        context,
      ),
      status: "empty",
    };
  }

  // Nearest eligible markets, with ascending market id breaking ties. No
  // coordinate deduplication: colocated markets remain distinct observations.
  const selected = selectNearestOpportunityMarkets(candidates);

  if (selected.length < 2) {
    return {
      ...UNAVAILABLE_OPPORTUNITIES(
        "No validated route opportunity available",
        context,
      ),
      status: "empty",
    };
  }

  let comparison: ComparisonResult;
  try {
    comparison = await compareRouteDestinations({
      originMarketId,
      commodityId,
      quantityKg,
      destinationMarketIds: selected,
      priceSelection: { field: priceField, grade },
    });
  } catch (error) {
    // Ambiguous grade and unsupported inputs surface as their own state
    // rather than a fabricated table.
    return UNAVAILABLE_OPPORTUNITIES(
      `Route comparison could not be resolved: ${String(error)}`,
      context,
    );
  }

  if (!comparison.verification.passed) {
    return {
      ...UNAVAILABLE_OPPORTUNITIES(
        "Evidence verification did not pass",
        context,
      ),
      verificationFailedCheckIds: comparison.verification.failedCheckIds,
    };
  }

  const rows: OverviewOpportunityRow[] = comparison.candidates.map(
    (candidate) => ({
      rank: candidate.rank,
      destinationMarketId: candidate.route.destination.id,
      destinationMarketName: candidate.route.destination.name,
      district: candidate.route.destination.district,
      state: candidate.route.destination.state,
      observationId: candidate.route.price.observationId,
      observationDate: candidate.route.price.date,
      grade: candidate.route.price.grade,
      priceField: candidate.route.price.field,
      pricePaisePerQtl: candidate.route.price.paisePerQtl,
      sourceId: candidate.route.price.sourceId,
      distanceMetres: candidate.route.distance.metres,
      distanceEstimated:
        candidate.route.distance.method === "great_circle_fallback",
      sellerBorneCostPaise: candidate.route.totalSellerBorneCostPaise,
      sellerCostDetails: {
        costLines: candidate.route.costLines,
        totalSellerBorneCostPaise: candidate.route.totalSellerBorneCostPaise,
        unresolvedSellerChargeTypes: candidate.route.unresolvedSellerChargeTypes,
        warnings: candidate.route.warnings,
        destination: candidate.route.destination,
        commodity: candidate.route.commodity,
        quantity: candidate.route.quantity,
        grossSaleValuePaise: candidate.route.grossSaleValuePaise,
        netRealizationPaise: candidate.route.netRealizationPaise,
      },
      buyerBorneCostPaise: candidate.route.totalBuyerBorneCostPaise,
      netRealizationPaise: candidate.route.netRealizationPaise,
      netPerKgPaise: candidate.route.netPerKg.roundedPaise,
      evidenceLevel: candidate.evidence.level,
      evidenceReasonCodes: candidate.evidence.reasons.map(
        (reason) => reason.code,
      ),
      assumptionAppliesTo: candidate.route.assumptions.used
        .filter((used) => !candidate.route.costLines.some((line) => line.assumptionId === used.id && !line.deductedFromSellerNet))
        .map((used) => ({ id: used.id, appliesTo: used.appliesTo })),
    }),
  );

  return {
    status: "available",
    reason: null,
    context,
    rows,
    recommendedRank: 1,
    selectionBasis: comparison.recommendation.selectionBasis,
    verificationPassed: true,
    verificationFailedCheckIds: [],
    candidateCountConsidered: selected.length,
    candidatePoolSize: candidates.length,
  };
}
