import { ensureRuntimeRepository } from "@/lib/market/runtime-repository.ts";
import { connection } from "next/server";
import { SnapshotBadge } from "@/components/shell/snapshot-badge";

type SnapshotStatusBadgeProps = {
  className?: string;
};

/**
 * Server-side bridge from the validated repository to the badge. This is the
 * only place snapshot metadata enters the UI, so no component, page, or client
 * bundle can read the JSON snapshot directly or invent a value.
 *
 * No `Date.now()` is called here: the badge derives its freshness state after
 * hydration, which keeps the prerendered output stable and reproducible.
 */
export async function SnapshotStatusBadge({ className }: SnapshotStatusBadgeProps) {
  await connection();
  const repository = await ensureRuntimeRepository();
  const metadata = repository.getSnapshotMetadata();
  const source = repository.getSourceMetadata();

  return (
    <SnapshotBadge
      capturedAt={metadata.capturedAt}
      sourceUpdatedAt={source.publishedOrUpdatedAt}
      sha256={metadata.sha256}
      source={{
        id: source.id,
        publisher: source.publisher,
        dataset: source.dataset,
        url: source.url,
        method: source.method,
        capturedAt: source.capturedAt,
        publishedOrUpdatedAt: source.publishedOrUpdatedAt,
        hash: source.hash,
      }}
      className={className}
    />
  );
}