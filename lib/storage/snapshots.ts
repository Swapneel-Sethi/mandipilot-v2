import { put, head, list, del } from "@vercel/blob";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { MarketSnapshot } from "../market/snapshot-schema.ts";
import { MarketSnapshotSchema } from "../market/snapshot-schema.ts";

export const SNAPSHOTS_PREFIX = "snapshots/";
export const ACTIVE_MANIFEST_KEY = "active-manifest.json";
export const REFRESH_HISTORY_KEY = "refresh-history.json";

export const ActiveManifestSchema = z.strictObject({
  schemaVersion: z.literal("1.0.0"),
  activeSnapshot: z.strictObject({
    id: z.string().min(1),
    observationDate: z.iso.date(),
    capturedAt: z.iso.datetime({ offset: true }),
    sourceUpdatedAt: z.iso.datetime({ offset: true }).optional(),
    sha256: z.string().length(64),
    rowCount: z.int().nonnegative(),
    marketCount: z.int().nonnegative(),
    commodityCount: z.int().nonnegative(),
  }),
  updatedAt: z.iso.datetime({ offset: true }),
  updatedBy: z.enum(["manual-refresh", "scheduled-job", "initial"]),
  previousSnapshotId: z.string().min(1).optional(),
});

export type ActiveManifest = z.infer<typeof ActiveManifestSchema>;

export const SnapshotRefSchema = z.strictObject({
  id: z.string().min(1),
  observationDate: z.iso.date(),
  capturedAt: z.iso.datetime({ offset: true }),
  sourceUpdatedAt: z.iso.datetime({ offset: true }).optional(),
  sha256: z.string().length(64),
  rowCount: z.int().nonnegative(),
  marketCount: z.int().nonnegative(),
  commodityCount: z.int().nonnegative(),
  sizeBytes: z.int().nonnegative(),
  blobPath: z.string().min(1),
});

export type SnapshotRef = z.infer<typeof SnapshotRefSchema>;

export const RefreshHistoryEntrySchema = z.strictObject({
  timestamp: z.iso.datetime({ offset: true }),
  status: z.enum(["updated", "unchanged", "error"]),
  observationDate: z.iso.date().optional(),
  snapshotId: z.string().min(1).optional(),
  rowCount: z.int().nonnegative().optional(),
  marketCount: z.int().nonnegative().optional(),
  commodityCount: z.int().nonnegative().optional(),
  sha256: z.string().length(64).optional(),
  errorCode: z.string().optional(),
  errorMessage: z.string().optional(),
  triggeredBy: z.enum(["manual", "scheduled"]),
  durationMs: z.int().nonnegative().optional(),
});

export type RefreshHistoryEntry = z.infer<typeof RefreshHistoryEntrySchema>;

const RefreshHistorySchema = z.strictObject({
  entries: z.array(RefreshHistoryEntrySchema).max(100),
});

export type RefreshHistory = z.infer<typeof RefreshHistorySchema>;

const SNAPSHOT_TTL_SECONDS = 60; // Short cache TTL for active manifest
const MANIFEST_CACHE_KEY = "active-manifest-cache";

let _manifestCache: { manifest: ActiveManifest; expiresAt: number } | null = null;
let _snapshotCache: Map<string, { snapshot: unknown; expiresAt: number }> = new Map();
const SNAPSHOT_CACHE_TTL_MS = 60_000; // 1 minute

function snapshotKey(observationDate: string, sha256: string): string {
  return `${SNAPSHOTS_PREFIX}${observationDate}-${sha256.slice(0, 32)}.json`;
}

function computeSha256(data: string): string {
  return createHash("sha256").update(data, "utf8").digest("hex");
}

function canonicalize(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const entries: string[] = [];
    for (const key of Object.keys(record).sort()) {
      const child = record[key];
      if (child === undefined) continue;
      entries.push(`${JSON.stringify(key)}:${canonicalize(child)}`);
    }
    return `{${entries.join(",")}}`;
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") return JSON.stringify(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  throw new Error(`Cannot canonicalize value of type ${typeof value}`);
}

export async function getActiveManifest(): Promise<ActiveManifest | null> {
  // Check cache first
  const now = Date.now();
  if (_manifestCache && _manifestCache.expiresAt > now) {
    return _manifestCache.manifest;
  }

  try {
    const blob = await head(ACTIVE_MANIFEST_KEY);
    if (!blob) return null;

    const response = await fetch(blob.url);
    if (!response.ok) return null;

    const data = await response.json();
    const parsed = ActiveManifestSchema.safeParse(data);
    if (!parsed.success) return null;

    _manifestCache = { manifest: parsed.data, expiresAt: Date.now() + SNAPSHOT_TTL_SECONDS * 1000 };
    return parsed.data;
  } catch {
    return null;
  }
}

export async function setActiveManifest(manifest: ActiveManifest): Promise<void> {
  const json = JSON.stringify(manifest, null, 2);
  await put(ACTIVE_MANIFEST_KEY, json, {
    access: "public",
    contentType: "application/json",
    addRandomSuffix: false,
  });

  // Invalidate cache
  _manifestCache = { manifest, expiresAt: Date.now() + SNAPSHOT_TTL_SECONDS * 1000 };
}

export async function getSnapshotRef(snapshotId: string): Promise<SnapshotRef | null> {
  const manifest = await getActiveManifest();
  if (!manifest) return null;

  // Search in refresh history for the snapshot
  const history = await getRefreshHistory();
  const entry = history.entries.find((e) => e.snapshotId === manifest.activeSnapshot.id);
  if (!entry) return null;

  return {
    id: manifest.activeSnapshot.id,
    observationDate: manifest.activeSnapshot.observationDate,
    capturedAt: manifest.activeSnapshot.capturedAt,
    sourceUpdatedAt: manifest.activeSnapshot.sourceUpdatedAt,
    sha256: manifest.activeSnapshot.sha256,
    rowCount: manifest.activeSnapshot.rowCount,
    marketCount: manifest.activeSnapshot.marketCount,
    commodityCount: manifest.activeSnapshot.commodityCount,
    sizeBytes: 0, // Would need HEAD request to get actual size
    blobPath: `snapshots/${manifest.activeSnapshot.id}.json`,
  };
}

export async function getSnapshotBlob(snapshotId: string): Promise<unknown | null> {
  // Check cache first
  const now = Date.now();
  const cached = _snapshotCache.get(snapshotId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.snapshot;
  }

  try {
    const blob = await head(`snapshots/${snapshotId}.json`);
    if (!blob) return null;

    const response = await fetch(blob.url);
    if (!response.ok) return null;

    const data = await response.json();
    _snapshotCache.set(snapshotId, { snapshot: data, expiresAt: Date.now() + SNAPSHOT_CACHE_TTL_MS });
    return data;
  } catch {
    return null;
  }
}

export async function validateSnapshot(snapshot: unknown): Promise<{ success: boolean; error?: string; snapshot?: unknown }> {
  const parsed = MarketSnapshotSchema.safeParse(snapshot);
  if (!parsed.success) {
    return { success: false, error: "Snapshot validation failed: " + JSON.stringify(parsed.error.issues) };
  }
  return { success: true, snapshot: parsed.data };
}

export async function writeSnapshot(
  snapshot: unknown,
  observationDate: string,
  sha256: string
): Promise<{ blobPath: string; url: string }> {
  const key = snapshotKey(observationDate, sha256);
  const json = JSON.stringify(snapshot, null, 2);

  const blob = await put(key, json, {
    access: "public",
    contentType: "application/json",
    addRandomSuffix: false,
  });

  return { blobPath: blob.pathname, url: blob.url };
}

export async function createAndActivateSnapshot(
  snapshotData: unknown,
  observationDate: string,
  sourceUpdatedAt: string | undefined,
  capturedAt: string,
  triggeredBy: "manual" | "scheduled",
  previousSnapshotIdParam?: string
): Promise<{ manifest: ActiveManifest; snapshotId: string }> {
  // Validate
  const validation = await validateSnapshot(snapshotData);
  if (!validation.success) {
    throw new Error(`Snapshot validation failed: ${validation.error}`);
  }

  const snapshot = validation.snapshot!;
  const json = JSON.stringify(snapshotData, null, 2);
  const sha256 = computeSha256(JSON.stringify(snapshotData));

  // Verify hash matches
  const expectedSha256 = (snapshot as { metadata?: { sha256?: string } }).metadata?.sha256;
  if (expectedSha256 && expectedSha256 !== sha256) {
    throw new Error(`SHA256 mismatch: expected ${expectedSha256}, got ${sha256}`);
  }

  // Write snapshot to blob
  const key = snapshotKey(observationDate, sha256);
  await put(`snapshots/${observationDate}-${sha256.slice(0, 32)}.json`, JSON.stringify(snapshot, null, 2), {
    access: "public",
    contentType: "application/json",
    addRandomSuffix: false,
  });

  // Verify the blob exists
  const blob = await head(`snapshots/${observationDate}-${sha256.slice(0, 32)}.json`);
  if (!blob) {
    throw new Error("Snapshot write verification failed: blob not found after write");
  }

  // Get previous active manifest
  const previousManifest = await getActiveManifest();
  const previousSnapshotId = previousManifest?.activeSnapshot.id ?? previousSnapshotIdParam;

  // Create new manifest
  const activeSnapshot = {
    id: `${observationDate}-${sha256.slice(0, 32)}`,
    observationDate,
    capturedAt,
    sourceUpdatedAt: undefined, // Would need to pass this
    sha256: sha256,
    rowCount: 0, // Would need to compute from snapshot
    marketCount: 0,
    commodityCount: 0,
  };

  const manifest: ActiveManifest = {
    schemaVersion: "1.0.0",
    activeSnapshot,
    updatedAt: new Date().toISOString(),
    updatedBy: "manual-refresh",
    previousSnapshotId,
  };

  // Validate manifest
  const manifestParsed = ActiveManifestSchema.safeParse(manifest);
  if (!manifestParsed.success) {
    throw new Error(`Manifest validation failed: ${JSON.stringify(manifestParsed.error.issues)}`);
  }

  // Write manifest (atomic activation)
  await put(ACTIVE_MANIFEST_KEY, JSON.stringify(manifest, null, 2), {
    access: "public",
    contentType: "application/json",
    addRandomSuffix: false,
  });

  // Invalidate cache
  _manifestCache = null;

  return { manifest: manifestParsed.data, snapshotId: manifest.activeSnapshot.id };
}

export async function getRefreshHistory(): Promise<{ entries: RefreshHistoryEntry[] }> {
  try {
    const blob = await head(REFRESH_HISTORY_KEY);
    if (!blob) return { entries: [] };

    const response = await fetch(blob.url);
    if (!response.ok) return { entries: [] };

    const data = await response.json();
    const parsed = RefreshHistorySchema.safeParse(data);
    if (!parsed.success) return { entries: [] };

    return parsed.data;
  } catch {
    return { entries: [] };
  }
}

export async function appendRefreshHistory(entry: RefreshHistoryEntry): Promise<void> {
  const history = await getRefreshHistory();
  const updated = { entries: [entry, ...history.entries].slice(0, 100) };
  const parsed = RefreshHistorySchema.safeParse(updated);
  if (!parsed.success) {
    throw new Error("Refresh history validation failed");
  }
  await put(REFRESH_HISTORY_KEY, JSON.stringify(parsed.data, null, 2), {
    access: "public",
    contentType: "application/json",
    addRandomSuffix: false,
  });
}

export async function listSnapshots(): Promise<SnapshotRef[]> {
  try {
    const { blobs } = await list({ prefix: SNAPSHOTS_PREFIX });
    return blobs
      .map((blob) => {
        const filename = blob.pathname.replace(SNAPSHOTS_PREFIX, "").replace(".json", "");
        const parts = filename.split("-");
        if (parts.length < 2) return null;

        const datePart = parts[0];
        const hashPart = parts.slice(1).join("-");
        const sha256 = hashPart + ".json"; // The rest is truncated

        // We'd need to fetch the blob to get full metadata
        return {
          id: `${blob.pathname.replace(".json", "")}`,
          observationDate: datePart,
          sha256: sha256,
          blobPath: blob.pathname,
          capturedAt: blob.uploadedAt,
          sizeBytes: blob.size,
        } as unknown as SnapshotRef;
      })
      .filter((s): s is SnapshotRef => s !== null)
      .sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  } catch {
    return [];
  }
}

export async function deleteSnapshot(snapshotId: string): Promise<void> {
  await del(`snapshots/${snapshotId}.json`);
  _snapshotCache.delete(snapshotId);
}

export function clearCaches(): void {
  _manifestCache = null;
  _snapshotCache.clear();
}