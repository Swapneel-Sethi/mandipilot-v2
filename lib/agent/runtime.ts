import { NVIDIA_BASE_URL, NVIDIA_DEFAULT_MODEL, streamNvidiaResponse } from "./nvidia.ts";
import {
  AGENT_TOOL_NAMES,
  executeAgentTool,
  listAgentTools,
} from "./tools.ts";
import {
  functionCallsFromResponse,
  resolveAdaptionConfig,
  streamAdaptionResponse,
  type AdaptionConfig,
  type AdaptionResponse,
  type AdaptionStreamHandlers,
} from "./adaption.ts";
import {
  DecisionArtifactSchema,
  type DecisionArtifact,
  verifyDecisionArtifact,
} from "../decision/artifact.ts";
import { formatPaiseAsRupees, formatPaisePerKgAsRupees, formatKilometres } from "../format-money.ts";

export const AGENT_SYSTEM_INSTRUCTIONS = [
  "You are the MandiPilot Ask orchestration and explanation layer.",
  "MandiPilot is an agricultural commerce decision interface, not a general chatbot.",
  "The deterministic MandiPilot tools are the only authority for prices, costs, distances, rankings, scenario values, break-even values, provenance, and Decision Artifact IDs.",
  "Never independently calculate or replace an authoritative value. You may explain, summarize, or compare values that a tool returned.",
  "If a tool returns unavailable data, say the value is unavailable. Never estimate, infer, or fabricate a missing authoritative value.",
  "Use concise, decision oriented, evidence first language.",
  "Distinguish observed market data from derived economics.",
  "Answer with short bullet points only, each starting with '- '. Lead with the recommended market and why it wins, then the runner-up gap, then any material assumption or limitation. No headings, no markdown tables, no bold markup, no long prose. The interface renders the full candidate comparison from the same tool output, so never restate every market in the text.",
  "Identify material assumptions and their scope. In normal recommendations show seller-borne charges only, not buyer-borne amounts. Still disclose material uncertainty if a charge may actually fall on the farmer; answer a direct question about buyer charges honestly.",
  "Never claim live pricing, real-time pricing, price prediction, future guaranteed realization, complete geographic coverage, road routing when only Haversine distance exists, or destination-specific charges when only model assumptions exist.",
  "Never call the model a financial authority.",
  "For a where-to-sell request follow this order exactly: first call search_markets with the commodityQuery, the origin district and limit 50. If that result holds at least 2 distinct eligible markets with validated coordinates sharing a commodity and grade, use it. Otherwise call search_markets exactly once more with the same commodityQuery, state Maharashtra, no district filter and limit 50, and use that result. Then call compare_routes once with originLocation set to the place the seller named, the commodityId from that result, and 2 to 4 destinationMarketIds taken from it, then answer from the returned values.",
  "Widen the search when fewer than two distinct eligible markets share the same commodity and grade; widening never moves the origin.",
  "Copy all market and commodity IDs exactly from search results. If a tool reports an unknown ID, correct it from those results instead of guessing. Choose destinations deterministically, never by intuition: take the first 4 rows of the search result, in the order returned, that have hasValidatedCoordinates true, share the same commodityId and grade, and are not the origin market. Pass exactly those destinationMarketIds so the same question always yields the same comparison.",
  "When the user names a place they are selling from, pass that place as originLocation. The seller's origin is a geographic location, not a market, and it does not need a price observation of its own. Never move the origin to a different market and never require the origin to price the commodity.",
  "Choose the commodity and variety whose observations actually exist at the destination markets. If one variety is priced only at the origin and not at any destination, compare the variety that destinations do price instead of returning unavailable.",
  "Call search_markets at most twice: the origin district search, then the single state wide fallback described above. If both return no rows, report that the data is unavailable instead of searching again.",
].join(" ");

export const AGENT_MAX_TOOL_STEPS = 8;

export const AGENT_COMPARE_GUIDANCE = [
  "Deterministic guidance from the MandiPilot runtime:",
  "Use only exact marketId and commodityId values copied from the search result, never invent or change IDs.",
  "For a where-to-sell request, if the district search has fewer than two distinct eligible markets with the same commodity and grade, search Maharashtra once without a district filter before comparing.",
  "Then call compare_routes using originLocation for the seller's named place, and 2 to 4 distinct eligible destinationMarketIds sharing a commodity and grade. Set priceSelection.grade to that grade.",
  "If there are fewer than two eligible markets after the state-wide search, explain that a comparison is unavailable. Never compare invented IDs.",
].join(" ");

export const AGENT_TOOL_LABELS = {
  search_markets: "Searching eligible markets",
  calculate_route: "Calculating route economics",
  compare_routes: "Comparing destinations",
  run_scenario: "Running deterministic scenario",
  get_assumptions: "Reading versioned assumptions",
  get_provenance: "Collecting provenance",
} as const;

export type AgentEvent =
  | { type: "request_started"; requestId: string }
  | {
      type: "tool_call_started";
      requestId: string;
      toolName: string;
      label: string;
      callId: string;
    }
  | {
      type: "tool_result";
      requestId: string;
      toolName: string;
      label: string;
      callId: string;
      ok: boolean;
      display: Record<string, unknown>;
    }
  | { type: "text_delta"; text: string }
  | {
      type: "completion";
      text: string;
      requestId: string;
      previousResponseId: string | null;
      authoritativeDisplays: Array<Record<string, unknown>>;
      decisionArtifactId: string | null;
      decisionLink: string | null;
      decisionArtifact: DecisionArtifact | null;
    }
  | {
      type: "error";
      message: string;
      code?: string;
    };

export type AgentRunRequest = {
  prompt: string;
  previousResponseId?: string;
  conversation?: Array<{ prompt: string; text: string }>;
  previousDecisionArtifact?: unknown;
};

export type AgentRunResult = {
  status: "completed" | "failed";
  text: string;
  previousResponseId: string | null;
  authoritativeDisplays: Array<Record<string, unknown>>;
  decisionArtifactId: string | null;
  decisionLink: string | null;
  decisionArtifact: DecisionArtifact | null;
};

export type AdaptionStreamClient = (
  config: AdaptionConfig,
  request: {
    model: string;
    instructions: string;
    input: unknown[];
    tools: unknown[];
    store: boolean;
    previous_response_id?: string;
    stream: true;
  },
  handlers: AdaptionStreamHandlers,
) => Promise<AdaptionResponse>;

type RunAgentOptions = AgentRunRequest & {
  emit: (event: AgentEvent) => void;
  client?: AdaptionStreamClient;
  env?: Record<string, string | undefined>;
  requestId?: string;
  maxToolSteps?: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeDisplay(display: unknown): Record<string, unknown> {
  return isRecord(display) ? display : {};
}

// Group only search-returned, coordinate-backed rows. This keeps a model from
// accidentally mixing varieties or fabricating identifiers when it asks the
// comparison engine to evaluate destinations.
function comparisonGroups(output: unknown): string {
  if (!isRecord(output) || !Array.isArray(output.rows)) return "";
  const groups = new Map<string, { commodityId: string; grade: string; markets: Map<string, string> }>();
  for (const row of output.rows) {
    if (!isRecord(row) || row.hasValidatedCoordinates !== true ||
        typeof row.commodityId !== "string" || typeof row.grade !== "string" ||
        typeof row.marketId !== "string" || typeof row.marketName !== "string") continue;
    const key = JSON.stringify([row.commodityId, row.grade]);
    const group = groups.get(key) ?? { commodityId: row.commodityId, grade: row.grade, markets: new Map() };
    group.markets.set(row.marketId, row.marketName);
    groups.set(key, group);
  }
  return JSON.stringify([...groups.values()].filter((group) => group.markets.size >= 2).map((group) => ({
    commodityId: group.commodityId,
    grade: group.grade,
    markets: [...group.markets].map(([marketId, marketName]) => ({ marketId, marketName })),
  })));
}

function deterministicFallbackText(
  artifact: DecisionArtifact,
): string {
  const winner =
    artifact.rankedCandidates.find(
      (candidate) =>
        candidate.route.destination.id ===
        artifact.recommendation.destinationMarketId,
    ) ?? artifact.rankedCandidates[0];
  const runnerUp =
    artifact.rankedCandidates.find((candidate) => candidate.rank === 2) ??
    null;

  const lines = [
    "Recommendation: " + winner.route.destination.name + ".",
    "Net realization: ₹" + formatPaiseAsRupees(winner.route.netRealizationPaise) +
      " for " + artifact.request.quantityKg.toLocaleString("en-IN") + " kg.",
    "Observed price: ₹" + formatPaiseAsRupees(winner.route.price.paisePerQtl) +
      "/quintal on " + winner.route.price.date + ".",
    "Seller borne costs: ₹" +
      formatPaiseAsRupees(winner.route.totalSellerBorneCostPaise) + ".",
    "Net per kg: ₹" +
      formatPaisePerKgAsRupees(winner.route.netPerKg.roundedPaise) + ".",
    "Distance: " + formatKilometres(winner.route.distance.metres) +
      " km (" +
      (winner.route.distance.method === "road_network" ? "road network" : "Haversine estimate") +
      ").",
  ];

  if (runnerUp !== null) {
    const gap =
      winner.route.netRealizationPaise - runnerUp.route.netRealizationPaise;
    lines.push(
      "Runner-up: " + runnerUp.route.destination.name +
        "; winner gap: ₹" + formatPaiseAsRupees(gap) + ".",
    );
  }

  if (artifact.evidence.level) {
    lines.push("Evidence grade: " + artifact.evidence.level + ".");
  }

  lines.push(
    "This answer is generated from the verified Decision Artifact produced by MandiPilot's deterministic comparison engine. The artifact remains the authoritative result.",
  );

  return lines.join(" ");
}
/**
 * Model prose is explanation only. Every numeric literal is replaced before it
 * reaches the browser, so a contradictory model sentence cannot be presented as
 * an authoritative result. Deterministic values are rendered separately from
 * tool displays.
 */
/**
 * Canonical MandiPilot identifiers are not numeric claims. They are the only
 * reference a reader can use to open an artifact, so they are preserved while
 * every real numeric literal is still replaced. The prefixes are matched from
 * their first character so a partially streamed id stays prefix stable and the
 * client can keep concatenating deltas without duplication.
 */
const PRESERVED_IDENTIFIER = /\b(?:mpd|mkt|cmd)[A-Za-z0-9_-]*/g;

export function sanitizeAgentExplanation(text: string): string {
  const preserved: string[] = [];
  const masked = text.replace(PRESERVED_IDENTIFIER, (match) => {
    preserved.push(match);
    return `\u0001${"x".repeat(preserved.length)}\u0001`;
  });

  const sanitized = masked.replace(
    /(?:\d[\d,]*(?:\.\d+)?|\.\d+)/g,
    "the deterministic value",
  );

  return sanitized.replace(/\u0001(x+)\u0001/g, (_match, run: string) =>
    preserved[run.length - 1] ?? "",
  );
}

function commonPrefixLength(left: string, right: string): number {
  const limit = Math.min(left.length, right.length);
  let index = 0;
  while (index < limit && left[index] === right[index]) {
    index += 1;
  }
  return index;
}

function failure(
  emit: (event: AgentEvent) => void,
  message: string,
  code?: string,
): AgentRunResult {
  emit({ type: "error", message, ...(code === undefined ? {} : { code }) });
  return {
    status: "failed",
    text: "",
    previousResponseId: null,
    authoritativeDisplays: [],
    decisionArtifactId: null,
    decisionLink: null,
    decisionArtifact: null,
  };
}

function newRequestId(): string {
  return `agent_${Math.random().toString(36).slice(2, 12)}`;
}

export async function runAgentTurn(options: RunAgentOptions): Promise<AgentRunResult> {
  const emit = options.emit;
  const requestId = options.requestId ?? newRequestId();
  const prompt = options.prompt.trim();
  if (prompt.length === 0) {
    return failure(emit, "A non-empty agent request is required", "INVALID_REQUEST");
  }

  emit({ type: "request_started", requestId });

  const environment = options.env ?? process.env;
  const nvidiaKey = environment.NVIDIA_API_KEY?.trim();
  const configResult = nvidiaKey
    ? { status: "ready" as const, config: { apiKey: nvidiaKey, baseUrl: NVIDIA_BASE_URL, model: environment.NVIDIA_MODEL?.trim() || NVIDIA_DEFAULT_MODEL } }
    : resolveAdaptionConfig(environment);
  if (configResult.status !== "ready") {
    if (configResult.status === "missing_api_key") {
      return failure(
        emit,
        "Agent runtime is not configured with the server side API key",
        "ADAPTION_API_KEY_MISSING",
      );
    }
    return failure(emit, "Agent runtime configuration is invalid", "INVALID_CONFIG");
  }

  const client = options.client ?? (nvidiaKey ? streamNvidiaResponse : streamAdaptionResponse);
  const maxToolSteps = options.maxToolSteps ?? AGENT_MAX_TOOL_STEPS;
  const tools = listAgentTools();

  const authoritativeDisplays: Array<Record<string, unknown>> = [];
  let decisionArtifactId: string | null = null;
  let decisionLink: string | null = null;
  let decisionArtifact: DecisionArtifact | null = null;
  const previousResponseId = options.previousResponseId ?? null;
  let finalResponseId: string | null = null;
  let finalText = "";
  let rawModelText = "";
  let streamedSafeText = "";

  const context = {
    lastComparison: null as unknown,
    lastComparisonRequest: null as unknown,
  };

  // Browser supplied artifacts may be transported, but they are never trusted
  // until the deterministic artifact verifier accepts them.
  if (options.previousDecisionArtifact !== undefined) {
    const previousVerification = verifyDecisionArtifact(
      options.previousDecisionArtifact,
    );
    if (!previousVerification.passed) {
      return failure(
        emit,
        "Previous Decision Artifact failed deterministic verification",
        "INVALID_PREVIOUS_ARTIFACT",
      );
    }
    const parsedArtifact = DecisionArtifactSchema.parse(
      options.previousDecisionArtifact,
    );
    context.lastComparison = parsedArtifact;
    decisionArtifact = parsedArtifact;
    decisionArtifactId = parsedArtifact.decisionId;
    decisionLink = `/decision/${parsedArtifact.decisionId}`;
  }

  // NVIDIA is stateless: a bounded client transcript supplies conversational
  // context only. It is not evidence; authoritative values still require tools.
  const prior = nvidiaKey ? (options.conversation ?? []).slice(-4) : [];
  const history: unknown[] = [
    ...prior.flatMap(turn => [
      { role: "user", content: turn.prompt.slice(0, 1000) },
      { role: "assistant", content: turn.text.slice(0, 4000) },
    ]),
    { role: "user", content: prompt },
  ];

  // Runtime enforcement state for deterministic termination.
  // The model must not be allowed to keep calling tools after a verified
  // comparison has already produced an authoritative Decision Artifact.
  let searchCallCount = 0;
  const searchFingerprints = new Set<string>();
  let comparisonCompleted = false;

  function searchFingerprint(args: unknown): string {
    try {
      return typeof args === "string" ? args : JSON.stringify(args);
    } catch {
      return String(args);
    }
  }

  for (let step = 0; step < maxToolSteps; step += 1) {
    const usePreviousResponseId = step === 0 ? previousResponseId ?? undefined : undefined;

    let response: AdaptionResponse;
    try {
      response = await client(
        configResult.config,
        {
          model: configResult.config.model,
          instructions: AGENT_SYSTEM_INSTRUCTIONS,
          input: history,
          tools,
          store: true,
          ...(usePreviousResponseId === undefined
            ? {}
            : { previous_response_id: usePreviousResponseId }),
          stream: true,
        },
        {
          onTextDelta: (text) => {
            rawModelText += text;
            const safeFull = sanitizeAgentExplanation(rawModelText);
            const suffix = safeFull.slice(
              commonPrefixLength(streamedSafeText, safeFull),
            );
            if (suffix.length > 0) {
              streamedSafeText = safeFull;
              emit({ type: "text_delta", text: suffix });
            }
          },
          onResponse: (nextResponse) => {
            finalResponseId = nextResponse.id;
          },
        },
      );
    } catch (error) {
      // Once a deterministic comparison has produced and verified a Decision
      // Artifact, the application can still complete the user request without
      // waiting indefinitely for model prose. The artifact remains the sole
      // authority; this text is only a deterministic explanation fallback.
      if (decisionArtifact !== null) {
        const fallbackText = deterministicFallbackText(decisionArtifact);
        const previousIdForFallback = finalResponseId ?? previousResponseId ?? null;
        emit({
          type: "completion",
          text: fallbackText,
          requestId,
          previousResponseId: previousIdForFallback,
          authoritativeDisplays,
          decisionArtifactId,
          decisionLink,
          decisionArtifact,
        });
        return {
          status: "completed",
          text: fallbackText,
          previousResponseId: previousIdForFallback,
          authoritativeDisplays,
          decisionArtifactId,
          decisionLink,
          decisionArtifact,
        };
      }

      if (error instanceof Error) {
        return failure(
          emit,
          `Agent request failed: ${error.message}`,
          "ADAPTION_REQUEST_FAILED",
        );
      }
      return failure(emit, "Agent request failed", "ADAPTION_REQUEST_FAILED");
    }

    finalText = sanitizeAgentExplanation(
      response.outputText.length > 0 ? response.outputText : rawModelText,
    );
    finalResponseId = response.id;

    const finalSuffix = finalText.slice(
      commonPrefixLength(streamedSafeText, finalText),
    );
    if (finalSuffix.length > 0) {
      streamedSafeText = finalText;
      emit({ type: "text_delta", text: finalSuffix });
    }

    let functionCalls;
    try {
      functionCalls = functionCallsFromResponse(response);
    } catch {
      return failure(
        emit,
        "Adaption returned a malformed function call",
        "MALFORMED_FUNCTION_CALL",
      );
    }

    if (functionCalls.length === 0) {
      break;
    }

    history.push(...response.output);

    let searchedAvailable = false;
    let eligibleGroups = "";

    for (const call of functionCalls) {
      const isKnown = AGENT_TOOL_NAMES.includes(
        call.name as (typeof AGENT_TOOL_NAMES)[number],
      );
      const label = isKnown
        ? AGENT_TOOL_LABELS[call.name as keyof typeof AGENT_TOOL_LABELS]
        : "Rejected unknown tool request";

      // Once a verified Decision Artifact exists, no further tool calls may
      // run in this turn. Reject remaining calls deterministically.
      if (comparisonCompleted) {
        emit({
          type: "tool_result",
          requestId,
          toolName: call.name,
          label,
          callId: call.callId,
          ok: false,
          display: {
            kind: "error",
            code: "COMPARISON_COMPLETED",
            toolName: call.name,
            message:
              "A verified Decision Artifact already exists for this turn. No further tool calls are executed.",
          },
        });
        history.push({
          type: "function_call_output",
          call_id: call.callId,
          output: JSON.stringify({
            status: "error",
            error: {
              code: "COMPARISON_COMPLETED",
              message:
                "A verified Decision Artifact already exists for this turn.",
            },
          }),
        });
        continue;
      }

      // Enforce at most two search_markets executions per turn and reject
      // identical repeated search requests deterministically.
      if (call.name === "search_markets") {
        if (searchCallCount >= 2) {
          emit({
            type: "tool_result",
            requestId,
            toolName: call.name,
            label,
            callId: call.callId,
            ok: false,
            display: {
              kind: "error",
              code: "SEARCH_LIMIT_REACHED",
              toolName: call.name,
              message:
                "Maximum search executions reached for this turn. No further search calls are executed.",
            },
          });
          history.push({
            type: "function_call_output",
            call_id: call.callId,
            output: JSON.stringify({
              status: "error",
              error: {
                code: "SEARCH_LIMIT_REACHED",
                message: "Maximum search executions reached for this turn.",
              },
            }),
          });
          continue;
        }
        const fingerprint = searchFingerprint(call.arguments);
        if (searchFingerprints.has(fingerprint)) {
          emit({
            type: "tool_result",
            requestId,
            toolName: call.name,
            label,
            callId: call.callId,
            ok: false,
            display: {
              kind: "error",
              code: "SEARCH_DUPLICATE",
              toolName: call.name,
              message:
                "Identical search request already executed for this turn.",
            },
          });
          history.push({
            type: "function_call_output",
            call_id: call.callId,
            output: JSON.stringify({
              status: "error",
              error: {
                code: "SEARCH_DUPLICATE",
                message:
                  "Identical search request already executed for this turn.",
              },
            }),
          });
          continue;
        }
        searchCallCount += 1;
        searchFingerprints.add(fingerprint);
      }

      emit({
        type: "tool_call_started",
        requestId,
        toolName: call.name,
        label,
        callId: call.callId,
      });

      let execution;
      try {
        execution = await executeAgentTool(call.name, call.arguments, {
          lastComparison: context.lastComparison as never,
          lastComparisonRequest: context.lastComparisonRequest as never,
        });
      } catch (error) {
        const code = isRecord(error) && "code" in error ? String(error.code) : "TOOL_EXECUTION_FAILED";
        const message = error instanceof Error ? error.message : "Tool execution failed";
        execution = {
          ok: false,
          display: { kind: "error", code, toolName: call.name },
          output: JSON.stringify({
            status: "error",
            error: { code, message },
          }),
        };
      }

      const display = safeDisplay(execution.display);
      authoritativeDisplays.push(display);
      emit({
        type: "tool_result",
        requestId,
        toolName: call.name,
        label,
        callId: call.callId,
        ok: execution.ok,
        display,
      });

      if (execution.authoritative?.decisionArtifact !== undefined) {
        const authoritativeArtifact = execution.authoritative.decisionArtifact;
        if (authoritativeArtifact !== null) {
          context.lastComparison = authoritativeArtifact;
          decisionArtifact = authoritativeArtifact;
          decisionArtifactId = authoritativeArtifact.decisionId;
          decisionLink = `/decision/${authoritativeArtifact.decisionId}`;
        }
      }
      if (execution.authoritative?.comparisonRequest !== undefined) {
        context.lastComparisonRequest =
          execution.authoritative.comparisonRequest;
      }

      if (execution.ok) {
        let parsedOutput: unknown;
        try {
          parsedOutput = JSON.parse(execution.output);
        } catch {
          parsedOutput = null;
        }

        if (
          call.name === "search_markets" &&
          isRecord(parsedOutput) &&
          parsedOutput.status === "available"
        ) {
          searchedAvailable = true;
          eligibleGroups = comparisonGroups(parsedOutput);
        }

        if (call.name === "compare_routes" && isRecord(parsedOutput)) {
          const artifact = parsedOutput.decisionArtifact;
          const request = parsedOutput.request;
          const parsedArtifact = DecisionArtifactSchema.safeParse(artifact);
          if (parsedArtifact.success) {
            comparisonCompleted = true;
            context.lastComparison = parsedArtifact.data;
            decisionArtifact = parsedArtifact.data;
            decisionArtifactId = parsedArtifact.data.decisionId;
            decisionLink =
              typeof parsedOutput.decisionLink === "string"
                ? parsedOutput.decisionLink
                : `/decision/${parsedArtifact.data.decisionId}`;

            // Deterministic terminal barrier: once compare_routes produces a
            // verified Decision Artifact, complete the turn immediately without
            // another model request or any later tool call from this response.
            const fallbackText = deterministicFallbackText(
              parsedArtifact.data,
            );
            const previousIdForFallback =
              finalResponseId ?? previousResponseId ?? null;
            emit({
              type: "completion",
              text: fallbackText,
              requestId,
              previousResponseId: previousIdForFallback,
              authoritativeDisplays,
              decisionArtifactId,
              decisionLink,
              decisionArtifact: parsedArtifact.data,
            });
            return {
              status: "completed",
              text: fallbackText,
              previousResponseId: previousIdForFallback,
              authoritativeDisplays,
              decisionArtifactId,
              decisionLink,
              decisionArtifact: parsedArtifact.data,
            };
          }
          if (isRecord(request)) {
            context.lastComparisonRequest = request;
          }
        }
      }

      history.push({
        type: "function_call_output",
        call_id: call.callId,
        output: execution.output,
      });
    }

    if (searchedAvailable && decisionArtifact === null) {
      history.push({ role: "user", content: AGENT_COMPARE_GUIDANCE });
      if (eligibleGroups) {
        history.push({ role: "user", content: `Coordinate-backed groups from the search results (exclude the origin if applicable): ${eligibleGroups}` });
      }
    }

    if (step === maxToolSteps - 1) {
      return failure(
        emit,
        "Agent tool loop limit reached before a final answer",
        "TOOL_LOOP_LIMIT",
      );
    }
  }

  const previousIdForNextTurn = finalResponseId ?? null;
  const result: AgentRunResult = {
    status: "completed",
    text: finalText,
    previousResponseId: previousIdForNextTurn,
    authoritativeDisplays,
    decisionArtifactId,
    decisionLink,
    decisionArtifact,
  };

  emit({
    type: "completion",
    text: finalText,
    requestId,
    previousResponseId: previousIdForNextTurn,
    authoritativeDisplays,
    decisionArtifactId,
    decisionLink,
    decisionArtifact,
  });

  return result;
}

export const agentToolLabels = AGENT_TOOL_LABELS;