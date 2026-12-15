import type { Metadata } from "next";
import marketSnapshot from "@/data/market-snapshot.json";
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
        support={`The agent uses the bundled verified snapshot captured ${marketSnapshot.metadata.capturedAt} for both search and route calculations. Refreshing data does not currently update Ask; prices may be stale. The agent explains deterministic results, not authoritative prices of its own. Geographic and route coverage is limited to Maharashtra; origins outside it are refused rather than guessed.`}
        badge={<SnapshotStatusBadge className="lg:hidden" />}
      />

      <AgentConsole />
    </>
  );
}