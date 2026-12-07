"use client";

import { Badge } from "@/components/ui/badge";
import { Callout } from "@/components/ui/callout";
import { EmptyState } from "@/components/ui/empty-state";
import { Panel } from "@/components/ui/panel";
import { Slider } from "@/components/ui/slider";

function formatPercent(value: number) {
  return `${value > 0 ? "+" : ""}${value}%`;
}

function formatDays(value: number) {
  return `${value} ${value === 1 ? "day" : "days"}`;
}

export function ScenarioLabPlaceholder() {
  return (
    <Panel
      title="What-if scenario"
      description="Deterministic what-if only. Not a forecast."
      action={<Badge variant="outline">Unavailable</Badge>}
      className="mb-4"
    >
      <div className="grid gap-6 min-[1000px]:grid-cols-12">
        <div className="space-y-5 min-[1000px]:col-span-4">
          <Slider
            label="Price adjustment"
            value={0}
            min={-20}
            max={20}
            step={1}
            formatValue={formatPercent}
            hint="Change applied to the observed modal price."
            disabled
          />
          <Slider
            label="Freight adjustment"
            value={0}
            min={-20}
            max={20}
            step={1}
            formatValue={formatPercent}
            hint="Change applied to the freight rate."
            disabled
          />
          <Slider
            label="Holding period"
            value={0}
            min={0}
            max={7}
            step={1}
            formatValue={formatDays}
            hint="Additional storage and spoilage exposure."
            disabled
          />
          <p className="text-[12px] leading-4 text-muted">
            Controls activate only after a completed decision provides a
            verified base route.
          </p>
        </div>

        <div className="min-[1000px]:col-span-8">
          <EmptyState
            title="Scenario results unavailable"
            description="A base recommendation is required before any what-if can be recomputed. No placeholder values are shown."
          />
          <Callout tone="neutral" className="mt-2">
            Break-even will show the modal price movement required to justify
            holding, using the same deterministic cost engine.
          </Callout>
        </div>
      </div>
    </Panel>
  );
}
