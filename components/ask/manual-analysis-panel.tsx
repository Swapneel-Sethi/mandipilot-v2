import { Badge } from "@/components/ui/badge";
import { Callout } from "@/components/ui/callout";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/ui/panel";
import { Select } from "@/components/ui/select";

export function ManualAnalysisPanel() {
  return (
    <Panel
      title="Manual analysis"
      description="Use the same deterministic route calculations without the agent layer."
      action={<Badge variant="outline">Unavailable</Badge>}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Select
          id="manual-commodity"
          label="Commodity"
          options={[]}
          placeholder="No snapshot loaded"
          disabled
          defaultValue=""
        />
        <Select
          id="manual-origin"
          label="Origin"
          options={[]}
          placeholder="No snapshot loaded"
          disabled
          defaultValue=""
        />
        <Input
          id="manual-quantity"
          label="Quantity"
          placeholder="—"
          defaultValue=""
          disabled
          inputMode="decimal"
        />
      </div>
      <Callout tone="neutral" className="mt-4">
        Manual analysis becomes available when a verified market snapshot is
        loaded. It uses the same route calculations and evidence checks as the
        agent.
      </Callout>
    </Panel>
  );
}
