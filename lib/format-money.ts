/**
 * Trusted display conversion for canonical integer paise values.
 *
 * The engine stores money as integer paise. No component may print a raw paise
 * integer where rupees are meant, so every monetary render goes through these
 * helpers.
 */
export function formatPaiseAsRupees(paise: number): string {
  return (paise / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatPaisePerKgAsRupees(paise: number): string {
  return (paise / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatCount(value: number): string {
  return value.toLocaleString("en-IN");
}

export function formatKilometres(metres: number): string {
  return (metres / 1_000).toLocaleString("en-IN", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}

/**
 * Parses a user-supplied rupee string into canonical integer paise.
 *
 * No floating-point intermediate is allowed to become the monetary authority:
 * the whole and fractional parts are parsed separately and combined as
 * integers. Only non-negative decimal values with at most two fractional
 * digits are accepted, because the engine stores non-negative integer paise.
 */
export function parseRupeesToIntegerPaise(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) {
    return null;
  }

  const [whole = "0", fraction = ""] = trimmed.split(".");
  const paise =
    BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, "0"));
  const numeric = Number(paise);

  if (!Number.isSafeInteger(numeric)) {
    return null;
  }

  return numeric;
}

export function formatSignedPaiseAsRupees(paise: number): string {
  if (paise === 0) {
    return "0.00";
  }

  return `${paise > 0 ? "+" : "-"}${formatPaiseAsRupees(Math.abs(paise))}`;
}