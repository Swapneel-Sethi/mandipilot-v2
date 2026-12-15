import { z } from "zod";
import { bundledMarketRepository, createMarketRepository, type MarketRepository } from "./repository.ts";
import { findSnapshotBySha256 } from "../storage/snapshots.ts";

// An artifact contains untrusted identifiers. Never use them as a storage path
// until strictly validated, and never trust a downloaded snapshot's own hash.
const ReferenceSchema = z.object({
  provenance: z.object({ snapshot: z.object({ sha256: z.hash("sha256") }) }),
});

export async function repositoryForArtifact(input: unknown, active: MarketRepository): Promise<MarketRepository | null> {
  const reference = ReferenceSchema.safeParse(input);
  if (!reference.success) return null;
  const sha = reference.data.provenance.snapshot.sha256;
  if (active.getSnapshotMetadata().sha256 === sha) return active;
  if (bundledMarketRepository.getSnapshotMetadata().sha256 === sha) return bundledMarketRepository;
  const snapshot = await findSnapshotBySha256(sha);
  if (snapshot === null) return null;
  try {
    const repository = createMarketRepository(snapshot);
    return repository.getSnapshotMetadata().sha256 === sha ? repository : null;
  } catch {
    return null;
  }
}
