"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

type Source = { title: string; url: string; snippet: string };

type LookupState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "done"; message: string; sources: Source[] };

type ChargeSourceLookupProps = {
  marketId: string;
  marketName: string;
};

/**
 * Offers published charge-schedule sources for one destination market.
 *
 * The lookup returns links only. No rate is read from a search result, and this
 * component never alters the artifact, the cost lines or the recommendation.
 */
export function ChargeSourceLookup({
  marketId,
  marketName,
}: ChargeSourceLookupProps) {
  const [state, setState] = useState<LookupState>({ kind: "idle" });

  async function lookup() {
    setState({ kind: "loading" });
    try {
      const response = await fetch("/api/market-charges", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ marketId }),
      });
      const body = (await response.json()) as {
        message?: string;
        sources?: Source[];
      };
      setState({
        kind: "done",
        message: body.message ?? "No sources returned.",
        sources: Array.isArray(body.sources) ? body.sources : [],
      });
    } catch {
      setState({
        kind: "done",
        message:
          "Source lookup failed. The charges shown above are unchanged and still sourced from the assumption registry.",
        sources: [],
      });
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={lookup}
          disabled={state.kind === "loading"}
          aria-label={`Find published charge schedule for ${marketName}`}
        >
          {state.kind === "loading"
            ? "Searching sources"
            : "Find published schedule"}
        </Button>
        <span className="text-[12px] leading-4 text-muted">
          Searches the web for this market&apos;s own charge schedule. Returns
          sources only; no rate is taken from a search result.
        </span>
      </div>

      {state.kind === "done" ? (
        <div className="mt-2" role="status" aria-live="polite">
          <p className="text-[12px] leading-[18px] text-muted">{state.message}</p>
          {state.sources.length > 0 ? (
            <ul className="mt-2 space-y-1.5">
              {state.sources.map((source) => (
                <li key={source.url} className="text-[12px] leading-4">
                  <a
                    className="break-all font-medium text-action-strong hover:underline"
                    href={source.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {source.title}
                  </a>
                  {source.snippet.length > 0 ? (
                    <span className="block text-muted">{source.snippet}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
