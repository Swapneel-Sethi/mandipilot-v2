import { economicsContext } from "../economics/context.ts";
import { compareRouteDestinations, verifyDecisionEvidence } from "../economics/compare.ts";
import { createDecisionArtifact, verifyDecisionArtifact } from "../decision/artifact.ts";
import { originLocationRegistry, resolveOriginLocation } from "../geo/origin.ts";
import { haversineMetres } from "../routing/haversine.ts";
import { expandedEstimate } from "./expanded-estimate.ts";
import type { RepositoryPriceObservation } from "../market/repository.ts";

/** District-only input is necessarily an approximation, never the farm's coordinates. */
export function guidedOrigins() {
  return originLocationRegistry.locations
    .filter(location => location.state.toLowerCase() === "maharashtra" &&
      (location.aliases.some(alias => alias.toLowerCase() === location.district.toLowerCase()) ||
        (location.district === "Amarawati" && location.label === "Amravati") ||
        (location.district === "Raigad" && location.label === "Alibag")))
    .map(location => ({ id: location.id, district: location.district, reference: location.label }))
    .sort((a, b) => a.district.localeCompare(b.district));
}

export function guidedOptions() {
  const context = economicsContext();
  return {
    commodities: context.repository.listCommodities().filter(commodity => comparablePriceGroups(commodity.id).length > 0).map(commodity => ({
      id: commodity.id,
      label: commodity.variety ? `${commodity.name} — ${commodity.variety}` : commodity.name,
    })).sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id)),
    origins: guidedOrigins(),
    source: {
      method: context.repository.getSourceMetadata().method,
      publisher: context.repository.getSourceMetadata().publisher,
      url: context.repository.getSourceMetadata().url,
    },
    snapshotCapturedAt: context.snapshot.metadata.capturedAt,
    snapshotSha256: context.snapshot.metadata.sha256,
  };
}

/** Exact conversion: at most two decimal places of a quintal, no floating-point rounding. */
export function quintalsToKg(value: string): number | null {
  const text = value.trim();
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(text)) return null;
  const [whole, decimal = ""] = text.split(".");
  const kg = Number(whole) * 100 + Number(decimal.padEnd(2, "0"));
  return Number.isSafeInteger(kg) && kg > 0 && kg <= 100_000_000 ? kg : null;
}

export class GuidedComparisonError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 422) { super(message); this.code = code; this.status = status; }
}

/** The shared eligibility rule used by both the dropdown and comparison. */
export function comparablePriceGroups(commodityId: string) {
  // Only compare the same commodity, observation date and grade. Exclude
  // ambiguous duplicate observations rather than guessing between them.
  const context = economicsContext();
  return groupComparableObservations(
    context.repository.getPriceObservations({ commodityId }),
    new Set(context.locationByMarketId.keys()),
  );
}

/** Ignore unmapped markets and require distinct, unambiguous same-day/grade observations. */
export function groupComparableObservations(
  rows: RepositoryPriceObservation[],
  mappedMarketIds: ReadonlySet<string>,
) {
  const observations = rows.filter(row => mappedMarketIds.has(row.marketId));
  const duplicates = new Map<string, number>();
  for (const row of observations) {
    const key = JSON.stringify([row.marketId, row.date, row.grade]);
    duplicates.set(key, (duplicates.get(key) ?? 0) + 1);
  }
  const groups = new Map<string, typeof observations>();
  for (const row of observations) {
    if (duplicates.get(JSON.stringify([row.marketId, row.date, row.grade])) !== 1) continue;
    const key = JSON.stringify([row.date, row.grade]);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return [...groups.values()].filter(group => new Set(group.map(row => row.marketId)).size >= 2);
}

export async function guidedCompare(input: { commodityId: string; originId: string; quantityQuintals: string; snapshotSha256?: string }) {
  const quantityKg = quintalsToKg(input.quantityQuintals);
  if (quantityKg === null) throw new GuidedComparisonError("INVALID_QUANTITY", "Enter a positive quantity in quintals with at most two decimal places (maximum 1,000,000).", 400);
  const context = economicsContext();
  if (input.snapshotSha256 !== undefined && input.snapshotSha256 !== context.snapshot.metadata.sha256) {
    throw new GuidedComparisonError("SNAPSHOT_CHANGED", "Market data has changed. Please select your commodity again using the updated list.", 409);
  }
  const originOption = guidedOrigins().find(option => option.id === input.originId);
  if (!originOption) throw new GuidedComparisonError("INVALID_ORIGIN", "Select an available origin district.", 400);
  if (!context.snapshot.commodities.some(commodity => commodity.id === input.commodityId)) {
    throw new GuidedComparisonError("INVALID_COMMODITY", "Select a commodity from the current list. If prices were refreshed, reload the page.", 400);
  }
  const resolved = resolveOriginLocation(originOption.reference);
  if (resolved.status !== "resolved" || resolved.origin.district !== originOption.district) {
    throw new GuidedComparisonError("ORIGIN_UNAVAILABLE", "The selected origin reference is unavailable; choose another district.");
  }

  const groupCandidates = comparablePriceGroups(input.commodityId);
  // Prefer district markets when possible, then widen to Maharashtra. Within
  // that scope select the latest comparable date and most available grade.
  const localGroups = groupCandidates.map(group => group.filter(row => row.market.district === originOption.district)).filter(group => group.length >= 2);
  const scope = localGroups.length ? "district" as const : "maharashtra" as const;
  const available = localGroups.length ? localGroups : groupCandidates;
  available.sort((a, b) => b[0].date.localeCompare(a[0].date) || b.length - a.length || a[0].grade.localeCompare(b[0].grade));
  const selected = available[0];
  if (!selected) throw new GuidedComparisonError("NO_COMPARABLE_MARKETS", "Not enough markets have matching prices, grade and mapped locations for this commodity in the current snapshot.");
  const marketIds = [...selected].sort((a, b) => {
    const first = context.locationByMarketId.get(a.marketId)!;
    const second = context.locationByMarketId.get(b.marketId)!;
    return haversineMetres(resolved.origin, first) - haversineMetres(resolved.origin, second) || a.marketId.localeCompare(b.marketId);
  }).slice(0, 4).map(row => row.marketId);
  const comparison = await compareRouteDestinations({ origin: resolved.origin, commodityId: input.commodityId, quantityKg, destinationMarketIds: marketIds, priceSelection: { field: "modal", date: selected[0].date, grade: selected[0].grade } });
  const verification = verifyDecisionEvidence(comparison);
  if (!verification.passed) throw new GuidedComparisonError("VERIFICATION_FAILED", "The comparison could not be verified. Please try again.", 500);
  const artifact = createDecisionArtifact({ comparison, createdAt: context.snapshot.metadata.capturedAt });
  if (!verifyDecisionArtifact(artifact).passed) throw new GuidedComparisonError("VERIFICATION_FAILED", "The decision could not be verified. Please try again.", 500);
  const expanded = artifact.rankedCandidates.map(candidate => ({
    destinationMarketId: candidate.route.destination.id,
    ...expandedEstimate(candidate.route, context.scheduleCommodityIds.get(candidate.route.commodity.id) ?? candidate.route.commodity.id),
  })).sort((a, b) => b.planningNetPaise - a.planningNetPaise || a.destinationMarketId.localeCompare(b.destinationMarketId));
  return { artifact, expanded, selection: { scope, candidatePoolSize: selected.length, grade: selected[0].grade, date: selected[0].date, district: originOption.district, originReference: resolved.origin.resolvedLabel } };
}
