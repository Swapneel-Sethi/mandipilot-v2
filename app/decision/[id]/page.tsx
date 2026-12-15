import type { Metadata } from "next";
import { Suspense } from "react";
import { DecisionReport } from "@/components/decision/decision-report";
import { SnapshotStatusBadge } from "@/components/shell/snapshot-status";

export const metadata: Metadata = {
  title: "Decision report",
};

type DecisionPageProps = {
  params: Promise<{ id: string }>;
};

function DecisionLoading() {
  return (
    <section aria-busy="true" aria-label="Loading decision report">
      <p role="status" className="text-[13px] leading-[18px] text-muted">
        Verifying the stored Decision Artifact.
      </p>
    </section>
  );
}

export default async function DecisionPage({ params }: DecisionPageProps) {
  const { id } = await params;

  return (
    <Suspense fallback={<DecisionLoading />}>
      <DecisionReport id={id} headerBadge={<Suspense fallback={null}><SnapshotStatusBadge className="lg:hidden" /></Suspense>} />
    </Suspense>
  );
}