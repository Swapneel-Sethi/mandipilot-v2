import Link from "next/link";
import { getRuntimeSnapshotState } from "@/lib/market/runtime-repository.ts";

/**
 * Snapshot state in the footer comes from the same runtime loader every page and
 * API reads, so the footer can never claim no snapshot is loaded while the
 * header badge shows a verified one.
 *
 * This reads the already-resolved state synchronously rather than awaiting the
 * loader: the footer also renders on statically prerendered routes, and a
 * prerender must not perform a network read.
 */
export function CompactFooter() {
  const state = getRuntimeSnapshotState();

  return (
    <footer className="mt-10 border-t border-border bg-surface">
      <div className="page-container flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="type-meta text-muted">
          MandiPilot v2 · Agricultural commerce intelligence
        </p>
        <p className="type-meta text-muted">
          {state.source === "blob"
            ? `Active validated snapshot · observation date ${state.observationDate ?? "not reported"}`
            : `Bundled verified snapshot · captured ${state.capturedAt}`}
          .{" "}
          <Link
            href="/sources"
            className="font-medium text-action-strong hover:underline"
          >
            Review sources
          </Link>
        </p>
      </div>
    </footer>
  );
}
