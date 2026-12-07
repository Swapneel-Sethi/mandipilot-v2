import Link from "next/link";

export function CompactFooter() {
  return (
    <footer className="mt-10 border-t border-border bg-surface">
      <div className="page-container flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="type-meta text-muted">
          MandiPilot v2 · Agricultural commerce intelligence
        </p>
        <p className="type-meta text-muted">
          No verified market snapshot is loaded.{" "}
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
