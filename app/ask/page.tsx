import { Suspense } from "react";
import type { Metadata } from "next";
import { AgentConsole } from "@/components/ask/agent-console";
import { PageHeader } from "@/components/shell/page-header";
import { SnapshotStatusBadge } from "@/components/shell/snapshot-status";

export const metadata: Metadata = {
  title: "Ask MandiPilot",
};

export default function AskPage() {
  return (
    <>
      <PageHeader
        title="Ask MandiPilot"
        subtitle="Resolve a selling decision using observed prices and deterministic route economics."
        support="Ask uses the active verified market snapshot for search and calculations. Prices are observed, not live; check the observation date before deciding. Geographic and route coverage is limited to verified Maharashtra locations; unresolved places are not guessed."
        badge={<Suspense fallback={null}><SnapshotStatusBadge className="lg:hidden" /></Suspense>}
      />

      <AgentConsole />
    </>
  );
}