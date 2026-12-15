import { z } from "zod";
import { bundledMarketRepository, createMarketRepository, type MarketRepository } from "./repository.ts";
import { maharashtraRepository } from "./maharashtra.ts";
import { findSnapshotBySha256 } from "../storage/snapshots.ts";

// An artifact contains untrusted identifiers. Never use them as a storage path
// until strictly validated, and never trust a downloaded snapshot's own hash.
const MaharashtraArtifactSchema = z.object({
  request: z.object({
    originMarketId: z.string().nullish(),
    origin: z.object({ state: z.string() }).nullish(),
    destinationMarketIds: z.array(z.string()).min(2).max(4),
  }),
  rankedCandidates: z.array(z.object({ route: z.object({
    origin: z.object({ state: z.string() }),
    destination: z.object({ state: z.string() }),
  }) })).min(2).max(4),
});
function permitsLegacyArtifact(input: unknown, repository: MarketRepository): boolean {
  const parsed = MaharashtraArtifactSchema.safeParse(input);
  if (!parsed.success) return false;
  const { request, rankedCandidates } = parsed.data;
  const inState = (state: string) => state.trim().toLowerCase() === "maharashtra";
  if ((request.origin && !inState(request.origin.state)) ||
      rankedCandidates.some(c => !inState(c.route.origin.state) || !inState(c.route.destination.state))) return false;
  try {
    const ids = [...request.destinationMarketIds, ...(request.originMarketId ? [request.originMarketId] : [])];
    return ids.every(id => inState(repository.getMarketById(id).state));
  } catch { return false; }
}

const ReferenceSchema = z.object({
  provenance: z.object({ snapshot: z.object({ sha256: z.hash("sha256") }) }),
});

export async function repositoryForArtifact(input: unknown, active: MarketRepository): Promise<MarketRepository | null> {
  const reference = ReferenceSchema.safeParse(input);
  if (!reference.success) return null;
  const sha = reference.data.provenance.snapshot.sha256;
  if (active.getSnapshotMetadata().sha256 === sha) return active;
  const bundled = maharashtraRepository(bundledMarketRepository);
  if (bundled.getSnapshotMetadata().sha256 === sha) return bundled;
  // Existing Maharashtra decisions retain their original full-snapshot hash.
  // They are verified against that exact historical snapshot, never re-hashed.
  if (bundledMarketRepository.getSnapshotMetadata().sha256 === sha) {
    return permitsLegacyArtifact(input, bundledMarketRepository) ? bundledMarketRepository : null;
  }
  const snapshot = await findSnapshotBySha256(sha);
  if (snapshot === null) return null;
  try {
    const raw = createMarketRepository(snapshot);
    const repository = maharashtraRepository(raw);
    if (repository.getSnapshotMetadata().sha256 === sha) return repository;
    return raw.getSnapshotMetadata().sha256 === sha && permitsLegacyArtifact(input, raw) ? raw : null;
  } catch {
    return null;
  }
}
