import { put, head, list, del, get } from "@vercel/blob";
import { z } from "zod";
import { MarketSnapshotSchema } from "../market/snapshot-schema.ts";
import type { MarketSnapshot } from "../market/snapshot-schema.ts";
import { computeSnapshotSha256 } from "../market/snapshot-hash.ts";

export const SNAPSHOTS_PREFIX = "snapshots/";
export const SNAPSHOT_REFS_PREFIX = "refs/";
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
const _snapshotCache: Map<string, { snapshot: unknown; expiresAt: number }> = new Map();
const SNAPSHOT_CACHE_TTL_MS = 60_000; // 1 minute

function snapshotKey(observationDate: string, sha256: string): string {
  return `${SNAPSHOTS_PREFIX}${observationDate}-${sha256.slice(0, 32)}.json`;
}

function snapshotIdFor(observationDate: string, sha256: string): string {
  return `${observationDate}-${sha256.slice(0, 32)}`;
}

function snapshotRefPath(snapshotId: string): string {
  return `${SNAPSHOT_REFS_PREFIX}${snapshotId}.json`;
}

/** The one place a snapshot id becomes a Blob path. */
function snapshotKeyFromId(snapshotId: string): string {
  return `${SNAPSHOTS_PREFIX}${snapshotId}.json`;
}
export async function getActiveManifest(): Promise<ActiveManifest | null> {
  // Check cache first
  const now = Date.now();
  if (_manifestCache && _manifestCache.expiresAt > now) {
    return _manifestCache.manifest;
  }

  try {
    // A public Blob URL can remain stale at the CDN after overwrite, even
    // with fetch cache disabled. Read the origin so activation verification
    // and cold instances observe the manifest that was actually written.
    const result = await get(ACTIVE_MANIFEST_KEY, { access: "public", useCache: false });
    if (!result || result.statusCode !== 200 || !result.stream) return null;
    const data = await new Response(result.stream).json();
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
    allowOverwrite: true,
  });

  // Invalidate cache
  _manifestCache = { manifest, expiresAt: Date.now() + SNAPSHOT_TTL_SECONDS * 1000 };
}

export async function getSnapshotRef(
  snapshotId: string,
): Promise<SnapshotRef | null> {
  try {
    const blob = await head(snapshotRefPath(snapshotId));
    if (!blob) return null;

    const response = await fetch(blob.url, { cache: "no-store" });
    if (!response.ok) return null;

    const parsed = SnapshotRefSchema.safeParse(await response.json());
    if (!parsed.success) return null;
    if (parsed.data.id !== snapshotId) return null;

    return parsed.data;
  } catch {
    return null;
  }
}

/** Find a historical snapshot by its full digest, without assuming the date
 * of any individual observation equals the snapshot's overall date. */
export async function findSnapshotBySha256(sha256: string): Promise<unknown | null> {
  if (!/^[a-f0-9]{64}$/.test(sha256)) return null;
  let cursor: string | undefined;
  do {
    const page = await list({ prefix: SNAPSHOT_REFS_PREFIX, ...(cursor ? { cursor } : {}) });
    for (const blob of page.blobs) {
      const match = /^refs\/(\d{4}-\d{2}-\d{2}-[a-f0-9]{32})\.json$/.exec(blob.pathname);
      if (!match || !match[1].endsWith(sha256.slice(0, 32))) continue;
      const ref = await getSnapshotRef(match[1]);
      if (ref?.sha256 === sha256) return getSnapshotBlob(ref.id);
    }
    cursor = page.hasMore ? page.cursor : undefined;
    if (page.hasMore && !cursor) throw new Error("Snapshot listing returned no continuation cursor");
  } while (cursor);
  return null;
}

export async function getSnapshotBlob(snapshotId: string): Promise<unknown | null> {
  // Check cache first
  const now = Date.now();
  const cached = _snapshotCache.get(snapshotId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.snapshot;
  }

  try {
    const blob = await head(snapshotKeyFromId(snapshotId));
    if (!blob) return null;

    const response = await fetch(blob.url, { cache: "no-store" });
    if (!response.ok) return null;

    const data = await response.json();
    _snapshotCache.set(snapshotId, { snapshot: data, expiresAt: Date.now() + SNAPSHOT_CACHE_TTL_MS });
    return data;
  } catch {
    return null;
  }
}

export async function validateSnapshot(
  snapshot: unknown,
): Promise<{ success: boolean; error?: string; snapshot?: MarketSnapshot }> {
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
    allowOverwrite: true,
  });

  return { blobPath: blob.pathname, url: blob.url };
}

/**
 * The pure activation record for an already-validated snapshot.
 *
 * Extracted so the identity and manifest rules can be tested without Blob
 * storage: the snapshot id, the Blob path, the ref and the manifest are all
 * derived here from one canonical hash.
 */
export function buildSnapshotActivation(input: {
  snapshot: MarketSnapshot;
  observationDate: string;
  capturedAt: string;
  sourceUpdatedAt?: string;
  sizeBytes: number;
  triggeredBy: "manual" | "scheduled";
  previousSnapshotId?: string;
}): { manifest: ActiveManifest; ref: SnapshotRef; snapshotId: string } {
  const { snapshot, observationDate, capturedAt } = input;

  const sha256 = computeSnapshotSha256(snapshot);
  if (snapshot.metadata.sha256 !== sha256) {
    throw new Error(
      `SHA256 mismatch: snapshot metadata declares ${snapshot.metadata.sha256}, canonical identity is ${sha256}`
    );
  }

  const snapshotId = snapshotIdFor(observationDate, sha256);
  const blobPath = snapshotKey(observationDate, sha256);
  const resolvedSourceUpdatedAt =
    input.sourceUpdatedAt ?? snapshot.metadata.sourceUpdatedAt;

  const ref = SnapshotRefSchema.parse({
    id: snapshotId,
    observationDate,
    capturedAt,
    sha256,
    rowCount: snapshot.metadata.rowCount,
    marketCount: snapshot.metadata.marketCount,
    commodityCount: snapshot.metadata.commodityCount,
    sizeBytes: input.sizeBytes,
    blobPath,
    ...(resolvedSourceUpdatedAt === undefined
      ? {}
      : { sourceUpdatedAt: resolvedSourceUpdatedAt }),
  });

  const manifest = ActiveManifestSchema.parse({
    schemaVersion: "1.0.0",
    activeSnapshot: {
      id: snapshotId,
      observationDate,
      capturedAt,
      sha256,
      rowCount: snapshot.metadata.rowCount,
      marketCount: snapshot.metadata.marketCount,
      commodityCount: snapshot.metadata.commodityCount,
      ...(resolvedSourceUpdatedAt === undefined
        ? {}
        : { sourceUpdatedAt: resolvedSourceUpdatedAt }),
    },
    updatedAt: new Date().toISOString(),
    updatedBy: input.triggeredBy === "manual" ? "manual-refresh" : "scheduled-job",
    ...(input.previousSnapshotId === undefined
      ? {}
      : { previousSnapshotId: input.previousSnapshotId }),
  });

  return { manifest, ref, snapshotId };
}

/** Persist a scoped transition snapshot for later artifact verification,
 * without changing which snapshot is active. */
export async function archiveSnapshot(snapshot: MarketSnapshot, observationDate: string): Promise<void> {
  const { ref, snapshotId } = buildSnapshotActivation({
    snapshot, observationDate, capturedAt: snapshot.metadata.capturedAt,
    sizeBytes: Buffer.byteLength(JSON.stringify(snapshot, null, 2)), triggeredBy: "manual",
  });
  await put(ref.blobPath, JSON.stringify(snapshot, null, 2), {
    access: "public", contentType: "application/json", addRandomSuffix: false, allowOverwrite: true,
  });
  await put(snapshotRefPath(snapshotId), JSON.stringify(ref, null, 2), {
    access: "public", contentType: "application/json", addRandomSuffix: false, allowOverwrite: true,
  });
}

/**
 * Validates a candidate snapshot, writes it as an immutable Blob object,
 * records its reference, then activates it through the manifest.
 *
 * The Blob path, the snapshot ref, the manifest and the runtime verifier all
 * take their identity from `computeSnapshotSha256`, so they cannot disagree.
 * Every manifest field is populated from the validated snapshot rather than
 * defaulted.
 */
export async function createAndActivateSnapshot(
  snapshotData: unknown,
  observationDate: string,
  sourceUpdatedAt: string | undefined,
  capturedAt: string,
  triggeredBy: "manual" | "scheduled",
  previousSnapshotIdParam?: string
): Promise<{ manifest: ActiveManifest; snapshotId: string; ref: SnapshotRef }> {
  const validation = await validateSnapshot(snapshotData);
  if (!validation.success || validation.snapshot === undefined) {
    throw new Error(`Snapshot validation failed: ${validation.error}`);
  }

  const snapshot = validation.snapshot;
  // Validate the content identity and activation metadata before writing any
  // object, so malformed candidates never leave orphan snapshot blobs.
  buildSnapshotActivation({
    snapshot, observationDate, capturedAt, sizeBytes: 0, triggeredBy,
    ...(sourceUpdatedAt === undefined ? {} : { sourceUpdatedAt }),
    ...(previousSnapshotIdParam === undefined ? {} : { previousSnapshotId: previousSnapshotIdParam }),
  });
  const blobPath = snapshotKey(observationDate, snapshot.metadata.sha256);

  // The path is content addressed, so re-writing an existing path writes
  // identical bytes. Allowing the overwrite keeps a repeat refresh of the same
  // official data idempotent instead of failing with "blob already exists".
  await put(blobPath, JSON.stringify(snapshot, null, 2), {
    access: "public",
    contentType: "application/json",
    addRandomSuffix: false,
    allowOverwrite: true,
  });

  const written = await head(blobPath);
  if (!written) {
    throw new Error("Snapshot write verification failed: blob not found after write");
  }

  const previousManifest = await getActiveManifest();
  const previousSnapshotId =
    previousManifest?.activeSnapshot.id ?? previousSnapshotIdParam;

  const { manifest, ref, snapshotId } = buildSnapshotActivation({
    snapshot,
    observationDate,
    capturedAt,
    sizeBytes: written.size,
    triggeredBy,
    ...(sourceUpdatedAt === undefined ? {} : { sourceUpdatedAt }),
    ...(previousSnapshotId === undefined ? {} : { previousSnapshotId }),
  });

  await put(snapshotRefPath(snapshotId), JSON.stringify(ref, null, 2), {
    access: "public",
    contentType: "application/json",
    addRandomSuffix: false,
    allowOverwrite: true,
  });

  await put(ACTIVE_MANIFEST_KEY, JSON.stringify(manifest, null, 2), {
    access: "public",
    contentType: "application/json",
    addRandomSuffix: false,
    allowOverwrite: true,
  });

  _manifestCache = null;

  return { manifest, snapshotId, ref };
}



export async function getRefreshHistory(): Promise<{ entries: RefreshHistoryEntry[] }> {
  try {
    const blob = await head(REFRESH_HISTORY_KEY);
    if (!blob) return { entries: [] };

    const response = await fetch(blob.url, { cache: "no-store" });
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
    allowOverwrite: true,
  });
}

export async function listSnapshots(): Promise<SnapshotRef[]> {
  try {
    const { blobs } = await list({ prefix: SNAPSHOT_REFS_PREFIX });
    const refs = await Promise.all(
      blobs.map(async (blob) => {
        try {
          const response = await fetch(blob.url, { cache: "no-store" });
          if (!response.ok) return null;
          const parsed = SnapshotRefSchema.safeParse(await response.json());
          if (!parsed.success) return null;
          if (parsed.data.blobPath !== blob.pathname.replace(SNAPSHOT_REFS_PREFIX, SNAPSHOTS_PREFIX)) {
            return null;
          }
          return parsed.data;
        } catch {
          return null;
        }
      })
    );

    return refs
      .filter((ref): ref is SnapshotRef => ref !== null)
      .sort((left, right) => right.capturedAt.localeCompare(left.capturedAt));
  } catch {
    return [];
  }
}

export async function deleteSnapshot(snapshotId: string): Promise<void> {
  await del([snapshotKeyFromId(snapshotId), snapshotRefPath(snapshotId)]);
  _snapshotCache.delete(snapshotId);
}

export function clearCaches(): void {
  _manifestCache = null;
  _snapshotCache.clear();
}
