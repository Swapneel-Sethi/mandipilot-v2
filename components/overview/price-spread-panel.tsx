import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Panel } from "@/components/ui/panel";

export function PriceSpreadPanel() {
  return (
    <Panel
      title="Modal price by market"
      description="Observed modal price per quintal for the selected commodity."
      action={<Badge variant="outline">Awaiting data</Badge>}
      className="h-full"
      bodyClassName="flex min-h-[240px] flex-col justify-center"
    >
      <EmptyState
        title="No verified price spread"
        description="The chart will render only after an official market snapshot is ingested. No prices are shown until provenance is available."
      />
    </Panel>
  );
}
