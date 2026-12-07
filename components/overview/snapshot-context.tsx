import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/ui/panel";

const rows = [
  { label: "Markets observed", value: "—" },
  { label: "Commodities", value: "—" },
  { label: "Source", value: "Not loaded" },
  { label: "Captured", value: "—" },
  { label: "Method", value: "—" },
  { label: "Freshness", value: "No snapshot" },
];

export function SnapshotContext() {
  return (
    <Panel
      title="Snapshot context"
      action={<Badge variant="outline">Unavailable</Badge>}
      className="h-full"
    >
      <dl className="divide-y divide-border">
        {rows.map((row) => (
          <div
            key={row.label}
            className="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0"
          >
            <dt className="text-[12px] leading-4 text-muted">{row.label}</dt>
            <dd className="tnum text-right text-[13px] leading-[18px] text-ink-soft">
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
      <Link
        href="/sources"
        className="mt-4 inline-flex text-[13px] font-medium leading-5 text-action-strong hover:underline"
      >
        Review provenance
      </Link>
    </Panel>
  );
}
