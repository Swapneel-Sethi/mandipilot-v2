import { maharashtraRepository } from "./maharashtra.ts";
import { MarketSnapshotSchema } from "./snapshot-schema.ts";
import {
  bundledMarketRepository,
  createMarketRepository,
  getActiveMarketRepository,
  setActiveMarketRepository,
  type MarketRepository,
} from "./repository.ts";
import { getActiveManifest, getSnapshotBlob } from "../storage/snapshots.ts";

/**
 * Where the currently serving repository came from. `bundled` means the
 * build-time verified snapshot is in use because no active Blob snapshot could
 * be loaded; `blob` means the active manifest pointed at a verified snapshot
 * that is now serving every request on this instance.
 */
export type RuntimeSnapshotSource = "bundled" | "blob";

export type RuntimeSnapshotState = {
  source: RuntimeSnapshotSource;
  snapshotId: string | null;
  observationDate: string | null;
  capturedAt: string;
  reason: string | null;
};

const CACHE_TTL_MS = 30_000;

let state: RuntimeSnapshotState = {
  source: "bundled",
  snapshotId: null,
  observationDate: null,
  capturedAt: bundledMarketRepository.getSnapshotMetadata().capturedAt,
  reason: "bundled-snapshot",
};
let loadedAt = 0;
let inFlight: Promise<MarketRepository> | null = null;

export function getRuntimeSnapshotState(): RuntimeSnapshotState {
  return state;
}

function fallbackToBundled(reason: string): MarketRepository {
  const scoped = maharashtraRepository(bundledMarketRepository);
  setActiveMarketRepository(scoped);
  state = {
    source: "bundled",
    snapshotId: null,
    observationDate: null,
    capturedAt: bundledMarketRepository.getSnapshotMetadata().capturedAt,
    reason,
  };
  loadedAt = Date.now();
  return scoped;
}

async function loadActiveSnapshot(): Promise<MarketRepository> {
  try {
    const manifest = await getActiveManifest();
    if (manifest === null) {
      return fallbackToBundled("no-active-manifest");
    }

    const { id, sha256, observationDate, capturedAt } = manifest.activeSnapshot;

    if (state.source === "blob" && state.snapshotId === id) {
      loadedAt = Date.now();
      return getActiveMarketRepository();
    }

    const blob = await getSnapshotBlob(id);
    if (blob === null) {
      return fallbackToBundled("active-snapshot-unavailable");
    }

    const parsed = MarketSnapshotSchema.safeParse(blob);
    if (!parsed.success) {
      return fallbackToBundled("active-snapshot-invalid");
    }

    // The manifest is the activation record; a snapshot whose canonical hash
    // does not match the manifest identity is never served.
    if (parsed.data.metadata.sha256 !== sha256) {
      return fallbackToBundled("active-snapshot-hash-mismatch");
    }

    // Re-running the full validated repository load proves the canonical hash,
    // schema, and every identity reference before the swap happens.
    const repository = maharashtraRepository(createMarketRepository(parsed.data));

    setActiveMarketRepository(repository);
    state = {
      source: "blob",
      snapshotId: id,
      observationDate,
      capturedAt,
      reason: null,
    };
    loadedAt = Date.now();
    return repository;
  } catch {
    return fallbackToBundled("active-snapshot-load-failed");
  }
}

/**
 * Resolves the repository this request should read.
 *
 * A cold instance starts on the bundled verified snapshot, then swaps to the
 * active Blob snapshot once the manifest and the snapshot itself have both been
 * verified. Any failure keeps serving the bundled snapshot rather than an
 * empty or partially loaded one, so a Blob outage cannot take the product down.
 *
 * `force` is used after a refresh so the instance that wrote the new manifest
 * serves it immediately instead of waiting for the cache to expire.
 */
export async function ensureRuntimeRepository(options?: {
  force?: boolean;
}): Promise<MarketRepository> {
  const fresh =
    loadedAt !== 0 && Date.now() - loadedAt < CACHE_TTL_MS;
  if (options?.force !== true && fresh) {
    return getActiveMarketRepository();
  }

  if (inFlight !== null) {
    return inFlight;
  }

  inFlight = loadActiveSnapshot().finally(() => {
    inFlight = null;
  });

  return inFlight;
}
