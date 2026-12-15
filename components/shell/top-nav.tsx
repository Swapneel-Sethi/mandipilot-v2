import Link from "next/link";
import { Suspense } from "react";
import { BrandMark } from "@/components/icons";
import { NavLinks, NavList } from "@/components/shell/nav-links";
import { SnapshotStatusBadge } from "@/components/shell/snapshot-status";
import { RefreshMarketData } from "@/components/sources/refresh-market-data";

export function TopNav() {
  return (
    <header className="sticky top-0 z-40 border-b border-border bg-surface">
      <div className="page-container flex h-14 items-center gap-3 md:gap-6">
        <Link
          href="/"
          className="flex shrink-0 items-center gap-2 rounded-control"
        >
          <BrandMark className="text-action" />
          <span className="font-display text-[15px] font-medium leading-5 text-ink">
            MandiPilot
          </span>
          <span className="type-meta text-muted">v2</span>
        </Link>

        <nav aria-label="Primary" className="min-w-0 flex-1 overflow-x-auto">
          <Suspense fallback={<NavList />}>
            <NavLinks />
          </Suspense>
        </nav>

        <div className="hidden shrink-0 items-center gap-2 lg:flex">
          <Suspense fallback={null}><SnapshotStatusBadge /></Suspense>
          {/* One global refresh control, rendered by the shell so it is
              reachable from every page without duplicating the behaviour. */}
          <RefreshMarketData variant="compact" currentObservationDate={null} />
        </div>
      </div>
    </header>
  );
}
