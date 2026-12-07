import { cn } from "@/lib/cn";

type SkeletonProps = {
  className?: string;
  lines?: number;
};

export function Skeleton({ className, lines }: SkeletonProps) {
  if (lines && lines > 1) {
    return (
      <div aria-hidden="true" className={cn("space-y-2", className)}>
        {Array.from({ length: lines }).map((_, index) => (
          <div
            key={index}
            className={cn(
              "h-3 rounded-control bg-subtle-surface",
              index === lines - 1 ? "w-4/5" : "w-full",
            )}
          />
        ))}
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className={cn("h-3 rounded-control bg-subtle-surface", className)}
    />
  );
}
