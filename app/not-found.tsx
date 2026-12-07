import Link from "next/link";
import { buttonClassName } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Panel } from "@/components/ui/panel";

export default function NotFound() {
  return (
    <div className="py-6">
      <h1 className="type-page-title text-ink">Page not found</h1>
      <p className="mt-1 mb-4 max-w-[72ch] text-[13px] leading-[18px] text-muted">
        The requested route does not exist in MandiPilot v2.
      </p>
      <Panel>
        <EmptyState
          title="No such page"
          description="Check the address, or return to the overview to start from the current snapshot state."
          action={
            <Link href="/" className={buttonClassName()}>
              Back to overview
            </Link>
          }
        />
      </Panel>
    </div>
  );
}
