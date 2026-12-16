import type { RouteResult } from "./route.ts";

export type SellerCostDetailsData = Pick<
  RouteResult,
  "costLines" | "totalSellerBorneCostPaise" | "unresolvedSellerChargeTypes" | "warnings"
> & Partial<Pick<RouteResult, "destination" | "commodity" | "quantity" | "grossSaleValuePaise" | "netRealizationPaise">>;

/** Historical route warnings embedded a Lasalgaon template for other markets.
 * Display unresolved types separately, without asserting that a search occurred. */
export function displayableSellerCostWarnings(warnings: readonly string[]): string[] {
  return warnings
    .filter(warning => !warning.startsWith("Unresolved seller charge:") && !warning.startsWith("Buyer market fee is an estimate"))
    .map(warning => warning.startsWith("Buyer commission is estimated")
      ? "Commission payer is uncertain: the cited schedule describes a seller charge, but it is not included in this estimate. Confirm the actual payer and rate with the market."
      : warning);
}

export function safeSourceUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try { const url = new URL(value); return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password; } catch { return false; }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Read only matching, arithmetically consistent route details from the current artifact. */
export function sellerCostDetailsFromArtifact(
  artifact: unknown,
  marketId: string | null,
  expectedTotal: number | null,
): SellerCostDetailsData | null {
  if (!marketId || expectedTotal === null || !record(artifact) || !Array.isArray(artifact.rankedCandidates)) return null;
  for (const candidate of artifact.rankedCandidates) {
    if (!record(candidate) || !record(candidate.route)) continue;
    const route = candidate.route;
    if (!record(route.destination) || route.destination.id !== marketId || route.totalSellerBorneCostPaise !== expectedTotal) continue;
    if (!Array.isArray(route.costLines) || !Array.isArray(route.warnings) || !route.warnings.every((v: unknown) => typeof v === "string") || !Array.isArray(route.unresolvedSellerChargeTypes) || !route.unresolvedSellerChargeTypes.every((v: unknown) => typeof v === "string")) return null;
    if (!route.costLines.every((line: unknown) => record(line) && typeof line.deductedFromSellerNet === "boolean" && Number.isSafeInteger(line.amountPaise) && (line.amountPaise as number) >= 0 && [line.label, line.assumptionId, line.category, line.basis, line.source, line.evidenceKind].every(v => typeof v === "string") && (line.sourceUrl === undefined || safeSourceUrl(line.sourceUrl)) && (line.sourceTitle === undefined || typeof line.sourceTitle === "string"))) return null;
    const total = route.costLines.filter((line: { deductedFromSellerNet: boolean }) => line.deductedFromSellerNet).reduce((sum: number, line: { amountPaise: number }) => sum + line.amountPaise, 0);
    if (!Number.isSafeInteger(total) || total !== expectedTotal) return null;
    return route as SellerCostDetailsData;
  }
  return null;
}
