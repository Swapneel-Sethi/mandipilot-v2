import assert from "node:assert/strict";
import test from "node:test";
import { executeAgentTool } from "../lib/agent/tools.ts";
import {
  AGENT_COMPARE_GUIDANCE,
  AGENT_MAX_TOOL_STEPS,
  runAgentTurn,
  type AgentEvent,
} from "../lib/agent/runtime.ts";
import type { AdaptionConfig, AdaptionResponse } from "../lib/agent/adaption.ts";

const NASIK = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";
const LASALGAON = "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b";
const SINNER = "mkt-maharashtra-nashik-apmc-sinner-baea073944";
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

function assistantResponse(id: string, text: string): AdaptionResponse {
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
        arguments: typeof args === "string" ? args : JSON.stringify(args),
      },
    ],
    outputText: "",
    status: "completed",
  };
}

type RecordedRequest = {
  model: string;
  instructions: string;
  input: unknown[];
  tools: Array<Record<string, unknown>>;
  previous_response_id?: string;
  store: boolean;
};

// ---------------------------------------------------------------------------
// search_markets resolves the plural wording a farmer actually uses
// ---------------------------------------------------------------------------

test("search_markets resolves a plural commodity query to the canonical commodity", async () => {
  const singular = await executeAgentTool("search_markets", {
    district: "Nashik",
    commodityQuery: "onion",
  });
  const plural = await executeAgentTool("search_markets", {
    district: "Nashik",
    commodityQuery: "onions",
  });

  assert.equal(singular.ok, true);
  assert.equal(plural.ok, true);
  assert.equal(
    plural.display?.totalMatches,
    singular.display?.totalMatches,
    "singular and plural must resolve to the same observation set",
  );
  assert.equal(
    singular.display?.totalMatches,
    18,
    "Nashik onion observations are the golden journey candidate set",
  );
});

test("plural tolerance stays a substring match and never invents a commodity", async () => {
  const result = await executeAgentTool("search_markets", {
    commodityQuery: "onions",
    limit: 50,
  });
  const parsed = JSON.parse(result.output) as {
    status: string;
    rows: Array<{ commodityName: string }>;
  };

  assert.equal(parsed.status, "available");
  assert.equal(parsed.rows.length > 0, true);
  for (const row of parsed.rows) {
    assert.match(
      row.commodityName.toLowerCase(),
      /onion/,
      `unexpected commodity ${row.commodityName}`,
    );
  }

  const nonsense = await executeAgentTool("search_markets", {
    commodityQuery: "unicorns",
  });
  const missing = JSON.parse(nonsense.output) as { status: string; code: string };
  assert.equal(missing.status, "unavailable");
  assert.equal(missing.code, "NO_PRICE_OBSERVATION");
});

// ---------------------------------------------------------------------------
// deterministic orchestration guidance
// ---------------------------------------------------------------------------

test("a successful market search is followed by compare guidance", async () => {
  const requests: RecordedRequest[] = [];
  const events: AgentEvent[] = [];

  const client = async (
    _config: AdaptionConfig,
    request: RecordedRequest,
    handlers: { onTextDelta: (text: string) => void },
  ): Promise<AdaptionResponse> => {
    requests.push(request);
    if (requests.length === 1) {
      return functionCallResponse("resp_1", "search_markets", {
        district: "Nashik",
        commodityQuery: "onions",
      });
    }
    if (requests.length === 2) {
      return functionCallResponse("resp_2", "compare_routes", compareArgs(), "call_2");
    }
    handlers.onTextDelta("Explained from the tool result.");
    return assistantResponse("resp_3", "Explained from the tool result.");
  };

  const result = await runAgentTurn({
    prompt: "I have 10 tonnes of onions in Nashik. Where should I sell?",
    emit: (event) => events.push(event),
    env: { ADAPTION_API_KEY: "test-key" },
    client: client as never,
  });

  assert.equal(result.status, "completed");
  assert.equal(requests.length, 2);
  assert.equal(typeof result.decisionArtifactId, "string");
  assert.match(
    JSON.stringify(requests[1]?.input),
    /Deterministic guidance from the MandiPilot runtime/,
    "the runtime must steer the model to compare_routes after a successful search",
  );
  assert.equal(
    JSON.stringify(requests[1]?.input).includes(AGENT_COMPARE_GUIDANCE),
    true,
  );

  // After a successful compare_routes, the turn must complete deterministically
  // without a third model request.
  const completionEvents = events.filter((e) => e.type === "completion");
  assert.equal(completionEvents.length, 1);
  assert.ok(completionEvents[0].decisionArtifactId);
});

test("no compare guidance is added when the search found nothing", async () => {
  const requests: RecordedRequest[] = [];

  const client = async (
    _config: AdaptionConfig,
    request: RecordedRequest,
    handlers: { onTextDelta: (text: string) => void },
  ): Promise<AdaptionResponse> => {
    requests.push(request);
    if (requests.length === 1) {
      return functionCallResponse("resp_1", "search_markets", {
        commodityQuery: "unicorns",
      });
    }
    handlers.onTextDelta("That data is unavailable.");
    return assistantResponse("resp_2", "That data is unavailable.");
  };

  const result = await runAgentTurn({
    prompt: "Do you have unicorn prices?",
    emit: () => {},
    env: { ADAPTION_API_KEY: "test-key" },
    client: client as never,
  });

  assert.equal(result.status, "completed");
  assert.equal(result.decisionArtifactId, null);
  assert.equal(
    JSON.stringify(requests[1]?.input).includes("Deterministic guidance from the MandiPilot runtime"),
    false,
    "guidance must not push a comparison when no rows were returned",
  );
});

// ---------------------------------------------------------------------------
// the tool budget must not discard a reachable deterministic comparison
// ---------------------------------------------------------------------------

test("repeated searches still reach a deterministic comparison within budget", async () => {
  const calls: string[] = [];

  const client = async (
    _config: AdaptionConfig,
    _request: RecordedRequest,
    handlers: { onTextDelta: (text: string) => void },
  ): Promise<AdaptionResponse> => {
    if (calls.length < 3) {
      calls.push("search_markets");
      return functionCallResponse(`resp_${calls.length}`, "search_markets", {
        district: "Nashik",
      });
    }
    if (calls.length === 3) {
      calls.push("compare_routes");
      return functionCallResponse("resp_4", "compare_routes", compareArgs(), "call_4");
    }
    handlers.onTextDelta("Explained from the tool result.");
    return assistantResponse("resp_5", "Explained from the tool result.");
  };

  const result = await runAgentTurn({
    prompt: "I have 10 tonnes of onions in Nashik. Where should I sell?",
    emit: () => {},
    env: { ADAPTION_API_KEY: "test-key" },
    client: client as never,
  });

  assert.equal(AGENT_MAX_TOOL_STEPS >= 8, true);
  assert.equal(result.status, "completed");
  assert.deepEqual(calls, [
    "search_markets",
    "search_markets",
    "search_markets",
    "compare_routes",
  ]);
  assert.equal(typeof result.decisionArtifactId, "string");
  assert.equal(result.decisionArtifact?.decisionId, result.decisionArtifactId);
});
