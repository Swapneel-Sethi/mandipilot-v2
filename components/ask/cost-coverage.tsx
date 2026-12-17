import type { ExpandedCostItem } from "@/lib/guided/expanded-estimate";
import { formatPaiseAsRupees } from "@/lib/format-money";

export function CostCoverage({ items, defaultOpen = false }: { items: ExpandedCostItem[]; defaultOpen?: boolean }) {
  const labels = { included: "Included in planning net", included_in_other: "Combined / overlap", conditional: "Illustrative alternative, not deducted", buyer_borne: "Buyer-borne, not deducted", unknown: "Unknown, not deducted" } as const;
  return <details open={defaultOpen} className="mt-3 w-full text-left text-xs leading-5 text-muted">
    <summary className="cursor-pointer font-medium text-action-strong">See all 18 cost considerations and sources</summary>
    <ul className="mt-2 space-y-2">
      {items.map(item => <li key={item.id}><strong className="text-ink">{item.label}: {labels[item.treatment]}{item.amountPaise === null ? "" : ` — ₹${formatPaiseAsRupees(item.amountPaise)}`}</strong>. {item.note} {item.sourceUrl && <a className="underline" href={item.sourceUrl} target="_blank" rel="noreferrer">Source</a>}</li>)}
    </ul>
  </details>;
}
