"use client";

import { useEffect } from "react";
import { ErrorState } from "@/components/ui/error-state";
import { Button } from "@/components/ui/button";

type ErrorPageProps = {
  error: Error & { digest?: string };
  reset: () => void;
};

export default function ErrorPage({ error, reset }: ErrorPageProps) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="py-6">
      <h1 className="type-page-title text-ink">Something went wrong</h1>
      <p className="mt-1 mb-4 max-w-[72ch] text-[13px] leading-[18px] text-muted">
        The page could not be rendered. No market data or decision result was
        produced.
      </p>
      <ErrorState
        title="Page failed to load"
        message="Retry the request. If the failure persists, the data layer may be unavailable."
        action={
          <Button size="sm" onClick={reset}>
            Try again
          </Button>
        }
      />
    </div>
  );
}
