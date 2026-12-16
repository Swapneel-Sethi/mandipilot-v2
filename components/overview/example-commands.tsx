import Link from "next/link";
import { ArrowRightIcon } from "@/components/icons";

export function ExampleCommands() {
  return (
    <section aria-labelledby="example-commands-heading" className="mt-6">
      <h2 id="example-commands-heading" className="type-section text-ink">
        Try a decision
      </h2>
      <p className="mt-1 text-[13px] leading-[18px] text-muted">Choose a commodity, quantity and origin district to compare markets.</p>
      <Link href="/ask" className="mt-4 inline-flex items-center gap-2 text-sm text-action-strong">Compare markets <ArrowRightIcon /></Link>
    </section>
  );
}
