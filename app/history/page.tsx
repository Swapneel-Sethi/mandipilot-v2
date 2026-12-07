import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { SnapshotBadge } from "@/components/shell/snapshot-badge";
import { buttonClassName } from "@/components/ui/button";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { EmptyState } from "@/components/ui/empty-state";
import { Panel } from "@/components/ui/panel";

export const metadata: Metadata = {
  title: "History",
};

export default function HistoryPage() {
  return (
    <>
      <PageHeader
        title="History"
        subtitle="Previous decisions stored on this device."
        support="No account or cloud storage is used."
        badge={<SnapshotBadge state="unavailable" className="lg:hidden" />}
      />

      <Callout tone="info" className="mb-4">
        Decisions are saved in this browser once a completed analysis exists.
        Clearing browser storage removes them.
      </Callout>

      <Panel
        title="Previous decisions"
        action={
          <Button variant="secondary" size="sm" disabled>
            Clear all
          </Button>
        }
      >
        <EmptyState
          title="No decisions yet"
          description="Decisions appear here after the first completed route analysis. Nothing is stored until a recommendation is created."
          action={
            <Link href="/ask" className={buttonClassName()}>
              Ask MandiPilot
            </Link>
          }
        />
      </Panel>
    </>
  );
}
