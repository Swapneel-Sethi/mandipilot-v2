"use client";

import { useSearchParams } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";

const MAX_LENGTH = 320;

export function CommandBar() {
  const searchParams = useSearchParams();
  const requested = searchParams.get("prompt") ?? "";
  const [value, setValue] = useState(requested.slice(0, MAX_LENGTH));
  const [notice, setNotice] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!value.trim()) {
      return;
    }

    setNotice(
      "No verified market snapshot is loaded. MandiPilot will not calculate or invent a recommendation without observed market data.",
    );
  }

  return (
    <div>
      <form ref={formRef} onSubmit={handleSubmit}>
        <label
          htmlFor="decision-request"
          className="mb-1.5 block text-[12px] font-medium leading-4 text-ink-soft"
        >
          What are you trying to sell or decide?
        </label>
        <textarea
          id="decision-request"
          value={value}
          maxLength={MAX_LENGTH}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              event.preventDefault();
              formRef.current?.requestSubmit();
            }
          }}
          aria-describedby="decision-request-help decision-request-count"
          placeholder="I have 10 tonnes of onions in Nashik and want to maximize my expected realization."
          className="min-h-[88px] w-full resize-y rounded-control border border-border bg-surface px-3 py-2.5 text-[13px] leading-[18px] text-ink placeholder:text-muted focus:border-action"
        />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <p
            id="decision-request-help"
            className="max-w-[52ch] text-[12px] leading-4 text-muted"
          >
            Include commodity, quantity, origin and objective. Ctrl/Cmd + Enter
            submits.
          </p>
          <div className="flex items-center gap-3">
            <span
              id="decision-request-count"
              className="tnum text-[12px] leading-4 text-muted"
            >
              {value.length} / {MAX_LENGTH}
            </span>
            <Button type="submit" disabled={!value.trim()}>
              Analyze
            </Button>
          </div>
        </div>
      </form>

      {notice ? (
        <Callout tone="info" role="status" className="mt-4" title="Analysis unavailable">
          {notice}
        </Callout>
      ) : null}
    </div>
  );
}
