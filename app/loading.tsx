import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading page">
      <div className="mb-6 space-y-2">
        <Skeleton className="h-6 w-56" />
        <Skeleton className="h-3 w-80" />
      </div>
      <div className="mb-4 rounded-panel border border-border bg-surface p-5">
        <Skeleton lines={3} />
      </div>
      <div className="mb-4 rounded-panel border border-border bg-surface">
        <div className="flex divide-x divide-border">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="flex-1 space-y-3 px-5 py-4">
              <Skeleton className="h-2.5 w-24" />
              <Skeleton className="h-6 w-16" />
              <Skeleton className="h-2.5 w-28" />
            </div>
          ))}
        </div>
      </div>
      <div className="rounded-panel border border-border bg-surface p-5">
        <Skeleton lines={6} />
      </div>
    </div>
  );
}
