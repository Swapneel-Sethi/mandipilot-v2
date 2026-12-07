import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/ui/panel";

const fields = [
  { label: "Commodity", value: "—" },
  { label: "Quantity", value: "—" },
  { label: "Origin", value: "—" },
  { label: "Objective", value: "—" },
];

export function InterpretationPanel() {
  return (
    <Panel
      title="Interpretation"
      description="Structured parameters extracted from the request before any calculation."
      action={<Badge variant="outline">Not run</Badge>}
    >
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
        {fields.map((field) => (
          <div key={field.label}>
            <dt className="text-[12px] leading-4 text-muted">{field.label}</dt>
            <dd className="mt-1 text-[13px] leading-[18px] text-ink">
              {field.value}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 border-t border-border pt-3 text-[12px] leading-4 text-muted">
        Waiting for a request. Missing blockers will be requested from the
        available dataset only.
      </p>
    </Panel>
  );
}
