/** An isolated what-if, never a change to the verified route or recommendation. */
export function indicativeSellerOverlay(
  baselineNetPaise: number,
  unresolvedSellerChargeTypes: readonly string[],
  estimates: readonly { chargeType: string; payer: "seller" | "buyer" | "unknown"; approximateAmountPaise: number }[],
): { totalPaise: number; netPaise: number; remaining: string[] } | null {
  if (!Number.isSafeInteger(baselineNetPaise) || baselineNetPaise < 0) return null;
  const unresolved = new Set(unresolvedSellerChargeTypes);
  const applied = new Set<string>();
  let totalPaise = 0;
  for (const estimate of estimates) {
    const chargeType = estimate.chargeType === "loading" ? "hamali" : estimate.chargeType;
    if (estimate.payer !== "seller" || !unresolved.has(chargeType) || applied.has(chargeType) ||
        !Number.isSafeInteger(estimate.approximateAmountPaise) || estimate.approximateAmountPaise < 0) continue;
    totalPaise += estimate.approximateAmountPaise;
    if (!Number.isSafeInteger(totalPaise) || totalPaise > baselineNetPaise) return null;
    applied.add(chargeType);
  }
  if (applied.size === 0) return null;
  return { totalPaise, netPaise: baselineNetPaise - totalPaise, remaining: [...unresolved].filter(item => !applied.has(item)) };
}
