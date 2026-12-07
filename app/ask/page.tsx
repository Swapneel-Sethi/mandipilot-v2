import type { Metadata } from "next";
import { Suspense } from "react";
import { AgentTrace } from "@/components/agent/agent-trace";
import { RunStatus } from "@/components/agent/run-status";
import { CommandBar } from "@/components/ask/command-bar";
import { InterpretationPanel } from "@/components/ask/interpretation-panel";
import { ManualAnalysisPanel } from "@/components/ask/manual-analysis-panel";
import { PageHeader } from "@/components/shell/page-header";
import { SnapshotBadge } from "@/components/shell/snapshot-badge";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = {
  title: "Ask MandiPilot",
};

function ClarificationCard() {
  return (
    <Panel
      title="Clarification"
      description="Additional information requested from the seller before a decision can be calculated."
      action={<Badge variant="outline">None</Badge>}
    >
      <EmptyState
        compact
        title="No clarification pending"
        description="Commodity, quantity, origin and objective are requested only when a run starts and a required input is missing."
      />
    </Panel>
  );
}

function RecommendationPreview() {
  return (
    <Panel
      title="Recommendation preview"
      description="The route with the highest net realization after all named costs."
      action={<Badge variant="outline">Unavailable</Badge>}
    >
      <EmptyState
        compact
        title="No recommendation preview"
        description="A verified market snapshot and a completed deterministic calculation are required before any route or net realization can be shown."
      />
    </Panel>
  );
}

export default function AskPage() {
  return (
    <>
      <PageHeader
        title="Ask MandiPilot"
        subtitle="Resolve a selling decision using observed prices and deterministic route economics."
        support="The agent selects tools and explains results. It never supplies the authoritative market price or calculation."
        badge={<SnapshotBadge state="unavailable" className="lg:hidden" />}
      />

      <div className="grid gap-4 min-[1200px]:grid-cols-12">
        <div className="min-[1200px]:col-span-8 min-[1200px]:col-start-1">
          <Panel>
            <Suspense fallback={<Skeleton lines={4} />}>
              <CommandBar />
            </Suspense>
          </Panel>
          <RunStatus
            state="idle"
            message="No verified snapshot is loaded"
            className="mt-3 px-1"
          />
        </div>

        <div className="min-[1200px]:col-span-4 min-[1200px]:row-span-2">
          <AgentTrace status="idle" />
        </div>

        <div className="min-[1200px]:col-span-8 min-[1200px]:col-start-1 space-y-4">
          <InterpretationPanel />
          <ClarificationCard />
          <RecommendationPreview />
          <ManualAnalysisPanel />
        </div>
      </div>
    </>
  );
}
