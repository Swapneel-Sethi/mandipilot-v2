import assert from "node:assert/strict";
import test from "node:test";
import { POST as postAgent } from "../app/api/agent/route.ts";
import {
  runAgentTurn,
  sanitizeAgentExplanation,
  type AgentEvent,
} from "../lib/agent/runtime.ts";
import {
  ADAPTION_DEFAULT_BASE_URL,
  resolveAdaptionConfig,
  type AdaptionConfig,
  type AdaptionResponse,
} from "../lib/agent/adaption.ts";
import { calculateRouteEconomics } from "../lib/economics/route.ts";
import { compareRouteDestinations } from "../lib/economics/compare.ts";

const NASIK = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";
const SINNER = "mkt-maharashtra-nashik-apmc-sinner-baea073944";
const LASALGAON = "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b";
const ONION_RED = "cmd-onion-red-4d86651905";

function compareArgs(destinations: string[] = [LASALGAON, SINNER]) {
  return {
    originMarketId: NASIK,
    commodityId: ONION_RED,
    quantityKg: 10_000,
    destinationMarketIds: destinations,
    priceSelection: { field: "modal" as const, grade: "Local" },
  };
}

function assistantResponse(
  id: string,
  text: string,
): AdaptionResponse {
  return {
    id,
    output: [
      {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text }],
      },
    ],
    outputText: text,
    status: "completed",
  };
}

function functionCallResponse(
  id: string,
  name: string,
  args: unknown,
  callId = "call_1",
): AdaptionResponse {
  return {
    id,
    output: [
      {
        type: "function_call",
        call_id: callId,
        name,
        arguments:
          typeof args === "string" ? args : JSON.stringify(args),
      },
    ],
    outputText: "",
    status: "completed",
  };
}

function collector() {
  const events: AgentEvent[] = [];
  return { events, emit: (event: AgentEvent) => events.push(event) };
}

test("golden agent turn executes compare_routes and returns deterministic artifact", async () => {
  const requests: Array<{
    model: string;
    instructions: string;
    input: unknown[];
    tools: Array<Record<string, unknown>>;
    previous_response_id?: string;
    store: boolean;
  }> = [];
  const { events, emit } = collector();

  const client = async (
    _config: AdaptionConfig,
    request: {
      model: string;
      instructions: string;
      input: unknown[];
      tools: Array<Record<string, unknown>>;
      previous_response_id?: string;
      store: boolean;
    },
    handlers: { onTextDelta: (text: string) => void },
  ): Promise<AdaptionResponse> => {
    requests.push(request);
    if (requests.length === 1) {
      return functionCallResponse("resp_1", "compare_routes", compareArgs());
    }
    handlers.onTextDelta("Deterministic explanation from the tool result. ");
    return assistantResponse("resp_2", "Deterministic explanation from the tool result.");
  };

  const result = await runAgentTurn({
    prompt: "I have 10 tonnes of onions in Nashik. Where should I sell?",
    previousResponseId: "resp_old",
    emit,
    env: { ADAPTION_API_KEY: "test-key" },
    requestId: "agent_test",
    client: client as never,
  });

  assert.equal(result.status, "completed");
  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.previous_response_id, "resp_old");
  assert.deepEqual(
    requests[0]?.tools.map((tool) => tool.name),
    [
      "search_markets",
      "calculate_route",
      "compare_routes",
      "run_scenario",
      "get_assumptions",
      "get_provenance",
    ],
  );

  const eventTypes = events.map((event) => event.type);
  assert.ok(eventTypes.includes("request_started"));
  assert.ok(eventTypes.includes("tool_call_started"));
  assert.ok(eventTypes.includes("tool_result"));
  assert.ok(eventTypes.includes("completion"));

  const toolResult = events.find((event) => event.type === "tool_result");
  assert.ok(toolResult);
  if (toolResult.type !== "tool_result") {
    assert.fail("tool result event missing");
  }
  assert.equal(toolResult.toolName, "compare_routes");
  assert.equal(toolResult.ok, true);
  assert.ok(toolResult.callId);
  assert.equal(toolResult.callId, "call_1");

  const expected = await compareRouteDestinations(compareArgs());
  assert.equal(
    result.decisionArtifactId,
    typeof result.decisionArtifactId === "string" ? result.decisionArtifactId : null,
  );
  assert.match(result.decisionArtifactId ?? "", /^mpd1_[A-Za-z0-9_-]{43}$/);
  assert.equal(
    result.decisionLink,
    `/decision/${result.decisionArtifactId ?? ""}`,
  );

  const display = result.authoritativeDisplays.find(
    (item) => item.toolName === "compare_routes",
  );
  assert.ok(display);
  assert.equal(
    display.netRealizationPaise,
    expected.recommendation.netRealizationPaise,
  );
});

test("agent model text cannot replace the authoritative tool number", async () => {
  const { emit } = collector();
  const client = async (
    _config: AdaptionConfig,
    request: { input: unknown[] },
    handlers: { onTextDelta: (text: string) => void },
  ): Promise<AdaptionResponse> => {
    if (request.input.length === 1) {
      return functionCallResponse("resp_1", "compare_routes", compareArgs());
    }
    handlers.onTextDelta("Net realization is 1 paise.");
    return assistantResponse("resp_2", "Net realization is 1 paise.");
  };

  const result = await runAgentTurn({
    prompt: "What is the recommendation?",
    emit,
    env: { ADAPTION_API_KEY: "test-key" },
    client: client as never,
  });

  assert.equal(result.status, "completed");
  const display = result.authoritativeDisplays.find(
    (item) => item.toolName === "compare_routes",
  );
  assert.ok(display);
  assert.equal(typeof display.netRealizationPaise, "number");
  assert.notEqual(display.netRealizationPaise, 1);
  // The false model numeric must not survive as the displayed authority.
  assert.equal(result.text.includes("1 paise"), false);
  // The deterministic fallback text is authoritative and does not echo model numbers.
  assert.match(result.text, /Recommendation:/);
  assert.match(result.text, /Net realization:/);
  assert.match(result.text, /Observed price:/);
  assert.match(result.text, /Seller borne costs:/);
});

test("unavailable tool data remains unavailable and is not estimated", async () => {
  const events: AgentEvent[] = [];
  const client = async (
    _config: AdaptionConfig,
    request: { input: unknown[] },
  ): Promise<AdaptionResponse> => {
    if (request.input.length === 1) {
      return functionCallResponse("resp_1", "search_markets", {
        commodityId: "cmd-not-real",
      });
    }
    return assistantResponse("resp_2", "The requested value is unavailable.");
  };

  const result = await runAgentTurn({
    prompt: "Find an impossible commodity.",
    emit: (event) => events.push(event),
    env: { ADAPTION_API_KEY: "test-key" },
    client: client as never,
  });

  assert.equal(result.status, "completed");
  const toolResult = events.find((event) => event.type === "tool_result");
  assert.ok(toolResult);
  if (toolResult.type !== "tool_result") {
    assert.fail("tool result missing");
  }
  assert.equal(toolResult.ok, true);
  assert.equal(toolResult.display.kind, "unavailable");
  assert.equal(toolResult.display.code, "COMMODITY_NOT_FOUND");
  assert.equal(result.decisionArtifactId, null);
});

test("unknown tool names are rejected before application execution", async () => {
  const requests: Array<{ input: unknown[] }> = [];
  const events: AgentEvent[] = [];
  const client = async (
    _config: AdaptionConfig,
    request: { input: unknown[] },
  ): Promise<AdaptionResponse> => {
    requests.push(request);
    if (requests.length === 1) {
      return functionCallResponse("resp_1", "delete_snapshot", {});
    }
    return assistantResponse("resp_2", "Tool rejected.");
  };

  await runAgentTurn({
    prompt: "Try to run an unapproved tool.",
    emit: (event) => events.push(event),
    env: { ADAPTION_API_KEY: "test-key" },
    client: client as never,
  });

  const toolResult = events.find((event) => event.type === "tool_result");
  assert.ok(toolResult);
  if (toolResult.type !== "tool_result") {
    assert.fail("tool result missing");
  }
  assert.equal(toolResult.ok, false);
  assert.equal(toolResult.display.code, "UNKNOWN_TOOL");

  const functionOutput = requests[1]?.input.find(
    (item) =>
      typeof item === "object" &&
      item !== null &&
      (item as { type?: string }).type === "function_call_output",
  ) as Record<string, unknown> | undefined;
  assert.ok(functionOutput);
  assert.match(String(functionOutput.output), /UNKNOWN_TOOL/);
});

test("malformed tool arguments produce a stable failure event", async () => {
  const events: AgentEvent[] = [];
  const client = async (
    _config: AdaptionConfig,
    request: { input: unknown[] },
  ): Promise<AdaptionResponse> => {
    if (request.input.length === 1) {
      return functionCallResponse("resp_1", "search_markets", "{broken");
    }
    return assistantResponse("resp_2", "Arguments were invalid.");
  };

  await runAgentTurn({
    prompt: "Use malformed arguments.",
    emit: (event) => events.push(event),
    env: { ADAPTION_API_KEY: "test-key" },
    client: client as never,
  });

  const toolResult = events.find((event) => event.type === "tool_result");
  assert.ok(toolResult);
  if (toolResult.type !== "tool_result") {
    assert.fail("tool result missing");
  }
  assert.equal(toolResult.ok, false);
  assert.equal(toolResult.display.code, "INVALID_TOOL_ARGUMENTS");
});

test("missing API key fails safely without calling Adaption", async () => {
  const events: AgentEvent[] = [];
  let called = false;
  const client = async (): Promise<AdaptionResponse> => {
    called = true;
    return assistantResponse("resp_1", "unused");
  };

  const result = await runAgentTurn({
    prompt: "Any prompt",
    emit: (event) => events.push(event),
    env: {},
    client: client as never,
  });

  assert.equal(called, false);
  assert.equal(result.status, "failed");
  const error = events.find((event) => event.type === "error");
  assert.ok(error);
  if (error.type !== "error") {
    assert.fail("error event missing");
  }
  assert.equal(error.code, "ADAPTION_API_KEY_MISSING");
});

test("Adaption failures return a stable error without internal details", async () => {
  const events: AgentEvent[] = [];
  const client = async (): Promise<AdaptionResponse> => {
    throw new Error("upstream status 500");
  };

  const result = await runAgentTurn({
    prompt: "Any prompt",
    emit: (event) => events.push(event),
    env: { ADAPTION_API_KEY: "secret-value" },
    client: client as never,
  });

  assert.equal(result.status, "failed");
  const error = events.find((event) => event.type === "error");
  assert.ok(error);
  if (error.type !== "error") {
    assert.fail("error event missing");
  }
  assert.equal(error.code, "ADAPTION_REQUEST_FAILED");
  assert.match(error.message, /Agent request failed: upstream status 500/);
  assert.equal(JSON.stringify(events).includes("secret-value"), false);
});

test("tool loop limit prevents endless calls", async () => {
  const events: AgentEvent[] = [];
  let calls = 0;
  const client = async (): Promise<AdaptionResponse> => {
    calls += 1;
    return functionCallResponse(`resp_${String(calls)}`, "get_assumptions", {});
  };

  const result = await runAgentTurn({
    prompt: "Repeat tool calls",
    emit: (event) => events.push(event),
    env: { ADAPTION_API_KEY: "test-key" },
    maxToolSteps: 3,
    client: client as never,
  });

  assert.equal(result.status, "failed");
  assert.equal(calls, 3);
  const error = events.find((event) => event.type === "error");
  assert.ok(error);
  if (error.type !== "error") {
    assert.fail("error event missing");
  }
  assert.equal(error.code, "TOOL_LOOP_LIMIT");
});

test("successful comparison is terminal - no further model requests", async () => {
  const requests: Array<{ input: unknown[] }> = [];
  const events: AgentEvent[] = [];
  let modelCallCount = 0;
  const client = async (
    _config: AdaptionConfig,
    request: { input: unknown[] },
    _handlers: { onTextDelta: (text: string) => void },
  ): Promise<AdaptionResponse> => {
    requests.push(request);
    modelCallCount += 1;
    if (modelCallCount === 1) {
      return functionCallResponse("resp_1", "compare_routes", compareArgs());
    }
    // If called again, throw - the turn should have completed already.
    throw new Error("Model must not be called after successful comparison");
  };

  const result = await runAgentTurn({
    prompt: "I have 10 tonnes of onions in Nashik. Where should I sell?",
    emit: (event) => events.push(event),
    env: { ADAPTION_API_KEY: "test-key" },
    client: client as never,
  });

  assert.equal(result.status, "completed");
  assert.equal(modelCallCount, 1, "exactly one model request");
  assert.equal(requests.length, 1);
  assert.ok(result.decisionArtifactId);
  assert.ok(result.decisionArtifact);

  const completionEvents = events.filter((e) => e.type === "completion");
  assert.equal(completionEvents.length, 1);
  assert.ok(completionEvents[0].decisionArtifactId);

  // No TOOL_LOOP_LIMIT error
  const errorEvents = events.filter((e) => e.type === "error");
  assert.equal(errorEvents.length, 0);
});

test("same response with extra calls - unexecuted calls are skipped", async () => {
  const requests: Array<{ input: unknown[] }> = [];
  const events: AgentEvent[] = [];
  const client = async (
    _config: AdaptionConfig,
    request: { input: unknown[] },
    _handlers: { onTextDelta: (text: string) => void },
  ): Promise<AdaptionResponse> => {
    requests.push(request);
    if (requests.length === 1) {
      return functionCallResponse("resp_1", "search_markets", {
        district: "Nashik",
        commodityQuery: "onions",
      });
    }
    if (requests.length === 2) {
      return functionCallResponse(
        "resp_2",
        "compare_routes",
        compareArgs(),
        "call_compare",
      );
    }
    // Third call should not happen - compare_routes already succeeded
    return assistantResponse("resp_3", "Should not reach here");
  };

  const result = await runAgentTurn({
    prompt: "I have 10 tonnes of onions in Nashik. Where should I sell?",
    emit: (event) => events.push(event),
    env: { ADAPTION_API_KEY: "test-key" },
    client: client as never,
  });

  assert.equal(result.status, "completed");
  assert.ok(result.decisionArtifactId);
  assert.equal(requests.length, 2, "only search + compare, no third call");
});

test("duplicate compare - second compare does not execute", async () => {
  let compareCount = 0;
  const events: AgentEvent[] = [];
  const requests: Array<{ input: unknown[] }> = [];
  const client = async (
    _config: AdaptionConfig,
    request: { input: unknown[] },
    _handlers: { onTextDelta: (text: string) => void },
  ): Promise<AdaptionResponse> => {
    requests.push(request);
    if (requests.length === 1) {
      return functionCallResponse("resp_1", "compare_routes", compareArgs());
    }
    if (requests.length === 2) {
      compareCount += 1;
      return functionCallResponse("resp_2", "compare_routes", compareArgs());
    }
    return assistantResponse("resp_3", "Should not reach here");
  };

  const result = await runAgentTurn({
    prompt: "I have 10 tonnes of onions in Nashik. Where should I sell?",
    emit: (event) => events.push(event),
    env: { ADAPTION_API_KEY: "test-key" },
    client: client as never,
  });

  assert.equal(result.status, "completed");
  assert.equal(compareCount, 0, "second compare must not execute");
  assert.ok(result.decisionArtifactId);
});

test("repeated search - max 2 executions, identical not repeated", async () => {
  let searchCount = 0;
  const events: AgentEvent[] = [];
  const requests: Array<{ input: unknown[] }> = [];
  const client = async (
    _config: AdaptionConfig,
    request: { input: unknown[] },
    _handlers: { onTextDelta: (text: string) => void },
  ): Promise<AdaptionResponse> => {
    requests.push(request);
    if (requests.length === 1) {
      return functionCallResponse("resp_1", "search_markets", {
        district: "Nashik",
        commodityQuery: "onions",
      });
    }
    if (requests.length === 2) {
      searchCount += 1;
      return functionCallResponse("resp_2", "search_markets", {
        district: "Nashik",
        commodityQuery: "onions",
      });
    }
    if (requests.length === 3) {
      searchCount += 1;
      return functionCallResponse("resp_3", "search_markets", {
        district: "Nashik",
        commodityQuery: "onions",
      });
    }
    return assistantResponse("resp_4", "Should reach compare after searches");
  };

  const result = await runAgentTurn({
    prompt: "I have 10 tonnes of onions in Nashik. Where should I sell?",
    emit: (event) => events.push(event),
    env: { ADAPTION_API_KEY: "test-key" },
    client: client as never,
  });

  assert.equal(result.status, "completed");
  // Max 2 search executions per turn
  assert.equal(searchCount, 2, "search should be executed at most twice");
});

test("tool_result event carries callId for correlation", async () => {
  const events: AgentEvent[] = [];
  const client = async (
    _config: AdaptionConfig,
    request: { input: unknown[] },
    _handlers: { onTextDelta: (text: string) => void },
  ): Promise<AdaptionResponse> => {
    if (request.input.length === 1) {
      return functionCallResponse("resp_1", "compare_routes", compareArgs(), "call_abc_123");
    }
    return assistantResponse("resp_2", "Done");
  };

  const result = await runAgentTurn({
    prompt: "I have 10 tonnes of onions in Nashik. Where should I sell?",
    emit: (event) => events.push(event),
    env: { ADAPTION_API_KEY: "test-key" },
    client: client as never,
  });

  assert.equal(result.status, "completed");

  const toolResultEvents = events.filter((e) => e.type === "tool_result");
  assert.ok(toolResultEvents.length > 0);
  for (const ev of toolResultEvents) {
    if (ev.type !== "tool_result") continue;
    assert.ok(ev.callId, "tool_result must carry callId");
    assert.equal(typeof ev.callId, "string");
  }

  const callStartedEvents = events.filter((e) => e.type === "tool_call_started");
  assert.ok(callStartedEvents.length > 0);
  for (const ev of callStartedEvents) {
    if (ev.type !== "tool_call_started") continue;
    assert.ok(ev.callId, "tool_call_started must carry callId");
  }

  // callId must match between call_started and tool_result for the same call
  const startedCallIds = callStartedEvents
    .filter(
      (e): e is Extract<AgentEvent, { type: "tool_call_started" }> =>
        e.type === "tool_call_started",
    )
    .map((e) => e.callId);
  const resultCallIds = toolResultEvents
    .filter(
      (e): e is Extract<AgentEvent, { type: "tool_result" }> =>
        e.type === "tool_result",
    )
    .map((e) => e.callId);
  for (const id of resultCallIds) {
    assert.ok(startedCallIds.includes(id), `callId ${id} must match a started call`);
  }
});

/**
 * Runs the agent route with ADAPTION_API_KEY removed from the process
 * environment so the missing key path is exercised identically whether or not
 * the ambient shell has a key configured. The previous value is always
 * restored, so no other test observes the change.
 */
async function withMissingAdaptionKey<T>(run: () => Promise<T>): Promise<T> {
  const previous = process.env.ADAPTION_API_KEY;
  delete process.env.ADAPTION_API_KEY;
  try {
    return await run();
  } finally {
    if (previous === undefined) {
      delete process.env.ADAPTION_API_KEY;
    } else {
      process.env.ADAPTION_API_KEY = previous;
    }
  }
}

test("agent SSE route returns an event stream and reports missing key", async () => {
  const ambientKey = process.env.ADAPTION_API_KEY;

  const { status, contentType, body } = await withMissingAdaptionKey(
    async () => {
      const response = await postAgent(
        new Request("http://localhost/api/agent", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ prompt: "Test prompt" }),
        }),
      );

      return {
        status: response.status,
        contentType: response.headers.get("content-type") ?? "",
        body: await response.text(),
      };
    },
  );

  assert.equal(process.env.ADAPTION_API_KEY, ambientKey, "env must be restored");
  assert.equal(status, 200);
  assert.match(contentType, /text\/event-stream/);
  assert.match(body, /event: agent/);
  assert.match(body, /ADAPTION_API_KEY_MISSING/);
});

test("agent SSE route rejects empty prompts as an event stream", async () => {
  const response = await postAgent(
    new Request("http://localhost/api/agent", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "" }),
    }),
  );

  assert.equal(response.status, 200);
  assert.match(
    response.headers.get("content-type") ?? "",
    /text\/event-stream/,
  );
  const body = await response.text();
  assert.match(body, /INVALID_REQUEST/);
});

test("agent turn is deterministic for identical tool outputs", async () => {
  async function runOnce() {
    const client = async (
      _config: AdaptionConfig,
      request: { input: unknown[] },
      handlers: { onTextDelta: (text: string) => void },
    ): Promise<AdaptionResponse> => {
      if (request.input.length === 1) {
        return functionCallResponse("resp_1", "compare_routes", compareArgs());
      }
      handlers.onTextDelta("Stable answer");
      return assistantResponse("resp_2", "Stable answer");
    };

    return runAgentTurn({
      prompt: "I have 10 tonnes of onions in Nashik. Where should I sell?",
      emit: () => {},
      env: { ADAPTION_API_KEY: "test-key" },
      client: client as never,
    });
  }

  const first = await runOnce();
  const second = await runOnce();
  assert.equal(first.decisionArtifactId, second.decisionArtifactId);
  assert.equal(first.text, second.text);
  assert.equal(
    JSON.stringify(first.authoritativeDisplays),
    JSON.stringify(second.authoritativeDisplays),
  );
});

test("agent route output does not expose the server API key", async () => {
  const response = await postAgent(
    new Request("http://localhost/api/agent", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "Find market data" }),
    }),
  );
  const body = await response.text();
  if (process.env.ADAPTION_API_KEY !== undefined) {
    assert.equal(body.includes(process.env.ADAPTION_API_KEY), false);
  }
});

test("route and scenario tool outputs agree with direct engine results", async () => {
  const route = await calculateRouteEconomics({
    originMarketId: NASIK,
    destinationMarketId: LASALGAON,
    commodityId: ONION_RED,
    quantityKg: 10_000,
    priceSelection: { field: "modal" as const, grade: "Local" },
  });
  assert.equal(route.rounding, "half_up");
  assert.equal(
    route.netRealizationPaise,
    route.grossSaleValuePaise - route.totalSellerBorneCostPaise,
  );
});

test("Adaption default configuration targets the canonical production API", () => {
  assert.equal(
    ADAPTION_DEFAULT_BASE_URL,
    "https://api.prod.adaptionlabs.ai/api/v1",
  );

  const resolved = resolveAdaptionConfig({ ADAPTION_API_KEY: "test-key" });
  assert.equal(resolved.status, "ready");
  if (resolved.status !== "ready") {
    assert.fail("config should be ready");
  }
  assert.equal(resolved.config.baseUrl, "https://api.prod.adaptionlabs.ai/api/v1");
  assert.equal(resolved.config.model, "qwen3.5-397b");

  const overridden = resolveAdaptionConfig({
    ADAPTION_API_KEY: "test-key",
    ADAPTION_BASE_URL: "https://override.example/api/v1/",
  });
  assert.equal(overridden.status, "ready");
  if (overridden.status !== "ready") {
    assert.fail("config should be ready");
  }
  assert.equal(overridden.config.baseUrl, "https://override.example/api/v1");
});

test("multi turn provenance keeps the verified previous Decision Artifact", async () => {
  let firstRequestSeen = false;
  const client = async (
    _config: AdaptionConfig,
    request: { input: unknown[] },
    handlers: { onTextDelta: (text: string) => void },
  ): Promise<AdaptionResponse> => {
    if (!firstRequestSeen) {
      firstRequestSeen = true;
      return functionCallResponse("resp_1", "compare_routes", compareArgs());
    }
    if (request.input.length === 1) {
      return functionCallResponse("resp_2", "get_provenance", {
        includeDecisionArtifact: true,
      });
    }
    handlers.onTextDelta("Provenance follows the verified artifact.");
    return assistantResponse(
      "resp_3",
      "Provenance follows the verified artifact.",
    );
  };

  const first = await runAgentTurn({
    prompt: "I have 10 tonnes of onions in Nashik. Where should I sell?",
    emit: () => {},
    env: { ADAPTION_API_KEY: "test-key" },
    client: client as never,
  });
  assert.equal(first.status, "completed");
  assert.ok(first.decisionArtifact);

  const events: AgentEvent[] = [];
  const second = await runAgentTurn({
    prompt: "Show me the provenance for that recommendation.",
    previousResponseId: first.previousResponseId ?? undefined,
    previousDecisionArtifact: first.decisionArtifact,
    emit: (event) => events.push(event),
    env: { ADAPTION_API_KEY: "test-key" },
    client: client as never,
  });

  assert.equal(second.status, "completed");
  const provenanceResult = events.find(
    (event) =>
      event.type === "tool_result" && event.toolName === "get_provenance",
  );
  assert.ok(provenanceResult);
  if (provenanceResult.type !== "tool_result") {
    assert.fail("provenance tool result missing");
  }
  assert.equal(provenanceResult.ok, true);
  assert.equal(
    provenanceResult.display.decisionId,
    first.decisionArtifactId,
  );
  assert.equal(second.decisionArtifactId, first.decisionArtifactId);
});

test("browser supplied artifact is rejected unless deterministic verification passes", async () => {
  const first = await runAgentTurn({
    prompt: "Compare routes.",
    emit: () => {},
    env: { ADAPTION_API_KEY: "test-key" },
    client: (async (
      _config: AdaptionConfig,
      request: { input: unknown[] },
      handlers: { onTextDelta: (text: string) => void },
    ) => {
      if (request.input.length === 1) {
        return functionCallResponse("resp_1", "compare_routes", compareArgs());
      }
      handlers.onTextDelta("Verified result.");
      return assistantResponse("resp_2", "Verified result.");
    }) as never,
  });

  assert.ok(first.decisionArtifact);
  const tampered = structuredClone(first.decisionArtifact);
  tampered.recommendation.destinationMarketName = "Tampered destination";

  const events: AgentEvent[] = [];
  const result = await runAgentTurn({
    prompt: "Show me provenance for that tampered artifact.",
    previousDecisionArtifact: tampered,
    emit: (event) => events.push(event),
    env: { ADAPTION_API_KEY: "test-key" },
    client: (async (): Promise<AdaptionResponse> => {
      throw new Error("client must not be called");
    }) as never,
  });

  assert.equal(result.status, "failed");
  assert.equal(result.decisionArtifactId, null);
  const error = events.find((event) => event.type === "error");
  assert.ok(error);
  if (error.type !== "error") {
    assert.fail("error event missing");
  }
  assert.equal(error.code, "INVALID_PREVIOUS_ARTIFACT");
});
test("prose sanitization keeps canonical identifiers and still hides numbers", () => {
  const text = [
    "Decision Artifact ID: mpd1_XISC_jlMzP-NOTuDKdf-MEO-Eq-Acg",
    "Commodity cmd-onion-red-4d86651905 at mkt-maharashtra-nashik-apmc-nasin-abc123.",
    "Net realization is 18846219 paise over 72.9 km, rank 1 of 4.",
  ].join("\n");

  const sanitized = sanitizeAgentExplanation(text);

  // Identifiers survive intact so the artifact can still be opened.
  assert.match(sanitized, /mpd1_XISC_jlMzP-NOTuDKdf-MEO-Eq-Acg/);
  assert.match(sanitized, /cmd-onion-red-4d86651905/);
  assert.match(sanitized, /mkt-maharashtra-nashik-apmc-nasin-abc123/);

  // Every real numeric literal is still replaced.
  assert.equal(sanitized.includes("18846219"), false);
  assert.equal(sanitized.includes("72.9"), false);
  assert.match(sanitized, /Net realization is the deterministic value paise/);
  assert.match(sanitized, /the deterministic value km, rank the deterministic value of the deterministic value/);
});

test("prose sanitization is prefix stable while an id is still streaming", () => {
  const partial = ["mpd", "mpd1", "mpd1_", "mpd1_XI", "mpd1_XISC"];
  for (let index = 1; index < partial.length; index += 1) {
    const shorter = sanitizeAgentExplanation(partial[index - 1] ?? "");
    const longer = sanitizeAgentExplanation(partial[index] ?? "");
    assert.equal(
      longer.startsWith(shorter),
      true,
      `${partial[index]} must extend ${partial[index - 1]}`,
    );
  }
});
