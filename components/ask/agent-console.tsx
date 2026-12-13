"use client";

import { useCallback, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { AgentTrace, type AgentTraceItem } from "@/components/agent/agent-trace";
import { RunStatus } from "@/components/agent/run-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Panel } from "@/components/ui/panel";
import { saveDecisionArtifact } from "@/components/decision/artifact-storage";
import {
  formatKilometres,
  formatPaiseAsRupees,
  formatPaisePerKgAsRupees,
} from "@/lib/format-money";

const MAX_PROMPT_LENGTH = 1000;

type ConsoleState = "idle" | "running" | "complete" | "failed";

type AgentStreamEvent = {
  type: string;
  toolName?: string;
  label?: string;
  callId?: string;
  ok?: boolean;
  text?: string;
  display?: Record<string, unknown>;
  previousResponseId?: string | null;
  decisionArtifactId?: string | null;
  decisionLink?: string | null;
  decisionArtifact?: unknown;
  message?: string;
  code?: string;
};

type RunSummary = {
  id: number;
  prompt: string;
  text: string;
  decisionArtifactId: string | null;
  decisionLink: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function PaiseValue({ paise }: { paise: number | null }) {
  if (paise === null) {
    return <span className="text-muted">Unavailable</span>;
  }
  return <span>₹{formatPaiseAsRupees(paise)}</span>;
}

function PerKgValue({ paise }: { paise: number | null }) {
  if (paise === null) {
    return <span className="text-muted">Unavailable</span>;
  }
  return <span>₹{formatPaisePerKgAsRupees(paise)}</span>;
}

/**
 * Replaces "the deterministic value" placeholders in model prose with real
 * values from the deterministic comparison display. Rejects (returns null)
 * if any placeholder remains unreplaced, so the caller can fall back to a
 * fully deterministic explanation.
 */
function fillPlaceholders(
  text: string,
  comparisonDisplay: Record<string, unknown> | null,
): { text: string; ok: boolean } {
  if (!comparisonDisplay) {
    return { text: text.replace(/the deterministic value/g, "[value]"), ok: false };
  }

  const price = numberOrNull(comparisonDisplay.pricePaisePerQtl);
  const netRealization = numberOrNull(comparisonDisplay.netRealizationPaise);
  const netPerKg = numberOrNull(comparisonDisplay.netPerKgPaise);
  const distance = numberOrNull(comparisonDisplay.distanceMetres);
  const observationDate = stringOrNull(comparisonDisplay.observationDate);
  const snapshotCapturedAt = stringOrNull(comparisonDisplay.snapshotCapturedAt);
  const sellerCost = numberOrNull(comparisonDisplay.totalSellerBorneCostPaise);
  const buyerCost = numberOrNull(comparisonDisplay.totalBuyerBorneCostPaise);

  const candidates = Array.isArray(comparisonDisplay.candidates)
    ? (comparisonDisplay.candidates as Array<Record<string, unknown>>)
    : [];

  // Ordered replacement values, matching typical model text structure.
  const replacements: string[] = [];

  if (netRealization !== null) replacements.push(formatPaiseAsRupees(netRealization));
  if (netPerKg !== null) replacements.push(formatPaisePerKgAsRupees(netPerKg));
  // Quantity and commodity are not in comparison display; leave for fallback.
  if (price !== null) replacements.push(formatPaiseAsRupees(price));
  if (distance !== null) replacements.push(`${formatKilometres(distance)} km`);

  // Gap values from ranked candidates.
  if (candidates.length >= 2) {
    const winnerNet = numberOrNull(candidates[0].netRealizationPaise);
    const runnerUpNet = numberOrNull(candidates[1].netRealizationPaise);
    if (winnerNet !== null && runnerUpNet !== null) {
      replacements.push(formatPaiseAsRupees(winnerNet - runnerUpNet));
    }
    const winnerNetPerKg = numberOrNull(candidates[0].netPerKgPaise);
    const runnerUpNetPerKg = numberOrNull(candidates[1].netPerKgPaise);
    if (winnerNetPerKg !== null && runnerUpNetPerKg !== null) {
      replacements.push(formatPaisePerKgAsRupees(winnerNetPerKg - runnerUpNetPerKg));
    }
  }

  if (observationDate) replacements.push(observationDate);
  if (snapshotCapturedAt) replacements.push(snapshotCapturedAt);

  // Commission percentage from candidates (if available).
  // Commission is stored as assumption value in basis points; not directly in
  // candidate records, so we skip it here and let it fall through to "[value]".

  let replIndex = 0;
  let result = text;
  result = result.replace(/the deterministic value/g, () => {
    if (replIndex < replacements.length) {
      return replacements[replIndex++];
    }
    return "__UNREPLACED__";
  });

  // If any placeholder remains unreplaced, reject the text.
  if (result.includes("the deterministic value") || result.includes("__UNREPLACED__")) {
    return { text, ok: false };
  }

  return { text: result, ok: true };
}

/**
 * Deterministic fallback explanation built entirely from tool output.
 * Used when model prose contains unreplaced "the deterministic value" tokens.
 */
function answerPlaceholder(comparisonDisplay: Record<string, unknown> | null): string {
  if (!comparisonDisplay) {
    return "Deterministic comparison unavailable. No recommendation can be shown.";
  }

  const destinationName = stringOrNull(comparisonDisplay.destinationMarketName) ?? "Unknown market";
  const price = numberOrNull(comparisonDisplay.pricePaisePerQtl);
  const netRealization = numberOrNull(comparisonDisplay.netRealizationPaise);
  const netPerKg = numberOrNull(comparisonDisplay.netPerKgPaise);
  const sellerCost = numberOrNull(comparisonDisplay.totalSellerBorneCostPaise);
  const distance = numberOrNull(comparisonDisplay.distanceMetres);
  const observationDate = stringOrNull(comparisonDisplay.observationDate);
  const evidenceLevel = stringOrNull(comparisonDisplay.evidenceLevel);

  const candidates = Array.isArray(comparisonDisplay.candidates)
    ? (comparisonDisplay.candidates as Array<Record<string, unknown>>)
    : [];

  const lines: string[] = [];
  lines.push(
    `${destinationName} ranks first with seller net realization of ₹${formatPaiseAsRupees(
      netRealization ?? 0,
    )} at ₹${formatPaiseAsRupees(price ?? 0)}/quintal, ` +
      `over ${formatKilometres(distance ?? 0)} km (straight-line estimate).`,
  );
  if (sellerCost !== null) {
    lines.push(`Seller borne costs: ₹${formatPaiseAsRupees(sellerCost)}.`);
  }
  if (netPerKg !== null) {
    lines.push(`Net per kg: ₹${formatPaisePerKgAsRupees(netPerKg)}.`);
  }
  if (observationDate) {
    lines.push(`Price observation date: ${observationDate}.`);
  }
  if (evidenceLevel) {
    lines.push(`Evidence grade: ${evidenceLevel}.`);
  }
  lines.push(
    "Buyer borne charges are shown separately and never deducted from seller net realization. " +
      "Distance is a straight-line Haversine estimate, not road routing.",
  );

  return lines.join(" ");
}

export function AgentConsole() {
  const [prompt, setPrompt] = useState("");
  // The question currently being answered. A ref is used because the completion
  // handler runs from a stream callback where `prompt` state may already have
  // been replaced by a newer question.
  const activePrompt = useRef("");
  const [state, setState] = useState<ConsoleState>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [answer, setAnswer] = useState("");
  const [filledAnswer, setFilledAnswer] = useState("");
  const [trace, setTrace] = useState<AgentTraceItem[]>([]);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [previousResponseId, setPreviousResponseId] = useState<string | null>(null);
  const [previousDecisionArtifact, setPreviousDecisionArtifact] = useState<
    Record<string, unknown> | null
  >(null);
  const [comparisonDisplay, setComparisonDisplay] = useState<Record<
    string,
    unknown
  > | null>(null);
  const [provenanceDisplay, setProvenanceDisplay] = useState<Record<
    string,
    unknown
  > | null>(null);
  const [scenarioDisplay, setScenarioDisplay] = useState<Record<
    string,
    unknown
  > | null>(null);
  const runCounter = useRef(0);
  const formRef = useRef<HTMLFormElement>(null);

  const parseEvents = useCallback((chunk: string): AgentStreamEvent[] => {
    const events: AgentStreamEvent[] = [];
    for (const block of chunk.split(/\r?\n\r?\n/)) {
      const dataLine = block
        .split(/\r?\n/)
        .find((line) => line.startsWith("data:"));
      if (dataLine === undefined) {
        continue;
      }
      const raw = dataLine.slice(5).trim();
      if (raw.length === 0) {
        continue;
      }
      try {
        const parsed: unknown = JSON.parse(raw);
        if (isRecord(parsed)) {
          events.push(parsed as AgentStreamEvent);
        }
      } catch {
        // Malformed transport lines are ignored; the stream still emits an error.
      }
    }
    return events;
  }, []);

  function resetRun() {
    setState("running");
    setMessage(null);
    setAnswer("");
    setTrace([]);
    setComparisonDisplay(null);
    setProvenanceDisplay(null);
    setScenarioDisplay(null);
  }

  function handleEvent(event: AgentStreamEvent) {
    if (event.type === "tool_call_started") {
      const callId = event.callId ?? `tool_${Math.random().toString(36).slice(2)}`;
      setTrace((current) => [
        ...current,
        {
          id: callId,
          label: event.label ?? "Running deterministic tool",
          status: "active",
          detail: "Deterministic MandiPilot tool",
        },
      ]);
      return;
    }

    if (event.type === "tool_result") {
      const callId = event.callId;
      const display = event.display ?? {};
      const displayKind = typeof display.kind === "string" ? display.kind : null;
      const detail =
        displayKind === "unavailable"
          ? stringOrNull(display.reason) ?? "Unavailable"
          : typeof display.toolName === "string"
            ? `Tool output verified: ${display.toolName}`
            : "Tool output verified";

      setTrace((current) =>
        current.map((item) =>
          item.id === callId
            ? {
                ...item,
                status: event.ok === false ? "failed" : "done",
                detail,
              }
            : item,
        ),
      );

      if (event.ok !== false) {
        if (display.toolName === "compare_routes") {
          setComparisonDisplay(display);
        }
        if (display.toolName === "get_provenance") {
          setProvenanceDisplay(display);
        }
        if (display.toolName === "run_scenario") {
          setScenarioDisplay(display);
        }
      }
      return;
    }

    if (event.type === "text_delta") {
      setAnswer((current) => current + (event.text ?? ""));
      return;
    }

    if (event.type === "completion") {
      runCounter.current += 1;
      const run: RunSummary = {
        id: runCounter.current,
        prompt: activePrompt.current,
        text: event.text ?? "",
        decisionArtifactId: event.decisionArtifactId ?? null,
        decisionLink: event.decisionLink ?? null,
      };
      setRuns((current) => [run, ...current]);
      setState("complete");
      setMessage(null);
      setPreviousResponseId(event.previousResponseId ?? null);

      // Fill deterministic values into model prose before showing it.
      const filled = fillPlaceholders(
        event.text ?? "",
        isRecord(comparisonDisplay) ? comparisonDisplay : null,
      );
      setAnswer(filled.text);
      setFilledAnswer(filled.ok ? filled.text : answerPlaceholder(comparisonDisplay));

      if (isRecord(event.decisionArtifact)) {
        setPreviousDecisionArtifact(event.decisionArtifact);
        // The Decision Artifact page reads browser storage, so a completed run
        // must persist its own artifact. Without this the "Open decision
        // artifact" link resolves to "artifact not found".
        try {
          if (typeof window !== "undefined" && window.localStorage) {
            saveDecisionArtifact(event.decisionArtifact, window.localStorage);
          }
        } catch {
          // Storage can be unavailable or full. The link still renders and the
          // artifact remains verifiable from the run itself.
        }
      }
      setTrace((current) =>
        current.map((item) =>
          item.status === "active" ? { ...item, status: "done" } : item,
        ),
      );
      return;
    }

    if (event.type === "error") {
      setState("failed");
      setMessage(event.message ?? "Agent request failed");
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = prompt.trim();
    if (trimmed.length === 0) {
      return;
    }

    await submitPrompt(trimmed);
  }

  async function submitPrompt(trimmed: string) {
    activePrompt.current = trimmed;
    resetRun();

    let response: Response;
    try {
      response = await fetch("/api/agent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: trimmed,
          ...(previousResponseId === null ? {} : { previousResponseId }),
          ...(previousDecisionArtifact === null
            ? {}
            : { previousDecisionArtifact }),
        }),
      });
    } catch {
      setState("failed");
      setMessage("Agent request failed before the stream opened");
      return;
    }

    if (!response.ok || response.body === null) {
      setState("failed");
      setMessage(`Agent request failed with status ${String(response.status)}`);
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        const boundary = buffer.lastIndexOf("\n\n");
        if (boundary === -1) {
          continue;
        }
        const complete = buffer.slice(0, boundary + 2);
        buffer = buffer.slice(boundary + 2);
        for (const parsed of parseEvents(complete)) {
          handleEvent(parsed);
        }
      }
    } catch {
      setState("failed");
      setMessage("Agent stream failed before completion");
    }
  }

  const decisionId = stringOrNull(comparisonDisplay?.decisionId);
  const decisionLink = stringOrNull(comparisonDisplay?.decisionLink);
  const destinationName = stringOrNull(
    comparisonDisplay?.destinationMarketName,
  );
  const destinationId = stringOrNull(
    comparisonDisplay?.destinationMarketId,
  );
  const netRealization = numberOrNull(comparisonDisplay?.netRealizationPaise);
  const netPerKg = numberOrNull(comparisonDisplay?.netPerKgPaise);
  const sellerCost = numberOrNull(
    comparisonDisplay?.totalSellerBorneCostPaise,
  );
  const buyerCost = numberOrNull(
    comparisonDisplay?.totalBuyerBorneCostPaise,
  );
  const price = numberOrNull(comparisonDisplay?.pricePaisePerQtl);
  const distance = numberOrNull(comparisonDisplay?.distanceMetres);
  const evidenceLevel = stringOrNull(comparisonDisplay?.evidenceLevel);
  const observationDate = stringOrNull(comparisonDisplay?.observationDate);
  const snapshotCapturedAt = stringOrNull(
    comparisonDisplay?.snapshotCapturedAt,
  );
  // The full ranked candidate set from the same deterministic comparison the
  // artifact was built from. Used only for display; no value is recomputed.
  const candidates: Array<Record<string, unknown>> = Array.isArray(
    comparisonDisplay?.candidates,
  )
    ? (comparisonDisplay.candidates as Array<Record<string, unknown>>)
    : [];

  return (
    <div className="grid gap-4 min-[1200px]:grid-cols-12">
      <div className="min-[1200px]:col-span-8 min-[1200px]:col-start-1 space-y-4">
        <Panel>
          <form ref={formRef} onSubmit={handleSubmit}>
            <label
              htmlFor="agent-request"
              className="mb-1.5 block text-[12px] font-medium leading-4 text-ink-soft"
            >
              What are you trying to sell or decide?
            </label>
            <textarea
              id="agent-request"
              value={prompt}
              maxLength={MAX_PROMPT_LENGTH}
              onChange={(event) => setPrompt(event.target.value)}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                  event.preventDefault();
                  formRef.current?.requestSubmit();
                }
              }}
              aria-describedby="agent-request-help agent-request-count"
              placeholder="I have 10 tonnes of onions in Nashik. Where should I sell?"
              className="min-h-[88px] w-full resize-y rounded-control border border-border bg-surface px-3 py-2.5 text-[13px] leading-[18px] text-ink placeholder:text-muted focus:border-action"
            />
            <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
              <p
                id="agent-request-help"
                className="max-w-[52ch] text-[12px] leading-4 text-muted"
              >
                The agent calls deterministic MandiPilot tools. It never becomes
                the numeric authority. Ctrl/Cmd + Enter submits.
              </p>
              <div className="flex items-center gap-3">
                <span
                  id="agent-request-count"
                  className="tnum text-[12px] leading-4 text-muted"
                >
                  {prompt.length} / {MAX_PROMPT_LENGTH}
                </span>
                <Button
                  type="submit"
                  disabled={state === "running" || prompt.trim().length === 0}
                >
                  {state === "running" ? "Analyzing" : "Analyze"}
                </Button>
              </div>
            </div>
          </form>

          <div className="mt-3">
            <RunStatus
              state={
                state === "complete"
                  ? "complete"
                  : state === "running"
                    ? "running"
                    : state === "failed"
                      ? "failed"
                      : "idle"
              }
              message={message ?? undefined}
            />
          </div>
        </Panel>

        {state === "failed" ? (
          <Callout role="alert" tone="danger" title="Agent request failed">
            {message ?? "Agent request failed"}
          </Callout>
        ) : null}

        <Panel
          title="Agent answer"
          description="Model explanation only. Authoritative figures are received from deterministic tools."
        >
          {answer.trim().length === 0 ? (
            <p className="text-[13px] leading-[18px] text-muted">
              No agent response yet.
            </p>
          ) : (
            <ul className="max-h-[420px] space-y-2 overflow-y-auto text-[13px] leading-[18px] text-ink">
              {filledAnswer
                .split(/\r?\n/)
                .map((line) =>
                  line
                    .replace(/^[-•*]\s*/, "")
                    .replace(/^#+\s*/, "")
                    .replace(/\*\*/g, "")
                    .trim(),
                )
                .filter((line) => line.length > 0)
                .map((line, index) => (
                  <li key={`${String(index)}-${line.slice(0, 24)}`} className="flex gap-2">
                    <span aria-hidden="true" className="text-action">
                      •
                    </span>
                    <span className="min-w-0">{line}</span>
                  </li>
                ))}
            </ul>
          )}
        </Panel>

        {candidates.length < 2 ? null : (
          <Panel
            title="Why this market won"
            description="Every candidate the deterministic engine evaluated, ranked by seller net realization. The winner is the mathematically highest net realization after seller borne costs. No value here is written by the model."
          >
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-border">
                    <th scope="col" className="type-meta py-2 pr-3 text-muted">
                      Rank
                    </th>
                    <th scope="col" className="type-meta py-2 pr-3 text-muted">
                      Market
                    </th>
                    <th
                      scope="col"
                      className="type-meta py-2 pr-3 text-right text-muted"
                    >
                      Price / qtl
                    </th>
                    <th
                      scope="col"
                      className="type-meta py-2 pr-3 text-right text-muted"
                    >
                      Seller costs
                    </th>
                    <th
                      scope="col"
                      className="type-meta py-2 pr-3 text-right text-muted"
                    >
                      Buyer costs
                    </th>
                    <th
                      scope="col"
                      className="type-meta py-2 pr-3 text-right text-muted"
                    >
                      Net realization
                    </th>
                    <th
                      scope="col"
                      className="type-meta py-2 pr-3 text-right text-muted"
                    >
                      Net / kg
                    </th>
                    <th scope="col" className="type-meta py-2 text-right text-muted">
                      Distance
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {candidates.map((candidate, index) => {
                    const rank = numberOrNull(candidate.rank) ?? index + 1;
                    const isWinner = rank === 1;
                    const candidateDistance = numberOrNull(
                      candidate.distanceMetres,
                    );
                    return (
                      <tr
                        key={stringOrNull(candidate.marketId) ?? String(index)}
                        className={
                          isWinner
                            ? "border-b border-border bg-action-tint"
                            : "border-b border-border"
                        }
                      >
                        <td className="tnum py-2 pr-3 text-[13px] text-ink">
                          {rank}
                        </td>
                        <td className="py-2 pr-3 text-[13px] text-ink">
                          {stringOrNull(candidate.marketName)
                            ?.replace(/Frui/g, "Fruit") ?? "Unavailable"}
                          {isWinner ? (
                            <span className="ml-2 text-[11px] font-medium text-action-strong">
                              Winner
                            </span>
                          ) : null}
                        </td>
                        <td className="tnum py-2 pr-3 text-right text-[13px] text-ink">
                          <PaiseValue
                            paise={numberOrNull(candidate.pricePaisePerQtl)}
                          />
                        </td>
                        <td className="tnum py-2 pr-3 text-right text-[13px] text-ink">
                          <PaiseValue
                            paise={numberOrNull(candidate.sellerCostPaise)}
                          />
                        </td>
                        <td className="tnum py-2 pr-3 text-right text-[13px] text-ink">
                          <PaiseValue
                            paise={numberOrNull(candidate.buyerCostPaise)}
                          />
                        </td>
                        <td className="tnum py-2 pr-3 text-right text-[13px] font-medium text-ink">
                          <PaiseValue
                            paise={numberOrNull(candidate.netRealizationPaise)}
                          />
                        </td>
                        <td className="tnum py-2 pr-3 text-right text-[13px] text-ink">
                          <PerKgValue
                            paise={numberOrNull(candidate.netPerKgPaise)}
                          />
                        </td>
                        <td className="tnum py-2 text-right text-[13px] text-ink">
                          {candidateDistance === null
                            ? "Unavailable"
                            : `${formatKilometres(candidateDistance)} km`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-[12px] leading-4 text-muted">
              Buyer borne charges are shown for completeness and are never
              deducted from seller net realization. Distance is a straight-line
              Haversine estimate between validated coordinates, not road
              distance.
            </p>
          </Panel>
        )}

        {comparisonDisplay === null ? null : (
          <Panel
            title="Recommended route"
            description="Highest seller net realization in this candidate set (not across all markets)."
            action={
              decisionLink === null ? null : (
                <Link
                  href={decisionLink}
                  className="text-[13px] font-medium leading-5 text-action-strong hover:underline"
                >
                  Open decision artifact
                </Link>
              )
            }
          >
            <p className="type-kpi text-ink">
              {destinationName ?? "Unavailable"}
            </p>
            {destinationId === null ? null : (
              <p className="mt-1 break-all text-[12px] leading-4 text-muted">
                {destinationId}
              </p>
            )}

            <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-4 border-t border-border pt-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <dt className="type-meta text-muted">Observed price</dt>
                <dd className="tnum type-metric mt-1 text-ink">
                  {price === null ? (
                    <span className="text-muted">Unavailable</span>
                  ) : (
                    <>
                      ₹{formatPaiseAsRupees(price)}
                      <span className="ml-1 text-[12px] text-muted">
                        /quintal
                      </span>
                    </>
                  )}
                </dd>
              </div>
              <div>
                <dt className="type-meta text-muted">Seller borne costs</dt>
                <dd className="tnum type-metric mt-1 text-ink">
                  <PaiseValue paise={sellerCost} />
                </dd>
              </div>
              <div>
                <dt className="type-meta text-muted">Buyer borne costs</dt>
                <dd className="tnum type-metric mt-1 text-ink">
                  <PaiseValue paise={buyerCost} />
                </dd>
              </div>
              <div>
                <dt className="type-meta text-muted">Net realization</dt>
                <dd className="tnum type-metric mt-1 text-ink">
                  <PaiseValue paise={netRealization} />
                </dd>
              </div>
              <div>
                <dt className="type-meta text-muted">Net per kg</dt>
                <dd className="tnum type-metric mt-1 text-ink">
                  <PerKgValue paise={netPerKg} />
                </dd>
              </div>
              <div>
                <dt className="type-meta text-muted">Distance</dt>
                <dd className="tnum type-metric mt-1 text-ink">
                  {distance === null ? (
                    <span className="text-muted">Unavailable</span>
                  ) : (
                    <>
                      {formatKilometres(distance)} km
                      <span className="ml-1 block text-[12px] text-muted">
                        Haversine estimate, not road routing
                      </span>
                    </>
                  )}
                </dd>
              </div>
              <div>
                <dt className="type-meta text-muted">Evidence grade</dt>
                <dd className="type-metric mt-1 text-ink">
                  {evidenceLevel ?? "Unavailable"}
                  {evidenceLevel === "low" && (
                    <span className="ml-2 text-[11px] text-muted">
                      (limited market coverage for this commodity)
                    </span>
                  )}
                  {evidenceLevel === "medium" && (
                    <span className="ml-2 text-[11px] text-muted">
                      (cross-market coverage available)
                    </span>
                  )}
                  {evidenceLevel === "high" && (
                    <span className="ml-2 text-[11px] text-muted">
                      (broad market coverage)
                    </span>
                  )}
                </dd>
              </div>
              <div>
                <dt className="type-meta text-muted">Snapshot date</dt>
                <dd className="tnum type-metric mt-1 text-ink">
                  {snapshotCapturedAt ?? observationDate ?? "Unavailable"}
                </dd>
              </div>
            </dl>

            {decisionId === null ? null : (
              <div className="mt-4 text-[12px] leading-4 text-muted flex items-center gap-2">
                Decision Artifact ID:{" "}
                <span className="break-all font-mono text-ink">{decisionId}</span>
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(decisionId ?? "");
                  }}
                  className="text-[11px] text-action-strong hover:underline"
                  title="Copy artifact ID"
                >
                  Copy
                </button>
              </div>
            )}
          </Panel>
        )}


        {scenarioDisplay === null ? null : (
          <Panel
            title="Scenario result"
            description="Temporary deterministic what-if. Baseline artifact is not mutated."
          >
            <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-3">
              <div>
                <dt className="type-meta text-muted">Baseline net realization</dt>
                <dd className="tnum type-metric mt-1 text-ink">
                  <PaiseValue
                    paise={numberOrNull(
                      scenarioDisplay.baselineNetRealizationPaise,
                    )}
                  />
                </dd>
              </div>
              <div>
                <dt className="type-meta text-muted">Scenario net realization</dt>
                <dd className="tnum type-metric mt-1 text-ink">
                  <PaiseValue
                    paise={numberOrNull(
                      scenarioDisplay.scenarioNetRealizationPaise,
                    )}
                  />
                </dd>
              </div>
              <div>
                <dt className="type-meta text-muted">Delta net realization</dt>
                <dd className="tnum type-metric mt-1 text-ink">
                  <PaiseValue
                    paise={numberOrNull(
                      scenarioDisplay.deltaNetRealizationPaise,
                    )}
                  />
                </dd>
              </div>
            </dl>
          </Panel>
        )}

        {provenanceDisplay === null ? null : (
          <Panel title="Provenance" description="Deterministic application provenance.">
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
              <dt className="type-meta text-muted">Snapshot date</dt>
              <dd className="text-[13px] text-ink">
                {stringOrNull(provenanceDisplay.snapshotCapturedAt) ??
                  "Unavailable"}
              </dd>
              <dt className="type-meta text-muted">Source ID</dt>
              <dd className="text-[13px] text-ink">
                {stringOrNull(provenanceDisplay.sourceId) ?? "Unavailable"}
              </dd>
              <dt className="type-meta text-muted">Snapshot SHA-256</dt>
              <dd className="break-all font-mono text-[11px] text-ink">
                {stringOrNull(provenanceDisplay.snapshotSha256) ?? "Unavailable"}
              </dd>
            </dl>
          </Panel>
        )}

        {runs.length === 0 ? null : (
          <Panel
            title="Ask history"
            description="Current browser session only. No economics are stored locally."
          >
            <ul className="divide-y divide-border">
              {runs.map((run) => (
                <li key={run.id} className="py-3 first:pt-0 last:pb-0">
                  <p className="text-[12px] leading-4 text-muted">{run.prompt}</p>
                  <p className="mt-1 whitespace-pre-wrap text-[13px] leading-[18px] text-ink">
                    {run.text.trim().length === 0 ? "No text returned" : run.text}
                  </p>
                  {run.decisionLink === null ? null : (
                    <Link
                      href={run.decisionLink}
                      className="mt-1 inline-block text-[12px] font-medium text-action-strong hover:underline"
                    >
                      Decision artifact {run.decisionArtifactId ?? ""}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>

      <div className="min-[1200px]:col-span-4 min-[1200px]:row-span-2">
        <AgentTrace
          items={trace}
          status={
            state === "complete"
              ? "complete"
              : state === "running"
                ? "running"
                : state === "failed"
                  ? "failed"
                  : "idle"
          }
        />
        <Panel
          title="Numeric authority"
          description="Runtime safeguard"
          className="mt-4"
        >
          <ul className="space-y-2 text-[13px] leading-[18px] text-ink-soft">
            <li>
              <Badge variant="outline">Observed</Badge> market prices, grades,
              observation dates, source IDs, and coordinates.
            </li>
            <li>
              <Badge variant="outline">Derived</Badge> costs, net realization,
              ranking, scenario values, and Decision Artifact IDs.
            </li>
            <li>
              Tool output is authoritative. The model text is an explanation and
              never replaces a tool value.
            </li>
          </ul>
        </Panel>
      </div>
    </div>
  );
}