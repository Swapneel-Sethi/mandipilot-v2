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
      action={<Badge variant="outline">Not implemented</Badge>}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Select
          id="manual-commodity"
          label="Commodity"
          options={[]}
          placeholder="—"
          disabled
          defaultValue=""
        />
        <Select
          id="manual-origin"
          label="Origin"
          options={[]}
          placeholder="—"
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
        Manual analysis is not implemented in this build. A verified market
        snapshot is loaded and is what the agent and the deterministic tools
        use; this panel is a placeholder for a direct calculator over the same
        engines and evidence checks.
      </Callout>
    </Panel>
  );
}
