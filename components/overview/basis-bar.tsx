import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

export function BasisBar() {
  return (
    <section
      aria-label="Route basis"
      className="mb-4 rounded-panel border border-border bg-surface px-5 py-4"
    >
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_150px_1fr]">
        <Select
          id="basis-commodity"
          label="Commodity"
          options={[]}
          placeholder="No snapshot loaded"
          disabled
          defaultValue=""
        />
        <Select
          id="basis-origin"
          label="Origin"
          options={[]}
          placeholder="No snapshot loaded"
          disabled
          defaultValue=""
        />
        <Input
          id="basis-quantity"
          label="Quantity"
          placeholder="—"
          defaultValue=""
          disabled
          inputMode="decimal"
        />
        <Select
          id="basis-objective"
          label="Objective"
          options={[
            { value: "max-net", label: "Maximize net realization" },
          ]}
          defaultValue="max-net"
          disabled
        />
      </div>
      <p className="mt-3 text-[12px] leading-4 text-muted">
        Net realization is calculated from observed prices and named cost
        assumptions. No route basis is loaded yet.
      </p>
    </section>
  );
}
