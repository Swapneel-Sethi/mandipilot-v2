import type { Metadata } from "next";
import { AgentConsole } from "@/components/ask/agent-console";
import { ManualAnalysisPanel } from "@/components/ask/manual-analysis-panel";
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
        support="The agent selects tools and explains results. It never supplies the authoritative market price or calculation."
        badge={<SnapshotStatusBadge className="lg:hidden" />}
      />

      <AgentConsole />

      <ManualAnalysisPanel />
    </>
  );
}