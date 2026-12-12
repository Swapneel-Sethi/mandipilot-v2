import { marketRepository } from "@/lib/market/repository.ts";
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
export function SnapshotStatusBadge({ className }: SnapshotStatusBadgeProps) {
  const metadata = marketRepository.getSnapshotMetadata();
  const source = marketRepository.getSourceMetadata();

  return (
    <SnapshotBadge
      capturedAt={metadata.capturedAt}
      sourceUpdatedAt={metadata.sourceUpdatedAt}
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