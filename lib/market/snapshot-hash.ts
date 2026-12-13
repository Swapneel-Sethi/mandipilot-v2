import { createHash } from "node:crypto";
import type { MarketSnapshot } from "./snapshot-schema.ts";

/**
 * The single canonical serializer used for snapshot identity.
 *
 * Object keys are sorted, `undefined` members are dropped, and every value is
 * rendered deterministically. Repository verification, refresh-time hashing and
 * Blob/manifest identity all call this, so one snapshot can only ever have one
 * SHA-256.
 */
export function canonicalizeSnapshotValue(value: unknown): string {
  if (value === null) {
    return "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalizeSnapshotValue).join(",")}]`;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const entries: string[] = [];
    for (const key of Object.keys(record).sort()) {
      const child = record[key];
      if (child === undefined) {
        continue;
      }
      entries.push(
        `${JSON.stringify(key)}:${canonicalizeSnapshotValue(child)}`,
      );
    }
    return `{${entries.join(",")}}`;
  }
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return JSON.stringify(value);
  }
  throw new Error(`Cannot canonicalize value of type ${typeof value}`);
}

/**
 * The canonical snapshot identity: SHA-256 over the canonical form of the
 * snapshot with `metadata.sha256` excluded, so a snapshot can carry its own
 * hash without becoming self-referential.
 *
 * This is the identity the validated repository enforces, so any other caller
 * that computes a snapshot hash must use this function rather than hashing
 * `JSON.stringify(snapshot)`.
 */
export function computeSnapshotSha256(snapshot: MarketSnapshot): string {
  const hashInput = {
    ...snapshot,
    metadata: { ...snapshot.metadata, sha256: undefined },
  };

  return createHash("sha256")
    .update(canonicalizeSnapshotValue(hashInput), "utf8")
    .digest("hex");
}
